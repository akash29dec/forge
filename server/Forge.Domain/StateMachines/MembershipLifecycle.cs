using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using NodaTime;

namespace Forge.Domain.StateMachines;

public static class MembershipLifecycle
{
    public const int DefaultMaxFreezeDays = 30;
    public const int MaxFreezesPer365Days = 2;

    public static string DeriveMemberAccessStatus(
        string memberStatus,
        IEnumerable<Membership> memberships,
        LocalDate todayGymDay)
    {
        if (memberStatus == "anonymized")
        {
            return "anonymized";
        }

        var list = memberships as IReadOnlyCollection<Membership> ?? memberships.ToList();
        if (list.Any(m => m.Status == "active" && m.StartDate <= todayGymDay && m.EndDate >= todayGymDay))
        {
            return "active";
        }
        if (list.Any(m => m.Status == "frozen"))
        {
            return "frozen";
        }
        if (list.Any(m => m.Status == "scheduled" && m.StartDate > todayGymDay))
        {
            return "scheduled";
        }
        if (list.Count > 0)
        {
            return "expired";
        }
        return "none";
    }

    public static int ComputeRemainingDays(LocalDate endDate, LocalDate freezeStartDate)
    {
        var days = Period.DaysBetween(freezeStartDate, endDate) + 1;
        if (days <= 0)
        {
            throw new DomainException("https://forge.invalid/problems/invalid-freeze", "Freeze start date cannot be after membership end date.");
        }
        return days;
    }

    public static LocalDate ComputeResumedEndDate(LocalDate resumeDate, int remainingDays)
    {
        if (remainingDays <= 0)
        {
            throw new DomainException("https://forge.invalid/problems/invalid-freeze", "Remaining days must be positive.");
        }
        return resumeDate.PlusDays(remainingDays - 1);
    }

    public static void ValidateFreezeRequest(
        Membership membership,
        PlanVersion planVersion,
        IReadOnlyCollection<Membership> allMemberMemberships,
        IReadOnlyCollection<Freeze> existingMembershipFreezes,
        LocalDate startDate,
        LocalDate plannedResumeDate,
        LocalDate todayGymDay,
        string reason,
        int branchMaxFreezeDays = DefaultMaxFreezeDays)
    {
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "Freeze reason is required.");
        }
        if (membership.Status != "active")
        {
            throw new DomainException("https://forge.invalid/problems/freeze-not-allowed", $"Cannot freeze membership with status '{membership.Status}'.", 409);
        }
        if (membership.CancelEffectiveDate.HasValue)
        {
            throw new DomainException("https://forge.invalid/problems/freeze-not-allowed", "Cannot freeze a membership that has a scheduled cancellation.", 409);
        }
        if (!planVersion.FreezeAllowed)
        {
            throw new DomainException("https://forge.invalid/problems/freeze-not-allowed", "Plan version does not allow freezing.", 422);
        }
        if (startDate < todayGymDay)
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "Freeze startDate cannot be in the past.");
        }
        if (plannedResumeDate <= startDate)
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "plannedResumeDate must be after startDate.");
        }
        if (startDate > membership.EndDate)
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "Freeze startDate cannot exceed current membership endDate.");
        }

        var requestedDays = Period.DaysBetween(startDate, plannedResumeDate);
        var cap = Math.Min(planVersion.MaxFreezeDays, branchMaxFreezeDays);
        if (requestedDays > cap)
        {
            throw new DomainException("https://forge.invalid/problems/freeze-limit-exceeded", $"Requested freeze of {requestedDays} days exceeds maximum allowed {cap} days.", 422);
        }

        var laterMembership = allMemberMemberships
            .Where(m => m.Id != membership.Id && m.Status != "cancelled" && m.StartDate > membership.EndDate)
            .OrderBy(m => m.StartDate)
            .FirstOrDefault();

        if (laterMembership is not null)
        {
            throw new DomainException("https://forge.invalid/problems/freeze-not-allowed", $"Cannot freeze because a later membership starts on {laterMembership.StartDate:yyyy-MM-dd}.", 409);
        }

        if (existingMembershipFreezes.Any(f => f.Status is "scheduled" or "active"))
        {
            throw new DomainException("https://forge.invalid/problems/freeze-conflict", "Membership already has an open or scheduled freeze.", 409);
        }

        var windowStart = startDate.PlusDays(-364);
        var rollingCount = existingMembershipFreezes.Count(f =>
            f.Status != "cancelled" &&
            f.StartDate >= windowStart &&
            f.StartDate <= startDate);

        if (rollingCount >= MaxFreezesPer365Days)
        {
            throw new DomainException("https://forge.invalid/problems/freeze-limit-exceeded", $"Maximum of {MaxFreezesPer365Days} freezes per rolling 365 days reached.", 422);
        }
    }

    public static LocalDate ComputeRenewalStartDate(Membership previous, LocalDate todayGymDay)
    {
        if (previous.Status is not ("active" or "expired"))
        {
            throw new DomainException("https://forge.invalid/problems/renewal-not-allowed", $"Cannot renew membership in status '{previous.Status}'.", 409);
        }
        if (previous.CancelEffectiveDate.HasValue)
        {
            throw new DomainException("https://forge.invalid/problems/renewal-not-allowed", "Cannot renew a membership with a scheduled cancellation.", 409);
        }

        return previous.EndDate >= todayGymDay
            ? previous.EndDate.PlusDays(1)
            : todayGymDay;
    }

    /// <summary>
    /// Guardrail G-02: Cancelling a scheduled or active membership never violates end_date >= start_date.
    /// </summary>
    public static LocalDate ComputeCancelledEndDate(Membership membership, LocalDate effectiveDate)
    {
        var minAllowed = membership.StartDate;
        var candidate = effectiveDate < membership.EndDate ? effectiveDate : membership.EndDate;
        return candidate < minAllowed ? minAllowed : candidate;
    }

    public static void ValidateRefundDeallocations(
        long paymentAmountMinor,
        long alreadyRefundedMinor,
        long unallocatedMinor,
        long requestedRefundMinor,
        IReadOnlyDictionary<string, long> existingNetAllocationByInvoice,
        IReadOnlyList<(string InvoiceId, long AmountMinor)> requestedDeallocations)
    {
        if (requestedRefundMinor <= 0)
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "Refund amount must be positive.");
        }

        var remainingRefundable = paymentAmountMinor - alreadyRefundedMinor;
        if (requestedRefundMinor > remainingRefundable)
        {
            throw new DomainException("https://forge.invalid/problems/refund-exceeds-payment", "Refund exceeds remaining refundable amount.", 409);
        }

        var requiredDealloc = Math.Max(0, requestedRefundMinor - unallocatedMinor);
        if (requestedRefundMinor <= unallocatedMinor)
        {
            if (requestedDeallocations.Count > 0)
            {
                throw new DomainException("https://forge.invalid/problems/validation-error", "Deallocations must be empty when refund is covered by unallocated credit.");
            }
            return;
        }

        if (requestedDeallocations.Any(d => d.AmountMinor <= 0))
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "Each deallocation amount must be positive.");
        }

        var grouped = requestedDeallocations
            .GroupBy(d => d.InvoiceId)
            .ToDictionary(g => g.Key, g => g.Sum(x => x.AmountMinor));

        var sum = grouped.Values.Sum();
        if (sum != requiredDealloc)
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", $"Deallocation sum ({sum}) must equal exact excess over unallocated credit ({requiredDealloc}).");
        }

        foreach (var (invoiceId, deallocAmount) in grouped)
        {
            var availableOnPair = existingNetAllocationByInvoice.GetValueOrDefault(invoiceId, 0);
            if (deallocAmount > availableOnPair)
            {
                throw new DomainException("https://forge.invalid/problems/validation-error", $"Deallocation for invoice '{invoiceId}' exceeds net allocated amount from this payment.");
            }
        }
    }
}
