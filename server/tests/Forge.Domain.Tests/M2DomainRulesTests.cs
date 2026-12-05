using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Domain.Security;
using Forge.Domain.StateMachines;
using NodaTime;
using Xunit;

namespace Forge.Domain.Tests;

public sealed class M2DomainRulesTests
{
    [Fact]
    public void FreezeAndResume_RecalculatesEndDateWithoutLosingOrGainingDays_AC007()
    {
        var start = new LocalDate(2026, 6, 1);
        var origEnd = new LocalDate(2026, 6, 30);
        var resume = new LocalDate(2026, 6, 11);

        var remaining = MembershipLifecycle.ComputeRemainingDays(origEnd, start);
        Assert.Equal(30, remaining);

        var newEnd = MembershipLifecycle.ComputeResumedEndDate(resume, remaining);
        Assert.Equal(new LocalDate(2026, 7, 10), newEnd);
    }

    [Fact]
    public void FreezeValidation_EnforcesCapsAndFutureMembershipBlocks_AC008_AC072_AC122()
    {
        var today = new LocalDate(2026, 6, 1);
        var ms = new Membership { Id = "ms1", MemberId = "m1", StartDate = new LocalDate(2026, 5, 1), EndDate = new LocalDate(2026, 7, 30), Status = "active" };
        var pv = new PlanVersion { Id = "pv1", FreezeAllowed = true, MaxFreezeDays = 15 };

        // Exceeds 15-day plan cap
        Assert.Throws<DomainException>(() =>
            MembershipLifecycle.ValidateFreezeRequest(ms, pv, [ms], [], today, today.PlusDays(20), today, "Trip"));

        // Later non-cancelled renewal exists -> rejected
        var renewal = new Membership { Id = "ms2", MemberId = "m1", StartDate = new LocalDate(2026, 7, 31), EndDate = new LocalDate(2026, 8, 30), Status = "scheduled" };
        Assert.Throws<DomainException>(() =>
            MembershipLifecycle.ValidateFreezeRequest(ms, pv, [ms, renewal], [], today, today.PlusDays(5), today, "Trip"));

        // Scheduled membership cannot be frozen
        var sched = new Membership { Id = "ms3", MemberId = "m1", StartDate = today.PlusDays(5), EndDate = today.PlusDays(34), Status = "scheduled" };
        Assert.Throws<DomainException>(() =>
            MembershipLifecycle.ValidateFreezeRequest(sched, pv, [sched], [], today.PlusDays(5), today.PlusDays(10), today, "Trip"));

        // 3rd freeze in rolling 365 days rejected
        var f1 = new Freeze { Id = "f1", MembershipId = "ms1", StartDate = today.PlusDays(-100), PlannedResumeDate = today.PlusDays(-95), Status = "resumed" };
        var f2 = new Freeze { Id = "f2", MembershipId = "ms1", StartDate = today.PlusDays(-30), PlannedResumeDate = today.PlusDays(-25), Status = "resumed" };
        Assert.Throws<DomainException>(() =>
            MembershipLifecycle.ValidateFreezeRequest(ms, pv, [ms], [f1, f2], today, today.PlusDays(5), today, "Trip"));
    }

    [Fact]
    public void CancelledScheduledMembership_NeverViolatesEndDateCheck_G02()
    {
        var sched = new Membership
        {
            Id = "ms_s",
            StartDate = new LocalDate(2026, 12, 10),
            EndDate = new LocalDate(2027, 1, 9),
            Status = "scheduled"
        };
        var trimmed = MembershipLifecycle.ComputeCancelledEndDate(sched, new LocalDate(2026, 11, 30));
        Assert.True(trimmed >= sched.StartDate);
        Assert.Equal(sched.StartDate, trimmed);
    }

    [Fact]
    public void RefundDeallocation_EnforcesExactExcessMath_AC136_AC137()
    {
        var allocated = new Dictionary<string, long> { ["invA"] = 800, ["invB"] = 700, ["invC"] = 300 };

        // Payment 2000, unallocated 200, refund 1000 -> requires exact 800 deallocation
        MembershipLifecycle.ValidateRefundDeallocations(
            2000, 0, 200, 1000, allocated, [("invA", 500), ("invB", 300)]);

        // Insufficient deallocation (700 instead of 800) -> rejected
        Assert.Throws<DomainException>(() =>
            MembershipLifecycle.ValidateRefundDeallocations(
                2000, 0, 200, 1000, allocated, [("invA", 400), ("invB", 300)]));

        // Extra deallocation when covered by unallocated credit -> rejected
        Assert.Throws<DomainException>(() =>
            MembershipLifecycle.ValidateRefundDeallocations(
                2000, 0, 200, 150, allocated, [("invA", 50)]));
    }

    [Fact]
    public void PasswordPolicy_RejectsShortOrBreachedPassphrases()
    {
        Assert.Throws<DomainException>(() => PasswordPolicy.ValidateOrThrow("short123"));
        Assert.Throws<DomainException>(() => PasswordPolicy.ValidateOrThrow("password1234"));
        PasswordPolicy.ValidateOrThrow("forge gym secure 2026");
    }
}
