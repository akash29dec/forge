using Forge.Domain.Entities;
using Forge.Domain.Primitives;
using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Forge.Infrastructure.Services;

public sealed record RetentionDueItem(
    string MemberId,
    string MemberCode,
    string DisplayName,
    LocalDate? LastMembershipEndDate,
    int AssessmentCount,
    bool HasLegalHold);

/// <summary>
/// Implements D-25 health assessment retention (3 years post last membership), legal hold gating,
/// Owner-confirmed permanent erasure + append-only tombstones, and temporary export file cleanup (AC-116, AC-142).
/// </summary>
public static class RetentionService
{
    public static async Task<List<RetentionDueItem>> GetDueRetentionCandidatesAsync(
        ForgeDbContext db,
        string branchId,
        LocalDate today,
        CancellationToken ct)
    {
        var cutoff = today.PlusYears(-3);

        var activeAssessments = await db.Assessments
            .Where(a => a.BranchId == branchId && a.DeletedAt == null)
            .GroupBy(a => a.MemberId)
            .Select(g => new { MemberId = g.Key, Count = g.Count() })
            .ToListAsync(ct);

        if (activeAssessments.Count == 0)
        {
            return [];
        }

        var memberIds = activeAssessments.Select(x => x.MemberId).ToList();
        var members = await db.Members
            .Where(m => m.BranchId == branchId && memberIds.Contains(m.Id))
            .ToDictionaryAsync(m => m.Id, ct);

        var memberships = await db.Memberships
            .Where(ms => ms.BranchId == branchId && memberIds.Contains(ms.MemberId))
            .ToListAsync(ct);

        var heldMembers = await db.LegalHolds
            .Where(h => h.BranchId == branchId && h.Active && memberIds.Contains(h.MemberId))
            .Select(h => h.MemberId)
            .Distinct()
            .ToListAsync(ct);

        var results = new List<RetentionDueItem>();
        foreach (var item in activeAssessments)
        {
            if (!members.TryGetValue(item.MemberId, out var mem)) continue;

            var memShips = memberships.Where(ms => ms.MemberId == item.MemberId).ToList();
            if (memShips.Any(ms => ms.Status is "active" or "frozen" or "scheduled")) continue;

            var lastEnd = memShips.Count > 0 ? memShips.Max(ms => ms.EndDate) : (LocalDate?)null;
            if (lastEnd.HasValue && lastEnd.Value > cutoff) continue;

            results.Add(new RetentionDueItem(
                mem.Id,
                mem.MemberCode,
                $"{mem.FirstName} {mem.LastName}",
                lastEnd,
                item.Count,
                heldMembers.Contains(mem.Id)));
        }

        return results;
    }

    public static async Task<int> EraseMemberAssessmentsAsync(
        ForgeDbContext db,
        string branchId,
        IReadOnlyCollection<string> memberIds,
        string actorUserId,
        string actorRole,
        Instant now,
        string requestId,
        string? ip,
        CancellationToken ct)
    {
        var branch = await db.Branches.FirstAsync(b => b.Id == branchId, ct);
        var today = GymDay.FromUtcInstant(now, branch.TimeZone);
        var due = await GetDueRetentionCandidatesAsync(db, branchId, today, ct);
        var dueSet = due.Where(d => !d.HasLegalHold).Select(d => d.MemberId).ToHashSet(StringComparer.Ordinal);

        var wipedCount = 0;
        foreach (var memberId in memberIds.Distinct(StringComparer.Ordinal))
        {
            if (!dueSet.Contains(memberId)) continue;

            var assessments = await db.Assessments
                .Where(a => a.BranchId == branchId && a.MemberId == memberId && a.DeletedAt == null)
                .ToListAsync(ct);

            foreach (var asm in assessments)
            {
                asm.MeasuresJson = "{}";
                asm.Notes = null;
                asm.DeletedAt = now;
                wipedCount++;
            }

            if (assessments.Count > 0)
            {
                db.PrivacyActionTombstones.Add(new PrivacyActionTombstone
                {
                    Id = $"tmb_{Guid.NewGuid():N}",
                    BranchId = branchId,
                    TargetType = "member",
                    TargetId = memberId,
                    ActionType = "retention_wipe_assessments",
                    EffectiveAt = now,
                    ReasonCode = "retention_3y_policy",
                    CreatedBy = actorUserId,
                    CreatedAt = now,
                });
                AuditService.AddAuditEvent(db, now, actorUserId, actorRole, "retention.assessments_deleted", "member", memberId, branchId, requestId, ip, new Dictionary<string, object?> { ["wipedCount"] = assessments.Count });
            }
        }

        return wipedCount;
    }

    public static async Task<int> CleanupExpiredExportsAsync(ForgeDbContext db, Instant now, CancellationToken ct)
    {
        var expired = await db.ExportArtifacts
            .Where(e => e.DeletedAt == null && e.ExpiresAt <= now)
            .ToListAsync(ct);

        var cleaned = 0;
        foreach (var item in expired)
        {
            if (File.Exists(item.FilePath))
            {
                File.Delete(item.FilePath);
            }
            item.DeletedAt = now;
            cleaned++;
        }

        if (cleaned > 0)
        {
            await db.SaveChangesAsync(ct);
        }

        return cleaned;
    }

    /// <summary>
    /// Replays append-only privacy tombstones after a database restore so deleted/anonymized PII never resurfaces (AC-142).
    /// </summary>
    public static async Task<int> ReplayTombstonesAsync(ForgeDbContext db, string branchId, CancellationToken ct)
    {
        var tombstones = await db.PrivacyActionTombstones
            .Where(t => t.BranchId == branchId)
            .OrderBy(t => t.EffectiveAt)
            .ToListAsync(ct);

        var reapplied = 0;
        foreach (var t in tombstones)
        {
            if (t.ActionType == "anonymize_member")
            {
                var mem = await db.Members.FirstOrDefaultAsync(m => m.BranchId == branchId && m.Id == t.TargetId, ct);
                if (mem is not null && mem.Status != "anonymized")
                {
                    mem.FirstName = "Anonymized";
                    mem.LastName = mem.MemberCode;
                    mem.Phone = null;
                    mem.Email = null;
                    mem.Notes = null;
                    mem.Status = "anonymized";
                    mem.AnonymizedAt = t.EffectiveAt;
                    reapplied++;
                }
            }
            else if (t.ActionType == "retention_wipe_assessments")
            {
                var asms = await db.Assessments
                    .Where(a => a.BranchId == branchId && a.MemberId == t.TargetId && a.DeletedAt == null && a.CreatedAt <= t.EffectiveAt)
                    .ToListAsync(ct);
                foreach (var a in asms)
                {
                    a.MeasuresJson = "{}";
                    a.Notes = null;
                    a.DeletedAt = t.EffectiveAt;
                    reapplied++;
                }
            }
        }

        if (reapplied > 0)
        {
            await db.SaveChangesAsync(ct);
        }

        return reapplied;
    }
}
