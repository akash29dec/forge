namespace Forge.Application.Abstractions;

/// <summary>
/// Authenticated caller identity and server-derived branch scope for the active request.
/// </summary>
public interface ICurrentSessionContext
{
    bool IsAuthenticated { get; }
    string? UserId { get; }
    string? Role { get; }
    string? BranchId { get; }
    bool MustChangePassword { get; }
}
