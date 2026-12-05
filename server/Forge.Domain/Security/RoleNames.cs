namespace Forge.Domain.Security;

/// <summary>
/// Canonical Forge user roles (Part 2 section 3.1). Unrecognized roles must fail closed (AC-033).
/// </summary>
public static class RoleNames
{
    public const string Owner = "owner";
    public const string Manager = "manager";
    public const string Reception = "reception";
    public const string Trainer = "trainer";
    public const string Member = "member";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        Owner,
        Manager,
        Reception,
        Trainer,
        Member
    };

    public static bool IsValid(string? role) =>
        !string.IsNullOrWhiteSpace(role) && All.Contains(role);
}
