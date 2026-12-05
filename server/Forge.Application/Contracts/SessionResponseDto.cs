namespace Forge.Application.Contracts;

public sealed record SessionUserDto(
    string Id,
    string DisplayName,
    string Role,
    IReadOnlyList<string> Permissions);

public sealed record SessionResponseDto(
    bool Authenticated,
    SessionUserDto? User,
    string CsrfToken,
    string? ExpiresAt,
    bool MustChangePassword = false,
    string? BranchId = null,
    string? BranchName = null);
