using System.Security.Claims;
using System.Text.Encodings.Web;
using Forge.Application.Abstractions;
using Forge.Domain.Security;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using NodaTime;

namespace Forge.Api.Infrastructure;

public sealed class CurrentSessionContext : ICurrentSessionContext
{
    public bool IsAuthenticated { get; internal set; }
    public string? UserId { get; internal set; }
    public string? Role { get; internal set; }
    public string? BranchId { get; internal set; }
    public bool MustChangePassword { get; internal set; }
    public string? SessionId { get; internal set; }
    public string? DisplayName { get; internal set; }
    public string? MemberId { get; internal set; }
    public string? TrainerId { get; internal set; }
    public string? ExpiresAtIso { get; internal set; }
}

public sealed class ForgeSessionAuthHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    public const string SchemeName = "ForgeSession";
    public const string CookieName = "forge_session";
    public const int DefaultSessionIdleMinutes = 30;
    public const int DefaultSessionAbsoluteHours = 12;

    public static Duration GetIdleTimeout(IConfiguration config) =>
        Duration.FromMinutes(config.GetValue("Forge:SessionIdleMinutes", DefaultSessionIdleMinutes));

    public static Duration GetAbsoluteLifetime(IConfiguration config) =>
        Duration.FromHours(config.GetValue("Forge:SessionAbsoluteHours", DefaultSessionAbsoluteHours));

    private readonly ForgeDbContext _db;
    private readonly IAppClock _clock;
    private readonly CurrentSessionContext _sessionContext;
    private readonly IConfiguration _config;
    private readonly IWebHostEnvironment _env;

    public ForgeSessionAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        ForgeDbContext db,
        IAppClock clock,
        ICurrentSessionContext sessionContext,
        IConfiguration config,
        IWebHostEnvironment env)
        : base(options, logger, encoder)
    {
        _db = db;
        _clock = clock;
        _sessionContext = (CurrentSessionContext)sessionContext;
        _config = config;
        _env = env;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Cookies.TryGetValue(CookieName, out var rawToken) || string.IsNullOrWhiteSpace(rawToken))
        {
            return AuthenticateResult.NoResult();
        }

        var tokenHash = SessionTokenHelper.HashToken(rawToken);
        var now = _clock.UtcNow;

        var authRow = await (
            from s in _db.Sessions.AsNoTracking()
            join u in _db.Users.AsNoTracking() on s.UserId equals u.Id
            where s.Id == tokenHash
            select new
            {
                s.Id,
                s.UserId,
                s.LastSeenAt,
                s.IdleExpiresAt,
                s.AbsoluteExpiresAt,
                s.RevokedAt,
                UserStatus = u.Status,
                u.Role,
                u.MustChangePassword,
                u.DisplayName,
                u.MemberId,
                u.TrainerId,
                PreferredBranchId = s.ActiveBranchId != null
                    ? _db.UserBranches
                        .Where(ub => ub.UserId == u.Id && ub.BranchId == s.ActiveBranchId)
                        .Select(ub => ub.BranchId)
                        .FirstOrDefault()
                    : null,
                DefaultBranchId = (
                    from ub in _db.UserBranches
                    join b in _db.Branches.AsNoTracking() on ub.BranchId equals b.Id
                    where ub.UserId == u.Id
                    orderby b.IsDefault descending, b.CreatedAt
                    select ub.BranchId
                ).FirstOrDefault(),
            })
            .FirstOrDefaultAsync(Context.RequestAborted);

        if (authRow is null || authRow.RevokedAt.HasValue || authRow.IdleExpiresAt <= now || authRow.AbsoluteExpiresAt <= now)
        {
            ClearSessionCookie();
            return AuthenticateResult.Fail("Session expired or revoked.");
        }

        if (authRow.UserStatus != "active" || !RoleNames.IsValid(authRow.Role))
        {
            ClearSessionCookie();
            return AuthenticateResult.Fail("User inactive or unknown role.");
        }

        var effectiveBranchId = authRow.PreferredBranchId ?? authRow.DefaultBranchId;
        if (string.IsNullOrEmpty(effectiveBranchId))
        {
            ClearSessionCookie();
            return AuthenticateResult.Fail("User has no branch assignment.");
        }

        // Slide last_seen_at / idle_expires_at at most once per 60s to prevent write lock contention on concurrent reads
        var idleTimeout = GetIdleTimeout(_config);
        if (now - authRow.LastSeenAt >= Duration.FromSeconds(60))
        {
            var nextIdle = now + idleTimeout;
            var clampedIdle = nextIdle < authRow.AbsoluteExpiresAt ? nextIdle : authRow.AbsoluteExpiresAt;
            await _db.Sessions
                .Where(s => s.Id == authRow.Id && s.RevokedAt == null)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(s => s.LastSeenAt, now)
                        .SetProperty(s => s.IdleExpiresAt, clampedIdle),
                    Context.RequestAborted);
        }

        _sessionContext.IsAuthenticated = true;
        _sessionContext.UserId = authRow.UserId;
        _sessionContext.Role = authRow.Role;
        _sessionContext.BranchId = effectiveBranchId;
        _sessionContext.MustChangePassword = authRow.MustChangePassword;
        _sessionContext.SessionId = authRow.Id;
        _sessionContext.DisplayName = authRow.DisplayName;
        _sessionContext.MemberId = authRow.MemberId;
        _sessionContext.TrainerId = authRow.TrainerId;
        _sessionContext.ExpiresAtIso = authRow.AbsoluteExpiresAt.ToString();

        var principal = CreatePrincipal(authRow.UserId, authRow.Role, effectiveBranchId, authRow.Id);
        return AuthenticateResult.Success(new AuthenticationTicket(principal, SchemeName));
    }

    public static ClaimsPrincipal CreatePrincipal(string userId, string role, string branchId, string sessionId)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, userId),
            new(ClaimTypes.Role, role),
            new("forge:branch_id", branchId),
            new("forge:session_id", sessionId),
        };
        var identity = new ClaimsIdentity(claims, SchemeName);
        return new ClaimsPrincipal(identity);
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = StatusCodes.Status401Unauthorized;
        return Task.CompletedTask;
    }

    protected override Task HandleForbiddenAsync(AuthenticationProperties properties)
    {
        Response.StatusCode = StatusCodes.Status403Forbidden;
        return Task.CompletedTask;
    }

    private void ClearSessionCookie()
    {
        Response.Cookies.Delete(CookieName, new CookieOptions
        {
            HttpOnly = true,
            Path = "/",
            SameSite = SameSiteMode.Lax,
            Secure = !_env.IsDevelopment() && !_env.IsEnvironment("Testing"),
        });
    }
}
