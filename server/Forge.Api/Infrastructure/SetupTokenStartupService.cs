using Forge.Application.Abstractions;
using Forge.Domain.Entities;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Forge.Api.Infrastructure;

public sealed class SetupTokenStartupService : IHostedService
{
    private readonly IServiceProvider _services;
    private readonly IAppClock _clock;
    private readonly ILogger<SetupTokenStartupService> _logger;

    public SetupTokenStartupService(
        IServiceProvider services,
        IAppClock clock,
        ILogger<SetupTokenStartupService> logger)
    {
        _services = services;
        _clock = clock;
        _logger = logger;
    }

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        try
        {
            using var scope = _services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<ForgeDbContext>();
            if (!await db.Database.CanConnectAsync(cancellationToken))
            {
                return;
            }

            if (await db.Branches.AnyAsync(cancellationToken))
            {
                return;
            }

            var now = _clock.UtcNow;
            var hasActiveToken = await db.SetupTokens.AnyAsync(
                t => t.UsedAt == null && t.ExpiresAt > now,
                cancellationToken);

            if (hasActiveToken)
            {
                return;
            }

            var rawToken = SessionTokenHelper.GenerateRawToken();
            db.SetupTokens.Add(new SetupToken
            {
                Id = $"st_{Guid.NewGuid():N}",
                TokenHash = SessionTokenHelper.HashToken(rawToken),
                CreatedAt = now,
                ExpiresAt = now + Duration.FromHours(24),
            });
            await db.SaveChangesAsync(cancellationToken);

            // Printed once to server console for initial Owner setup (Part 1 A26.4)
            Console.WriteLine($"[FORGE SETUP] Initial setupToken (valid 24h, single-use): {rawToken}");
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Skipped setup token check during startup.");
        }
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}

public sealed class LifecycleBackgroundWorker : BackgroundService
{
    private readonly IServiceProvider _services;
    private readonly IAppClock _clock;
    private readonly ILogger<LifecycleBackgroundWorker> _logger;

    public LifecycleBackgroundWorker(
        IServiceProvider services,
        IAppClock clock,
        ILogger<LifecycleBackgroundWorker> logger)
    {
        _services = services;
        _clock = clock;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var scope = _services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<ForgeDbContext>();
                var branchIds = await db.Branches.Select(b => b.Id).ToListAsync(stoppingToken);
                foreach (var branchId in branchIds)
                {
                    await MembershipLifecycleService.ReconcileBranchThroughTodayAsync(db, branchId, _clock.UtcNow, stoppingToken);
                    await ReconciliationService.RunBranchReconciliationAsync(db, branchId, _clock.UtcNow, stoppingToken);
                }
                await RetentionService.CleanupExpiredExportsAsync(db, _clock.UtcNow, stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                _logger.LogWarning(ex, "Lifecycle background pass deferred.");
            }

            await Task.Delay(TimeSpan.FromMinutes(15), stoppingToken);
        }
    }
}
