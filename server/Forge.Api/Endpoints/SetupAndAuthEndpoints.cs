using System.Security.Claims;
using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Application.Contracts;
using Forge.Application.Problems;
using Forge.Application.Security;
using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Domain.Security;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Forge.Api.Endpoints;

public sealed record SetupBranchRequest(
    string Name,
    string TimeZone,
    string Currency,
    string DefaultCountryCode,
    short FinancialYearStartMonth);

public sealed record SetupOwnerRequest(
    string DisplayName,
    string Email,
    string Password);

public sealed record SetupRequest(
    string SetupToken,
    SetupBranchRequest Branch,
    SetupOwnerRequest Owner);

public sealed record LoginRequest(string Email, string Password);

public sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);

public sealed record SwitchBranchRequest(string BranchId);

public static class SetupAndAuthEndpoints
{
    public static IEndpointRouteBuilder MapSetupAndAuthEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/setup/status", async (ForgeDbContext db, HttpContext httpContext, CancellationToken ct) =>
        {
            ApplyNoStoreHeaders(httpContext);
            var initialized = await db.Branches.AnyAsync(ct);
            return Results.Ok(new { initialized });
        })
        .AllowAnonymous()
        .WithName("GetSetupStatus");

        endpoints.MapPost("/api/v1/setup", async (
            SetupRequest req,
            ForgeDbContext db,
            IAppClock clock,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await RowLockHelper.AcquireAdvisoryLockAsync(db, "forge-initial-setup", ct);

            if (await db.Branches.AnyAsync(ct))
            {
                throw new DomainException("https://forge.invalid/problems/setup-complete", "Forge is already initialized.", 409);
            }

            if (string.IsNullOrWhiteSpace(req.SetupToken) ||
                string.IsNullOrWhiteSpace(req.Branch.Name) ||
                string.IsNullOrWhiteSpace(req.Branch.TimeZone) ||
                string.IsNullOrWhiteSpace(req.Branch.DefaultCountryCode) ||
                req.Branch.FinancialYearStartMonth is < 1 or > 12 ||
                string.IsNullOrWhiteSpace(req.Owner.Email) ||
                string.IsNullOrWhiteSpace(req.Owner.DisplayName))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Invalid setup fields.", 422);
            }

            if (DateTimeZoneProviders.Tzdb.GetZoneOrNull(req.Branch.TimeZone) is null)
            {
                throw new DomainException(ProblemTypes.ValidationError, "Unknown IANA time zone.", 422);
            }

            PasswordPolicy.ValidateOrThrow(req.Owner.Password);

            var now = clock.UtcNow;
            var tokenHash = SessionTokenHelper.HashToken(req.SetupToken.Trim());
            var tokenRow = await db.SetupTokens
                .FirstOrDefaultAsync(t => t.TokenHash == tokenHash && t.UsedAt == null && t.ExpiresAt > now, ct);

            if (tokenRow is null)
            {
                throw new DomainException("https://forge.invalid/problems/invalid-setup-token", "Invalid or expired setup token.", 403);
            }

            tokenRow.UsedAt = now;

            var branch = new Branch
            {
                Id = $"br_{Guid.NewGuid():N}",
                Name = req.Branch.Name.Trim(),
                TimeZone = req.Branch.TimeZone.Trim(),
                Currency = string.IsNullOrWhiteSpace(req.Branch.Currency) ? "INR" : req.Branch.Currency.Trim().ToUpperInvariant(),
                DefaultCountryCode = req.Branch.DefaultCountryCode.Trim(),
                FinancialYearStartMonth = req.Branch.FinancialYearStartMonth,
                IsDefault = true,
                Version = 1,
                CreatedAt = now,
            };

            var owner = new User
            {
                Id = $"usr_{Guid.NewGuid():N}",
                Email = req.Owner.Email.Trim().ToLowerInvariant(),
                DisplayName = req.Owner.DisplayName.Trim(),
                PasswordHash = PasswordHasherService.HashPassword(req.Owner.Password),
                Role = RoleNames.Owner,
                Status = "active",
                MustChangePassword = false,
                SecurityStamp = Guid.NewGuid().ToString("N"),
                Version = 1,
                CreatedAt = now,
            };

            db.Branches.Add(branch);
            db.Users.Add(owner);
            db.UserBranches.Add(new UserBranch { UserId = owner.Id, BranchId = branch.Id });
            db.Settings.Add(new Setting
            {
                BranchId = branch.Id,
                Key = "policies",
                ValueJson = """{"maxFreezeDays":30,"graceDays":0,"duplicateCheckInMinutes":60,"renewalWindowDays":14,"bookingWindowDays":14}""",
                Version = 1,
                UpdatedBy = owner.Id,
                UpdatedAt = now,
            });

            AuditService.AddAuditEvent(
                db,
                now,
                owner.Id,
                RoleNames.Owner,
                "setup.completed",
                "branch",
                branch.Id,
                branch.Id,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString());

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return Results.Created($"/api/v1/settings", new
            {
                branch = new { id = branch.Id, name = branch.Name },
                owner = new { id = owner.Id, email = owner.Email },
            });
        })
        .AllowAnonymous()
        .WithName("CompleteSetup");

        // Guardrail G-01: unauthenticated-safe CSRF bootstrap & session check
        endpoints.MapGet("/api/v1/session", async (
            HttpContext httpContext,
            IAntiforgery antiforgery,
            ICurrentSessionContext sessionContext,
            ForgeDbContext db,
            CancellationToken ct) =>
        {
            ApplyNoStoreHeaders(httpContext);
            var tokens = antiforgery.GetAndStoreTokens(httpContext);
            var csrfToken = tokens.RequestToken ?? string.Empty;
            var current = (CurrentSessionContext)sessionContext;

            if (!current.IsAuthenticated)
            {
                return Results.Ok(new SessionResponseDto(false, null, csrfToken, null, false));
            }

            string? branchName = null;
            if (!string.IsNullOrEmpty(current.BranchId))
            {
                branchName = await db.Branches.AsNoTracking()
                    .Where(b => b.Id == current.BranchId)
                    .Select(b => b.Name)
                    .FirstOrDefaultAsync(ct);
            }

            return Results.Ok(new SessionResponseDto(
                Authenticated: true,
                User: new SessionUserDto(
                    current.UserId!,
                    current.DisplayName ?? string.Empty,
                    current.Role!,
                    GetPermissionsForRole(current.Role!)),
                CsrfToken: csrfToken,
                ExpiresAt: current.ExpiresAtIso,
                MustChangePassword: current.MustChangePassword,
                BranchId: current.BranchId,
                BranchName: branchName));
        })
        .AllowAnonymous()
        .WithName("GetSession")
        .Produces<SessionResponseDto>(StatusCodes.Status200OK);

        endpoints.MapPost("/api/v1/auth/login", async (
            LoginRequest req,
            ForgeDbContext db,
            IAppClock clock,
            IConfiguration config,
            IAntiforgery antiforgery,
            IWebHostEnvironment env,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApplyNoStoreHeaders(httpContext);
            if (string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrEmpty(req.Password))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Email and password are required.", 422);
            }

            var now = clock.UtcNow;
            var emailLower = req.Email.Trim().ToLowerInvariant();
            var user = await db.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == emailLower, ct);
            var ip = httpContext.Connection.RemoteIpAddress?.ToString();

            if (user is null)
            {
                throw new DomainException("https://forge.invalid/problems/invalid-credentials", "Invalid email or password.", 401);
            }

            if (user.Status != "active" || !RoleNames.IsValid(user.Role))
            {
                throw new DomainException("https://forge.invalid/problems/invalid-credentials", "Invalid email or password.", 401);
            }

            if (user.LockedUntil.HasValue && user.LockedUntil.Value > now)
            {
                throw new DomainException("https://forge.invalid/problems/invalid-credentials", "Invalid email or password.", 401);
            }

            if (!PasswordHasherService.VerifyPassword(req.Password, user.PasswordHash))
            {
                user.FailedLoginCount += 1;
                if (user.FailedLoginCount >= 5)
                {
                    user.LockedUntil = now + Duration.FromMinutes(15);
                    user.FailedLoginCount = 0;

                    var auditBranchId = await db.UserBranches
                        .Where(ub => ub.UserId == user.Id)
                        .Select(ub => ub.BranchId)
                        .FirstOrDefaultAsync(ct) ?? "unknown";

                    AuditService.AddAuditEvent(db, now, user.Id, user.Role, "auth.lockout", "user", user.Id, auditBranchId, httpContext.TraceIdentifier, ip);
                }
                await db.SaveChangesAsync(ct);
                throw new DomainException("https://forge.invalid/problems/invalid-credentials", "Invalid email or password.", 401);
            }

            // Revoke any pre-existing session cookie to prevent session fixation (AC-132)
            if (httpContext.Request.Cookies.TryGetValue(ForgeSessionAuthHandler.CookieName, out var oldRaw) && !string.IsNullOrWhiteSpace(oldRaw))
            {
                var oldHash = SessionTokenHelper.HashToken(oldRaw);
                var oldSession = await db.Sessions.FirstOrDefaultAsync(s => s.Id == oldHash && s.RevokedAt == null, ct);
                if (oldSession is not null)
                {
                    oldSession.RevokedAt = now;
                    oldSession.RevokeReason = "login_rotation";
                }
            }

            user.FailedLoginCount = 0;
            user.LockedUntil = null;

            if (user.MfaEnabled)
            {
                if (httpContext.Request.Cookies.TryGetValue(ForgeSessionAuthHandler.CookieName, out var oldMfaCookie) && !string.IsNullOrWhiteSpace(oldMfaCookie))
                {
                    var oldHash = SessionTokenHelper.HashToken(oldMfaCookie);
                    var oldSess = await db.Sessions.FirstOrDefaultAsync(s => s.Id == oldHash && s.RevokedAt == null, ct);
                    if (oldSess is not null)
                    {
                        oldSess.RevokedAt = now;
                        oldSess.RevokeReason = "login_mfa_challenge";
                    }
                    httpContext.Response.Cookies.Delete(ForgeSessionAuthHandler.CookieName, new CookieOptions
                    {
                        HttpOnly = true,
                        Path = "/",
                        SameSite = SameSiteMode.Lax,
                        Secure = !env.IsDevelopment() && !env.IsEnvironment("Testing"),
                    });
                }

                var rawChallenge = SessionTokenHelper.GenerateRawToken();
                db.MfaChallenges.Add(new MfaChallenge
                {
                    Id = $"mfac_{Guid.NewGuid():N}",
                    UserId = user.Id,
                    TokenHash = SessionTokenHelper.HashToken(rawChallenge),
                    ExpiresAt = now + Duration.FromMinutes(5),
                    CreatedAt = now,
                });
                await db.SaveChangesAsync(ct);

                httpContext.User = new ClaimsPrincipal(new ClaimsIdentity());
                var challengeCsrf = antiforgery.GetAndStoreTokens(httpContext);
                return Results.Ok(new
                {
                    mfaRequired = true,
                    mfaChallengeToken = rawChallenge,
                    user = (SessionUserDto?)null,
                    mustChangePassword = false,
                    csrfToken = challengeCsrf.RequestToken ?? string.Empty,
                    expiresAt = (string?)null,
                });
            }

            user.LastLoginAt = now;
            var loginResult = await IssueSessionAndCsrfAsync(user, db, clock, config, antiforgery, env, httpContext, true, "login_rotation", ct);
            return Results.Ok(new
            {
                mfaRequired = false,
                mfaChallengeToken = (string?)null,
                user = loginResult.User,
                mustChangePassword = loginResult.MustChangePassword,
                csrfToken = loginResult.CsrfToken,
                expiresAt = loginResult.ExpiresAt,
            });
        })
        .AllowAnonymous()
        .WithName("Login");

        endpoints.MapPost("/api/v1/auth/logout", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext sessionContext,
            IAntiforgery antiforgery,
            IWebHostEnvironment env,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApplyNoStoreHeaders(httpContext);
            var current = (CurrentSessionContext)sessionContext;
            if (!string.IsNullOrEmpty(current.SessionId))
            {
                var sess = await db.Sessions.FirstOrDefaultAsync(s => s.Id == current.SessionId, ct);
                if (sess is not null && !sess.RevokedAt.HasValue)
                {
                    sess.RevokedAt = clock.UtcNow;
                    sess.RevokeReason = "logout";
                    await db.SaveChangesAsync(ct);
                }
            }

            httpContext.Response.Cookies.Delete(ForgeSessionAuthHandler.CookieName, new CookieOptions
            {
                HttpOnly = true,
                Path = "/",
                SameSite = SameSiteMode.Lax,
                Secure = !env.IsDevelopment() && !env.IsEnvironment("Testing"),
            });

            httpContext.User = new ClaimsPrincipal(new ClaimsIdentity());
            var nextCsrf = antiforgery.GetAndStoreTokens(httpContext);
            return Results.Ok(new { csrfToken = nextCsrf.RequestToken ?? string.Empty });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("Logout");

        endpoints.MapPost("/api/v1/auth/change-password", async (
            ChangePasswordRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext sessionContext,
            IAntiforgery antiforgery,
            IWebHostEnvironment env,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var userId = sessionContext.UserId!;
            var user = await db.Users.FirstAsync(u => u.Id == userId, ct);
            if (!PasswordHasherService.VerifyPassword(req.CurrentPassword, user.PasswordHash))
            {
                throw new DomainException("https://forge.invalid/problems/invalid-credentials", "Current password is incorrect.", 403);
            }

            PasswordPolicy.ValidateOrThrow(req.NewPassword);

            var now = clock.UtcNow;
            user.PasswordHash = PasswordHasherService.HashPassword(req.NewPassword);
            user.MustChangePassword = false;
            user.SecurityStamp = Guid.NewGuid().ToString("N");
            user.Version += 1;

            // AC-028: Revoke ALL existing sessions for this user
            var activeSessions = await db.Sessions
                .Where(s => s.UserId == user.Id && s.RevokedAt == null)
                .ToListAsync(ct);
            foreach (var s in activeSessions)
            {
                s.RevokedAt = now;
                s.RevokeReason = "password_changed";
            }

            AuditService.AddAuditEvent(db, now, user.Id, user.Role, "user.password_changed", "user", user.Id, sessionContext.BranchId!, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);

            ApplyNoStoreHeaders(httpContext);
            httpContext.Response.Cookies.Delete(ForgeSessionAuthHandler.CookieName, new CookieOptions
            {
                HttpOnly = true,
                Path = "/",
                SameSite = SameSiteMode.Lax,
                Secure = !env.IsDevelopment() && !env.IsEnvironment("Testing"),
            });

            httpContext.User = new ClaimsPrincipal(new ClaimsIdentity());
            var nextCsrf = antiforgery.GetAndStoreTokens(httpContext);
            return Results.Ok(new { changed = true, csrfToken = nextCsrf.RequestToken ?? string.Empty });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("ChangePassword");

        endpoints.MapPost("/api/v1/auth/switch-branch", async (
            SwitchBranchRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext sessionContext,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApplyNoStoreHeaders(httpContext);
            if (string.IsNullOrWhiteSpace(req.BranchId))
            {
                throw new DomainException(ProblemTypes.ValidationError, "branchId is required.", 422);
            }

            var targetBranchId = req.BranchId.Trim();
            var branch = await db.Branches.AsNoTracking().FirstOrDefaultAsync(b => b.Id == targetBranchId, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Branch not found.", 404);

            var hasAccess = await db.UserBranches.AnyAsync(ub => ub.UserId == sessionContext.UserId && ub.BranchId == branch.Id, ct);
            if (!hasAccess)
            {
                if (sessionContext.Role == RoleNames.Owner)
                {
                    db.UserBranches.Add(new UserBranch { UserId = sessionContext.UserId!, BranchId = branch.Id });
                }
                else
                {
                    throw new DomainException("https://forge.invalid/problems/forbidden", "You do not have access to the selected branch.", 403);
                }
            }

            var current = (CurrentSessionContext)sessionContext;
            var sess = await db.Sessions.FirstOrDefaultAsync(s => s.Id == current.SessionId && s.RevokedAt == null, ct)
                ?? throw new DomainException("https://forge.invalid/problems/not-found", "Active session not found.", 404);

            sess.ActiveBranchId = branch.Id;
            AuditService.AddAuditEvent(
                db,
                clock.UtcNow,
                sessionContext.UserId,
                sessionContext.Role!,
                "auth.branch_switched",
                "branch",
                branch.Id,
                branch.Id,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString(),
                new Dictionary<string, object?> { ["branchName"] = branch.Name });

            await db.SaveChangesAsync(ct);

            return Results.Ok(new
            {
                branchId = branch.Id,
                branchName = branch.Name,
                currency = branch.Currency,
                timeZone = branch.TimeZone,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("SwitchBranch");

        return endpoints;
    }

    internal sealed record IssuedSessionResult(SessionUserDto User, bool MustChangePassword, string CsrfToken, string ExpiresAt);

    internal static async Task<IssuedSessionResult> IssueSessionAndCsrfAsync(
        User user,
        ForgeDbContext db,
        IAppClock clock,
        IConfiguration config,
        IAntiforgery antiforgery,
        IWebHostEnvironment env,
        HttpContext httpContext,
        bool revokeExistingCookieSession,
        string revokeReason,
        CancellationToken ct,
        string? preferredBranchId = null)
    {
        var now = clock.UtcNow;
        if (revokeExistingCookieSession
            && httpContext.Request.Cookies.TryGetValue(ForgeSessionAuthHandler.CookieName, out var oldRaw)
            && !string.IsNullOrWhiteSpace(oldRaw))
        {
            var oldHash = SessionTokenHelper.HashToken(oldRaw);
            var oldSession = await db.Sessions.FirstOrDefaultAsync(s => s.Id == oldHash && s.RevokedAt == null, ct);
            if (oldSession is not null)
            {
                oldSession.RevokedAt = now;
                oldSession.RevokeReason = revokeReason;
            }
        }

        string? resolvedBranchId = null;
        if (!string.IsNullOrWhiteSpace(preferredBranchId))
        {
            resolvedBranchId = await db.UserBranches
                .Where(ub => ub.UserId == user.Id && ub.BranchId == preferredBranchId)
                .Select(ub => ub.BranchId)
                .FirstOrDefaultAsync(ct);
        }

        resolvedBranchId ??= await (
            from ub in db.UserBranches
            join b in db.Branches.AsNoTracking() on ub.BranchId equals b.Id
            where ub.UserId == user.Id
            orderby b.IsDefault descending, b.CreatedAt
            select ub.BranchId
        ).FirstOrDefaultAsync(ct);

        var branchId = resolvedBranchId ?? string.Empty;

        var idleTimeout = ForgeSessionAuthHandler.GetIdleTimeout(config);
        var absLifetime = ForgeSessionAuthHandler.GetAbsoluteLifetime(config);
        var rawSessionToken = SessionTokenHelper.GenerateRawToken();
        var session = new Session
        {
            Id = SessionTokenHelper.HashToken(rawSessionToken),
            UserId = user.Id,
            ActiveBranchId = string.IsNullOrEmpty(branchId) ? null : branchId,
            CreatedAt = now,
            LastSeenAt = now,
            IdleExpiresAt = now + idleTimeout,
            AbsoluteExpiresAt = now + absLifetime,
            ClientSummary = httpContext.Request.Headers.UserAgent.ToString().Length > 180
                ? httpContext.Request.Headers.UserAgent.ToString()[..180]
                : httpContext.Request.Headers.UserAgent.ToString(),
        };
        db.Sessions.Add(session);
        await db.SaveChangesAsync(ct);

        httpContext.Response.Cookies.Append(ForgeSessionAuthHandler.CookieName, rawSessionToken, new CookieOptions
        {
            HttpOnly = true,
            Path = "/",
            SameSite = SameSiteMode.Lax,
            Secure = !env.IsDevelopment() && !env.IsEnvironment("Testing"),
            MaxAge = absLifetime.ToTimeSpan(),
        });

        httpContext.User = ForgeSessionAuthHandler.CreatePrincipal(user.Id, user.Role, branchId, session.Id);
        var nextCsrf = antiforgery.GetAndStoreTokens(httpContext);
        return new IssuedSessionResult(
            new SessionUserDto(user.Id, user.DisplayName, user.Role, GetPermissionsForRole(user.Role)),
            user.MustChangePassword,
            nextCsrf.RequestToken ?? string.Empty,
            session.AbsoluteExpiresAt.ToString());
    }

    private static void ApplyNoStoreHeaders(HttpContext httpContext)
    {
        httpContext.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate, private";
        httpContext.Response.Headers.Pragma = "no-cache";
        httpContext.Response.Headers.Expires = "0";
    }

    private static IReadOnlyList<string> GetPermissionsForRole(string role) => role switch
    {
        RoleNames.Owner => ["overview", "members", "billing", "refunds", "plans", "classes", "trainers", "accounts", "settings", "audit", "retention", "reconciliation", "reports"],
        RoleNames.Manager => ["overview", "members", "billing", "plans", "classes", "trainers", "accounts_limited", "settings_read", "reports"],
        RoleNames.Reception => ["overview", "members", "checkin", "billing_record", "classes"],
        RoleNames.Trainer => ["portal", "classes_own", "workouts", "assessments", "maintenance"],
        RoleNames.Member => ["portal", "classes_read"],
        _ => []
    };
}
