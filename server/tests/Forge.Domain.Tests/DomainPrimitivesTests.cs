using Forge.Domain.Primitives;
using Forge.Domain.Security;
using NodaTime;
using Xunit;

namespace Forge.Domain.Tests;

public sealed class DomainPrimitivesTests
{
    [Fact]
    public void MoneyMinor_AddAndSubtract_PreservesCurrencyAndMinorUnits()
    {
        var a = new MoneyMinor(250_00, "inr");
        var b = new MoneyMinor(100_00, "INR");

        Assert.Equal(350_00, a.Add(b).AmountMinor);
        Assert.Equal("INR", a.Add(b).Currency);
        Assert.Equal(150_00, a.Subtract(b).AmountMinor);
    }

    [Fact]
    public void MoneyMinor_MismatchedCurrency_Throws()
    {
        var inr = new MoneyMinor(100, "INR");
        var usd = new MoneyMinor(100, "USD");

        Assert.Throws<InvalidOperationException>(() => inr.Add(usd));
    }

    [Fact]
    public void GymDay_ConvertsLateNightUtc_ToBranchLocalDate()
    {
        // 2026-11-30T18:45:00Z is 2026-12-01 00:15 in Asia/Kolkata (+05:30)
        var instant = Instant.FromUtc(2026, 11, 30, 18, 45);
        var gymDay = GymDay.FromUtcInstant(instant, "Asia/Kolkata");

        Assert.Equal(new LocalDate(2026, 12, 1), gymDay);
    }

    [Fact]
    public void RoleNames_UnknownRole_FailsValidation()
    {
        Assert.True(RoleNames.IsValid(RoleNames.Owner));
        Assert.True(RoleNames.IsValid(RoleNames.Member));
        Assert.False(RoleNames.IsValid("admin"));
        Assert.False(RoleNames.IsValid("superuser"));
        Assert.False(RoleNames.IsValid(null));
    }

    [Fact]
    public void AppendOnlyTables_ContainsAllTenGovernedTables()
    {
        Assert.Equal(10, AppendOnlyTables.All.Count);
        Assert.Contains("payments", AppendOnlyTables.All);
        Assert.Contains("payment_allocations", AppendOnlyTables.All);
        Assert.Contains("refunds", AppendOnlyTables.All);
        Assert.Contains("audit_events", AppendOnlyTables.All);
        Assert.Contains("privacy_action_tombstones", AppendOnlyTables.All);
    }
}
