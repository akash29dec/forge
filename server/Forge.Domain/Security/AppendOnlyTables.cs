namespace Forge.Domain.Security;

/// <summary>
/// Authoritative list of append-only PostgreSQL tables where forge_app receives SELECT and INSERT only (Part 1 A8.1).
/// </summary>
public static class AppendOnlyTables
{
    public static readonly IReadOnlyList<string> All =
    [
        "payments",
        "payment_allocations",
        "refunds",
        "expenses",
        "attendance",
        "membership_events",
        "lead_activities",
        "inventory_movements",
        "audit_events",
        "privacy_action_tombstones"
    ];
}
