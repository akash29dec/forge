namespace Forge.Application.Security;

/// <summary>
/// Centralized authorization policy identifiers enforced across every protected endpoint (AC-034).
/// </summary>
public static class AuthorizationPolicyNames
{
    public const string Authenticated = "Authenticated";
    public const string OwnerOnly = "OwnerOnly";
    public const string OwnerOrManager = "OwnerOrManager";
    public const string FrontDeskStaff = "FrontDeskStaff";
    public const string StaffAll = "StaffAll";
    public const string PortalUser = "PortalUser";
}
