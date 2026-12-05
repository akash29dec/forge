using Forge.Domain.Entities;
using Forge.Domain.Primitives;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Npgsql;
using Testcontainers.PostgreSql;
using Xunit;

namespace Forge.Database.Tests;

public sealed class M2ConcurrencyAndLifecycleTests : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:18.1-alpine")
        .WithDatabase("forge_test")
        .WithUsername("postgres")
        .WithPassword("test_postgres_password")
        .Build();

    private string _appConnectionString = string.Empty;

    public async Task InitializeAsync()
    {
        await _postgres.StartAsync();

        await using var conn = new NpgsqlConnection(_postgres.GetConnectionString());
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE ROLE forge_migrator WITH LOGIN PASSWORD 'test_migrator_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
            CREATE ROLE forge_app WITH LOGIN PASSWORD 'test_app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
            ALTER SCHEMA public OWNER TO forge_migrator;
            GRANT ALL ON SCHEMA public TO forge_migrator;
            GRANT CONNECT ON DATABASE forge_test TO forge_app;
            GRANT USAGE ON SCHEMA public TO forge_app;
            CREATE EXTENSION IF NOT EXISTS btree_gist;
            CREATE EXTENSION IF NOT EXISTS pg_trgm;
            ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO forge_app;
            ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
                GRANT USAGE, SELECT ON SEQUENCES TO forge_app;
            """;
        await cmd.ExecuteNonQueryAsync();

        var baseCsb = new NpgsqlConnectionStringBuilder(_postgres.GetConnectionString());
        var migratorCs = new NpgsqlConnectionStringBuilder
        {
            Host = baseCsb.Host,
            Port = baseCsb.Port,
            Database = baseCsb.Database,
            Username = "forge_migrator",
            Password = "test_migrator_password"
        }.ConnectionString;

        await using var migratorDb = CreateDb(migratorCs);
        await migratorDb.Database.MigrateAsync();

        _appConnectionString = new NpgsqlConnectionStringBuilder
        {
            Host = baseCsb.Host,
            Port = baseCsb.Port,
            Database = baseCsb.Database,
            Username = "forge_app",
            Password = "test_app_password"
        }.ConnectionString;
    }

    public async Task DisposeAsync() => await _postgres.DisposeAsync();

    private static ForgeDbContext CreateDb(string cs) =>
        new(new DbContextOptionsBuilder<ForgeDbContext>().UseNpgsql(cs, n => n.UseNodaTime()).Options);

    [Fact]
    public async Task LifecycleCatchUp_MissedFreezeAndResumeAndConcurrentJob_AppliesOnceInOrder_AC121_AC133_AC135()
    {
        await using (var seedDb = CreateDb(_appConnectionString))
        {
            var branch = new Branch
            {
                Id = "br1",
                Name = "Test Gym",
                TimeZone = "Asia/Kolkata",
                Currency = "INR",
                DefaultCountryCode = "+91",
                FinancialYearStartMonth = 4,
                CreatedAt = Instant.FromUtc(2026, 5, 1, 0, 0),
            };
            var pv = new PlanVersion
            {
                Id = "pv1",
                PlanId = "pl1",
                VersionNo = 1,
                DurationDays = 30,
                PriceMinor = 100000,
                Currency = "INR",
                FreezeAllowed = true,
                MaxFreezeDays = 30,
                EffectiveFrom = new LocalDate(2026, 5, 1),
                CreatedAt = Instant.FromUtc(2026, 5, 1, 0, 0),
            };
            seedDb.Branches.Add(branch);
            seedDb.Plans.Add(new Plan { Id = "pl1", BranchId = "br1", Name = "Monthly", Active = true, CreatedAt = Instant.FromUtc(2026, 5, 1, 0, 0) });
            seedDb.PlanVersions.Add(pv);

            // Membership ends 2026-06-30; freeze scheduled 2026-06-01 -> 2026-06-11
            seedDb.Memberships.Add(new Membership
            {
                Id = "ms1",
                BranchId = "br1",
                MemberId = "m1",
                PlanVersionId = "pv1",
                StartDate = new LocalDate(2026, 6, 1),
                EndDate = new LocalDate(2026, 6, 30),
                Status = "scheduled",
                PriceMinor = 100000,
                Currency = "INR",
                CreatedBy = "u1",
                CreatedAt = Instant.FromUtc(2026, 5, 20, 0, 0),
            });
            seedDb.Freezes.Add(new Freeze
            {
                Id = "frz1",
                BranchId = "br1",
                MembershipId = "ms1",
                StartDate = new LocalDate(2026, 6, 1),
                PlannedResumeDate = new LocalDate(2026, 6, 11),
                RemainingDays = 0,
                Status = "scheduled",
                Reason = "Missed freeze",
                CreatedBy = "u1",
                CreatedAt = Instant.FromUtc(2026, 5, 25, 0, 0),
            });
            seedDb.JobCheckpoints.Add(new JobCheckpoint
            {
                Id = "jc1",
                BranchId = "br1",
                JobType = "membership_lifecycle",
                EffectiveThroughGymDay = new LocalDate(2026, 5, 31),
                UpdatedAt = Instant.FromUtc(2026, 5, 31, 0, 5),
            });
            await seedDb.SaveChangesAsync();
        }

        // Worker wakes up on 2026-06-20 after missing 20 days; run two concurrent instances (AC-121, AC-133, AC-135)
        var runAt = Instant.FromUtc(2026, 6, 20, 6, 0);
        await Task.WhenAll(
            Task.Run(async () =>
            {
                await using var db1 = CreateDb(_appConnectionString);
                await MembershipLifecycleService.ReconcileBranchThroughTodayAsync(db1, "br1", runAt, CancellationToken.None);
            }),
            Task.Run(async () =>
            {
                await using var db2 = CreateDb(_appConnectionString);
                await MembershipLifecycleService.ReconcileBranchThroughTodayAsync(db2, "br1", runAt, CancellationToken.None);
            }));

        await using var checkDb = CreateDb(_appConnectionString);
        var ms = await checkDb.Memberships.FirstAsync(m => m.Id == "ms1");
        var frz = await checkDb.Freezes.FirstAsync(f => f.Id == "frz1");
        var events = await checkDb.MembershipEvents.Where(e => e.MembershipId == "ms1").OrderBy(e => e.OccurredOn).ToListAsync();

        Assert.Equal("active", ms.Status);
        Assert.Equal(new LocalDate(2026, 7, 10), ms.EndDate);
        Assert.Equal("resumed", frz.Status);
        Assert.Equal(new LocalDate(2026, 6, 11), frz.ResumedOn);
        Assert.Equal(3, events.Count); // activated, frozen, resumed recorded exactly once
    }

    [Fact]
    public async Task ConcurrentRefunds_RowLocksPreventExceedingPayment_AC017_AC138()
    {
        await using (var seedDb = CreateDb(_appConnectionString))
        {
            seedDb.Payments.Add(new Payment
            {
                Id = "pay1",
                BranchId = "br_r",
                MemberId = "m1",
                AmountMinor = 1000,
                Currency = "INR",
                Method = "cash",
                ReceivedAt = Instant.FromUtc(2026, 11, 1, 10, 0),
                RecordedBy = "u1",
                CreatedAt = Instant.FromUtc(2026, 11, 1, 10, 0),
            });
            await seedDb.SaveChangesAsync();
        }

        // Two concurrent 700 refunds on a 1000 payment -> exactly one succeeds
        var readyCount = 0;
        var bothReady = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        async Task<bool> TryRefundAsync(string refId)
        {
            await using var db = CreateDb(_appConnectionString);
            await using var tx = await db.Database.BeginTransactionAsync();
            if (Interlocked.Increment(ref readyCount) == 2)
            {
                bothReady.TrySetResult();
            }
            await bothReady.Task;

            var pay = await RowLockHelper.LockPaymentAsync(db, "br_r", "pay1", CancellationToken.None);
            var refunded = await db.Refunds.Where(r => r.PaymentId == pay.Id).SumAsync(r => (long?)r.AmountMinor) ?? 0;
            if (700 > pay.AmountMinor - refunded)
            {
                await tx.RollbackAsync();
                return false;
            }

            db.Refunds.Add(new Refund
            {
                Id = refId,
                BranchId = "br_r",
                PaymentId = pay.Id,
                AmountMinor = 700,
                Reason = "Concurrent test",
                ApprovedBy = "owner1",
                CreatedBy = "owner1",
                CreatedAt = Instant.FromUtc(2026, 11, 2, 10, 0),
            });
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return true;
        }

        var results = await Task.WhenAll(TryRefundAsync("ref_a"), TryRefundAsync("ref_b"));
        Assert.Equal(1, results.Count(x => x));

        await using var verifyDb = CreateDb(_appConnectionString);
        var totalRefunded = await verifyDb.Refunds.Where(r => r.PaymentId == "pay1").SumAsync(r => r.AmountMinor);
        Assert.Equal(700, totalRefunded);
    }
}
