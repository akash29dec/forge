using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Application.Problems;
using Forge.Application.Security;
using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Services;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.EntityFrameworkCore;

namespace Forge.Api.Endpoints;

public static class MfaEndpoints
{
    public sealed record VerifyMfaRequest(string Code);
    public sealed record MfaChallengeRequest(string ChallengeToken, string? Code, string? RecoveryCode);

    public static IEndpointRouteBuilder MapMfaEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/auth/mfa/status", async (
            ForgeDbContext db,
            ICurrentSessionContext session,
            CancellationToken ct) =>
        {
            var user = await db.Users.FirstAsync(u => u.Id == session.UserId, ct);
            var cred = await db.MfaCredentials.FirstOrDefaultAsync(c => c.UserId == user.Id, ct);
            var remainingRecoveryCodes = await db.MfaRecoveryCodes.CountAsync(r => r.UserId == user.Id && r.UsedAt == null, ct);

            return Results.Ok(new
            {
                mfaEnabled = user.MfaEnabled,
                verifiedAt = cred?.VerifiedAt?.ToString(),
                remainingRecoveryCodes,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.Authenticated)
        .WithName("GetMfaStatus");

        endpoints.MapPost("/api/v1/auth/mfa/setup", async (
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ApplyNoStoreHeaders(httpContext);
            var user = await db.Users.FirstAsync(u => u.Id == session.UserId, ct);
            if (user.MfaEnabled)
            {
                throw new DomainException("https://forge.invalid/problems/conflict", "MFA is already enabled on this account.", 409);
            }

            var secret = TotpService.GenerateSecretBase32();
            var now = clock.UtcNow;
            var existing = await db.MfaCredentials.FirstOrDefaultAsync(c => c.UserId == user.Id, ct);
            if (existing is null)
            {
                db.MfaCredentials.Add(new MfaCredential
                {
                    Id = $"mfa_{Guid.NewGuid():N}",
                    UserId = user.Id,
                    SecretBase32 = secret,
                    CreatedAt = now,
                });
            }
            else
            {
                existing.SecretBase32 = secret;
                existing.CreatedAt = now;
                existing.VerifiedAt = null;
            }

            await db.SaveChangesAsync(ct);
            return Results.Ok(new
            {
                secretBase32 = secret,
                otpauthUri = TotpService.BuildOtpAuthUri("Forge", user.Email, secret),
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("SetupMfa");

        endpoints.MapPost("/api/v1/auth/mfa/verify", async (
            VerifyMfaRequest req,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            IConfiguration config,
            IAntiforgery antiforgery,
            IWebHostEnvironment env,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ApplyNoStoreHeaders(httpContext);
            var user = await db.Users.FirstAsync(u => u.Id == session.UserId, ct);
            var cred = await db.MfaCredentials.FirstOrDefaultAsync(c => c.UserId == user.Id, ct)
                ?? throw new DomainException("https://forge.invalid/problems/conflict", "Run MFA setup before verification.", 409);

            var now = clock.UtcNow;
            if (!TotpService.VerifyCode(cred.SecretBase32, req.Code, now))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Invalid 6-digit authenticator code.", 422);
            }

            cred.VerifiedAt = now;
            user.MfaEnabled = true;
            user.SecurityStamp = Guid.NewGuid().ToString("N");

            var oldCodes = await db.MfaRecoveryCodes.Where(r => r.UserId == user.Id).ToListAsync(ct);
            if (oldCodes.Count > 0) db.MfaRecoveryCodes.RemoveRange(oldCodes);

            var rawCodes = TotpService.GenerateRecoveryCodes(8);
            foreach (var raw in rawCodes)
            {
                db.MfaRecoveryCodes.Add(new MfaRecoveryCode
                {
                    Id = $"mfarc_{Guid.NewGuid():N}",
                    UserId = user.Id,
                    CodeHash = SessionTokenHelper.HashToken(raw.Trim().ToUpperInvariant()),
                    CreatedAt = now,
                });
            }

            AuditService.AddAuditEvent(db, now, user.Id, user.Role, "auth.mfa_enabled", "user", user.Id, session.BranchId!, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());

            // AC-132: Rotate session token on MFA privilege activation
            var issued = await SetupAndAuthEndpoints.IssueSessionAndCsrfAsync(
                user, db, clock, config, antiforgery, env, httpContext, true, "mfa_enabled_rotation", ct, session.BranchId);

            return Results.Ok(new
            {
                enabled = true,
                recoveryCodes = rawCodes,
                csrfToken = issued.CsrfToken,
                expiresAt = issued.ExpiresAt,
            });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("VerifyAndEnableMfa");

        endpoints.MapPost("/api/v1/auth/mfa/challenge", async (
            MfaChallengeRequest req,
            ForgeDbContext db,
            IAppClock clock,
            IConfiguration config,
            IAntiforgery antiforgery,
            IWebHostEnvironment env,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            ApiHelpers.ApplyNoStoreHeaders(httpContext);
            if (string.IsNullOrWhiteSpace(req.ChallengeToken))
            {
                throw new DomainException("https://forge.invalid/problems/invalid-credentials", "MFA challenge token is required.", 401);
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var now = clock.UtcNow;
            var tokenHash = SessionTokenHelper.HashToken(req.ChallengeToken.Trim());
            var challenge = await db.MfaChallenges
                .FromSqlInterpolated($"SELECT * FROM mfa_challenges WHERE token_hash = {tokenHash} FOR UPDATE")
                .FirstOrDefaultAsync(ct);
            if (challenge is null || challenge.ConsumedAt.HasValue || challenge.ExpiresAt <= now)
            {
                throw new DomainException("https://forge.invalid/problems/invalid-credentials", "MFA challenge expired or invalid.", 401);
            }

            var user = await db.Users.FirstOrDefaultAsync(u => u.Id == challenge.UserId && u.Status == "active", ct)
                ?? throw new DomainException("https://forge.invalid/problems/invalid-credentials", "Invalid MFA challenge.", 401);

            var cred = await db.MfaCredentials.FirstOrDefaultAsync(c => c.UserId == user.Id && c.VerifiedAt != null, ct)
                ?? throw new DomainException("https://forge.invalid/problems/invalid-credentials", "MFA credential missing.", 401);

            var verifiedByRecovery = false;
            if (!string.IsNullOrWhiteSpace(req.Code) && TotpService.VerifyCode(cred.SecretBase32, req.Code, now))
            {
                // Valid TOTP
            }
            else if (!string.IsNullOrWhiteSpace(req.RecoveryCode))
            {
                var rcHash = SessionTokenHelper.HashToken(req.RecoveryCode.Trim().ToUpperInvariant());
                var rc = await db.MfaRecoveryCodes
                    .FromSqlInterpolated($"SELECT * FROM mfa_recovery_codes WHERE user_id = {user.Id} AND code_hash = {rcHash} AND used_at IS NULL FOR UPDATE")
                    .FirstOrDefaultAsync(ct);
                if (rc is null)
                {
                    throw new DomainException("https://forge.invalid/problems/invalid-credentials", "Invalid MFA or recovery code.", 401);
                }
                rc.UsedAt = now;
                verifiedByRecovery = true;
            }
            else
            {
                throw new DomainException("https://forge.invalid/problems/invalid-credentials", "Invalid MFA code.", 401);
            }

            challenge.ConsumedAt = now;
            user.LastLoginAt = now;
            var branchId = await db.UserBranches.Where(ub => ub.UserId == user.Id).Select(ub => ub.BranchId).FirstOrDefaultAsync(ct) ?? "unknown";
            AuditService.AddAuditEvent(
                db,
                now,
                user.Id,
                user.Role,
                verifiedByRecovery ? "auth.mfa_recovery_used" : "auth.mfa_verified",
                "user",
                user.Id,
                branchId,
                httpContext.TraceIdentifier,
                httpContext.Connection.RemoteIpAddress?.ToString());

            // AC-132: Mint fresh authenticated session atomically on MFA challenge completion
            var issued = await SetupAndAuthEndpoints.IssueSessionAndCsrfAsync(
                user, db, clock, config, antiforgery, env, httpContext, true, string.Empty, ct);
            await tx.CommitAsync(ct);

            return Results.Ok(new
            {
                user = issued.User,
                mustChangePassword = issued.MustChangePassword,
                csrfToken = issued.CsrfToken,
                expiresAt = issued.ExpiresAt,
            });
        })
        .AllowAnonymous()
        .WithName("CompleteMfaChallenge");

        endpoints.MapPost("/api/v1/users/{id}/mfa-reset", async (
            string id,
            ForgeDbContext db,
            IAppClock clock,
            ICurrentSessionContext session,
            HttpContext httpContext,
            CancellationToken ct) =>
        {
            var branchId = session.BranchId!;
            var belongs = await db.UserBranches.AnyAsync(ub => ub.UserId == id && ub.BranchId == branchId, ct);
            if (!belongs)
            {
                throw new DomainException("https://forge.invalid/problems/not-found", "User not found.", 404);
            }

            var target = await db.Users.FirstAsync(u => u.Id == id, ct);
            var now = clock.UtcNow;
            target.MfaEnabled = false;
            target.SecurityStamp = Guid.NewGuid().ToString("N");

            var creds = await db.MfaCredentials.Where(c => c.UserId == id).ToListAsync(ct);
            if (creds.Count > 0) db.MfaCredentials.RemoveRange(creds);

            var rcs = await db.MfaRecoveryCodes.Where(r => r.UserId == id).ToListAsync(ct);
            if (rcs.Count > 0) db.MfaRecoveryCodes.RemoveRange(rcs);

            var sessions = await db.Sessions.Where(s => s.UserId == id && s.RevokedAt == null).ToListAsync(ct);
            foreach (var s in sessions)
            {
                s.RevokedAt = now;
                s.RevokeReason = "mfa_reset";
            }

            AuditService.AddAuditEvent(db, now, session.UserId, session.Role!, "auth.mfa_reset", "user", target.Id, branchId, httpContext.TraceIdentifier, httpContext.Connection.RemoteIpAddress?.ToString());
            await db.SaveChangesAsync(ct);
            return Results.Ok(new { reset = true });
        })
        .RequireAuthorization(AuthorizationPolicyNames.OwnerOnly)
        .WithName("ResetUserMfa");

        return endpoints;
    }
}
