using Forge.Domain.Entities;
using Forge.Infrastructure.Audit;
using Forge.Infrastructure.Persistence;
using NodaTime;

namespace Forge.Infrastructure.Services;

public static class AuditService
{
    public static void AddAuditEvent(
        ForgeDbContext db,
        Instant now,
        string? actorUserId,
        string actorRole,
        string action,
        string entityType,
        string entityId,
        string branchId,
        string requestId,
        string? ipAddress,
        IReadOnlyDictionary<string, object?>? metadata = null)
    {
        db.AuditEvents.Add(new AuditEvent
        {
            Id = $"aud_{Guid.NewGuid():N}",
            OccurredAt = now,
            ActorUserId = actorUserId,
            ActorRole = string.IsNullOrWhiteSpace(actorRole) ? "anonymous" : actorRole,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            BranchId = branchId,
            MetadataJson = AuditMetadataSanitizer.SerializeSafe(metadata),
            RequestId = requestId,
            IpAddress = ipAddress,
        });
    }
}
