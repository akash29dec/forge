using Forge.Domain.Entities;
using Forge.Domain.Primitives;
using Forge.Domain.StateMachines;
using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using NodaTime;

namespace Forge.Infrastructure.Services;

/// <summary>
/// Implements deterministic membership lifecycle transitions and catch-up recovery (Part 2 Sec 10.6 & 10.7).
/// </summary>
public static class MembershipLifecycleService
{
    public static async Task ReconcileBranchThroughTodayAsync(
        ForgeDbContext db,
        string branchId,
        Instant now,
        CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await RowLockHelper.AcquireAdvisoryLockAsync(db, $"lifecycle:{branchId}", ct);

        var branch = await db.Branches.FirstOrDefaultAsync(b => b.Id == branchId, ct);
        if (branch is null)
        {
            await tx.CommitAsync(ct);
            return;
        }

        var today = GymDay.FromUtcInstant(now, branch.TimeZone);
        var zone = DateTimeZoneProviders.Tzdb[branch.TimeZone];
        var checkpoint = await db.JobCheckpoints
            .FirstOrDefaultAsync(c => c.BranchId == branchId && c.JobType == "membership_lifecycle", ct);

        var startDay = checkpoint?.EffectiveThroughGymDay?.PlusDays(1) ?? today;
        if (startDay > today)
        {
            await tx.CommitAsync(ct);
            return;
        }

        var run = new JobRun
        {
            Id = $"jr_{Guid.NewGuid():N}",
            BranchId = branchId,
            JobType = "membership_lifecycle",
            StartedAt = now,
            EffectiveFromGymDay = startDay,
            EffectiveThroughGymDay = today,
            Status = "running",
        };
        db.JobRuns.Add(run);
        await db.SaveChangesAsync(ct);

        var processed = 0;
        for (var day = startDay; day <= today; day = day.PlusDays(1))
        {
            processed += await ApplyTransitionsForDayAsync(db, branchId, zone, null, day, now, ct);
        }

        run.ProcessedCount = processed;
        run.CompletedAt = now;
        run.Status = "completed";

        if (checkpoint is null)
        {
            checkpoint = new JobCheckpoint
            {
                Id = $"jc_{Guid.NewGuid():N}",
                BranchId = branchId,
                JobType = "membership_lifecycle",
                EffectiveThroughGymDay = today,
                UpdatedAt = now,
                LastSuccessfulRunId = run.Id,
            };
            db.JobCheckpoints.Add(checkpoint);
        }
        else
        {
            checkpoint.EffectiveThroughGymDay = today;
            checkpoint.UpdatedAt = now;
            checkpoint.LastSuccessfulRunId = run.Id;
        }

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
    }

    /// <summary>
    /// Section 10.7 #7: Command-side bounded reconciliation for a single member inside an active transaction.
    /// Does not advance global branch checkpoint.
    /// </summary>
    public static async Task<IReadOnlyList<Membership>> ReconcileMemberThroughTodayAsync(
        ForgeDbContext db,
        string branchId,
        string ianaTimeZone,
        string memberId,
        LocalDate todayGymDay,
        Instant now,
        CancellationToken ct)
    {
        var zone = DateTimeZoneProviders.Tzdb[ianaTimeZone];
        var memberships = await db.Memberships.AsNoTracking()
            .Where(m => m.BranchId == branchId && m.MemberId == memberId && m.Status != "cancelled" && m.Status != "expired")
            .ToListAsync(ct);

        if (memberships.Count == 0)
        {
            return memberships;
        }

        var msIds = memberships.Select(m => m.Id).ToList();
        var freezes = await db.Freezes.AsNoTracking()
            .Where(f => f.BranchId == branchId && msIds.Contains(f.MembershipId) && f.Status != "cancelled" && f.Status != "resumed")
            .ToListAsync(ct);

        var dueDates = new List<LocalDate>();
        foreach (var m in memberships)
        {
            if (m.CancelEffectiveDate.HasValue && m.CancelEffectiveDate.Value <= todayGymDay && m.Status is "active" or "scheduled" or "frozen")
                dueDates.Add(m.CancelEffectiveDate.Value);
            if (m.Status == "scheduled" && m.StartDate <= todayGymDay)
                dueDates.Add(m.StartDate);
            if (m.Status == "active" && m.EndDate < todayGymDay)
                dueDates.Add(m.EndDate.PlusDays(1));
        }
        foreach (var f in freezes)
        {
            if (f.Status == "scheduled" && f.StartDate <= todayGymDay)
                dueDates.Add(f.StartDate);
            if (f.Status == "active" && f.PlannedResumeDate <= todayGymDay)
                dueDates.Add(f.PlannedResumeDate);
        }

        if (dueDates.Count == 0)
        {
            return memberships;
        }

        var scanStart = dueDates.Min();
        if (scanStart > todayGymDay)
        {
            scanStart = todayGymDay;
        }

        for (var day = scanStart; day <= todayGymDay; day = day.PlusDays(1))
        {
            await ApplyTransitionsForDayAsync(db, branchId, zone, memberId, day, now, ct);
        }

        return await db.Memberships.AsNoTracking()
            .Where(m => m.BranchId == branchId && m.MemberId == memberId && m.Status != "cancelled" && m.Status != "expired")
            .ToListAsync(ct);
    }

    private static async Task<int> ApplyTransitionsForDayAsync(
        ForgeDbContext db,
        string branchId,
        DateTimeZone zone,
        string? memberIdFilter,
        LocalDate effectiveDay,
        Instant now,
        CancellationToken ct)
    {
        var count = 0;

        // 1. Scheduled cancellations first (10.7 #3)
        var cancelQuery = db.Memberships.Where(m =>
            m.BranchId == branchId &&
            m.CancelEffectiveDate != null &&
            m.CancelEffectiveDate <= effectiveDay &&
            (m.Status == "active" || m.Status == "scheduled" || m.Status == "frozen"));

        if (memberIdFilter is not null)
        {
            cancelQuery = cancelQuery.Where(m => m.MemberId == memberIdFilter);
        }

        var toCancel = await cancelQuery.ToListAsync(ct);
        foreach (var ms in toCancel)
        {
            var eff = ms.CancelEffectiveDate!.Value;
            ms.Status = "cancelled";
            ms.EndDate = MembershipLifecycle.ComputeCancelledEndDate(ms, eff);

            var openFreezes = await db.Freezes
                .Where(f => f.MembershipId == ms.Id && (f.Status == "scheduled" || f.Status == "active"))
                .ToListAsync(ct);
            foreach (var fr in openFreezes)
            {
                fr.Status = "cancelled";
            }

            // Cancel future bookings starting on or after effective cancellation day
            var dayStartUtc = zone.AtStartOfDay(effectiveDay).ToInstant();
            var futureBookings = await (
                from b in db.Bookings
                join c in db.Classes on b.ClassId equals c.Id
                where b.BranchId == branchId && b.MemberId == ms.MemberId && (b.Status == "booked" || b.Status == "waitlisted") && c.StartsAt >= dayStartUtc
                select b
            ).ToListAsync(ct);
            foreach (var bk in futureBookings)
            {
                bk.Status = "cancelled";
                bk.CancelledAt = now;
            }

            await AppendEventIdempotentAsync(db, branchId, ms.Id, "cancelled", eff, null, now, ct);
            AuditService.AddAuditEvent(db, now, null, "system", "membership.cancelled_scheduled", "membership", ms.Id, branchId, "lifecycle-job", null);
            count++;
        }

        // 2. Scheduled membership activations
        var activateQuery = db.Memberships.Where(m =>
            m.BranchId == branchId &&
            m.Status == "scheduled" &&
            m.StartDate <= effectiveDay);
        if (memberIdFilter is not null) activateQuery = activateQuery.Where(m => m.MemberId == memberIdFilter);

        foreach (var ms in await activateQuery.ToListAsync(ct))
        {
            ms.Status = "active";
            await AppendEventIdempotentAsync(db, branchId, ms.Id, "activated", ms.StartDate, null, now, ct);
            count++;
        }

        // 3. Scheduled freeze activations
        var freezeStartQuery = from f in db.Freezes
                               join m in db.Memberships on f.MembershipId equals m.Id
                               where f.BranchId == branchId &&
                                     f.Status == "scheduled" &&
                                     f.StartDate <= effectiveDay &&
                                     m.Status == "active" &&
                                     (memberIdFilter == null || m.MemberId == memberIdFilter)
                               select new { Freeze = f, Membership = m };

        foreach (var item in await freezeStartQuery.ToListAsync(ct))
        {
            item.Freeze.RemainingDays = MembershipLifecycle.ComputeRemainingDays(item.Membership.EndDate, item.Freeze.StartDate);
            item.Freeze.Status = "active";
            item.Membership.Status = "frozen";
            await AppendEventIdempotentAsync(db, branchId, item.Membership.Id, "frozen", item.Freeze.StartDate, null, now, ct);
            count++;
        }

        // 4. Planned freeze auto-resumes
        var freezeResumeQuery = from f in db.Freezes
                                join m in db.Memberships on f.MembershipId equals m.Id
                                where f.BranchId == branchId &&
                                      f.Status == "active" &&
                                      f.PlannedResumeDate <= effectiveDay &&
                                      m.Status == "frozen" &&
                                      (memberIdFilter == null || m.MemberId == memberIdFilter)
                                select new { Freeze = f, Membership = m };

        foreach (var item in await freezeResumeQuery.ToListAsync(ct))
        {
            var r = item.Freeze.PlannedResumeDate;
            var newEnd = MembershipLifecycle.ComputeResumedEndDate(r, item.Freeze.RemainingDays);
            item.Freeze.ResumedOn = r;
            item.Freeze.NewEndDate = newEnd;
            item.Freeze.Status = "resumed";
            item.Membership.Status = "active";
            item.Membership.EndDate = newEnd;
            await AppendEventIdempotentAsync(db, branchId, item.Membership.Id, "resumed", r, null, now, ct);
            count++;
        }

        // 5. Membership expiries (D-07 grace_days = 0)
        var expireQuery = db.Memberships.Where(m =>
            m.BranchId == branchId &&
            m.Status == "active" &&
            m.EndDate < effectiveDay);
        if (memberIdFilter is not null) expireQuery = expireQuery.Where(m => m.MemberId == memberIdFilter);

        foreach (var ms in await expireQuery.ToListAsync(ct))
        {
            ms.Status = "expired";
            var expiryDay = ms.EndDate.PlusDays(1);
            await AppendEventIdempotentAsync(db, branchId, ms.Id, "expired", expiryDay, null, now, ct);
            count++;
        }

        await db.SaveChangesAsync(ct);
        return count;
    }

    public static async Task AppendEventIdempotentAsync(
        ForgeDbContext db,
        string branchId,
        string membershipId,
        string eventType,
        LocalDate occurredOn,
        string? actorUserId,
        Instant now,
        CancellationToken ct,
        string payloadJson = "{}")
    {
        var eventKey = $"{membershipId}:{eventType}:{occurredOn:yyyy-MM-dd}";
        var exists = await db.MembershipEvents.AnyAsync(e => e.EventKey == eventKey, ct);
        if (exists)
        {
            return;
        }

        db.MembershipEvents.Add(new MembershipEvent
        {
            Id = $"me_{Guid.NewGuid():N}",
            BranchId = branchId,
            MembershipId = membershipId,
            EventKey = eventKey,
            Type = eventType,
            OccurredOn = occurredOn,
            ActorUserId = actorUserId,
            PayloadJson = payloadJson,
            CreatedAt = now,
        });
    }
}
