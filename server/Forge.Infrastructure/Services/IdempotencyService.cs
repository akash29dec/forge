using System.Text.Json;
using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Npgsql;

namespace Forge.Infrastructure.Services;

public sealed record IdempotencyReplay(int StatusCode, string BodyJson);

public static class IdempotencyService
{
    public static async Task<IdempotencyReplay?> BeginOrReplayAsync(
        ForgeDbContext db,
        string branchId,
        string userId,
        string? key,
        string method,
        string path,
        object requestPayload,
        Instant now,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(key))
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "Idempotency-Key header is required.", 400);
        }

        var canonicalJson = JsonSerializer.Serialize(requestPayload);
        var requestHash = SessionTokenHelper.HashCanonicalPayload(method, path, canonicalJson);
        var expiresAt = now + Duration.FromHours(24);

        var inserted = await db.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT INTO idempotency_records (branch_id, user_id, "key", request_hash, status, created_at, expires_at)
            VALUES ({branchId}, {userId}, {key}, {requestHash}, 'in_progress', {now}, {expiresAt})
            ON CONFLICT (branch_id, user_id, "key") DO NOTHING;
            """,
            ct);

        if (inserted == 1)
        {
            return null;
        }

        var existing = await db.IdempotencyRecords
            .FirstOrDefaultAsync(r => r.BranchId == branchId && r.UserId == userId && r.Key == key, ct);

        if (existing is not null && existing.ExpiresAt > now)
        {
            if (!string.Equals(existing.RequestHash, requestHash, StringComparison.Ordinal))
            {
                throw new DomainException(
                    "https://forge.invalid/problems/idempotency-conflict",
                    "Idempotency-Key reused with a different request payload.",
                    409);
            }

            if (existing.Status == "completed" && existing.ResponseStatus.HasValue && existing.ResponseBodyJson is not null)
            {
                return new IdempotencyReplay(existing.ResponseStatus.Value, existing.ResponseBodyJson);
            }

            throw new DomainException(
                "https://forge.invalid/problems/idempotency-conflict",
                "A matching request with this Idempotency-Key is currently in progress.",
                409);
        }

        if (existing is not null)
        {
            existing.RequestHash = requestHash;
            existing.Status = "in_progress";
            existing.ResponseStatus = null;
            existing.ResponseBodyJson = null;
            existing.CreatedAt = now;
            existing.ExpiresAt = expiresAt;
            await db.SaveChangesAsync(ct);
        }

        return null;
    }

    public static async Task CompleteAsync(
        ForgeDbContext db,
        string branchId,
        string userId,
        string key,
        int statusCode,
        object responsePayload,
        CancellationToken ct)
    {
        var json = JsonSerializer.Serialize(responsePayload);
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"""
            UPDATE idempotency_records
            SET status = 'completed', response_status = {statusCode}, response_body = {json}::jsonb
            WHERE branch_id = {branchId} AND user_id = {userId} AND "key" = {key};
            """,
            ct);
    }
}
