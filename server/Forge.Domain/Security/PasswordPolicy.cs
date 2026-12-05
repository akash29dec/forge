using Forge.Domain.Exceptions;

namespace Forge.Domain.Security;

/// <summary>
/// Enforces policy D-21: minimum 12 characters, no forced character classes, and offline breached-password rejection.
/// </summary>
public static class PasswordPolicy
{
    public const int MinimumLength = 12;

    private static readonly HashSet<string> CommonBreachedPasswords = new(StringComparer.OrdinalIgnoreCase)
    {
        "123456789012",
        "password1234",
        "password12345",
        "qwertyuiop12",
        "letmein12345",
        "admin1234567",
        "welcome12345",
        "forgefitness1",
        "changeme1234",
        "iloveyou1234"
    };

    public static void ValidateOrThrow(string? password)
    {
        if (string.IsNullOrEmpty(password) || password.Length < MinimumLength)
        {
            throw new DomainException(
                "https://forge.invalid/problems/validation-error",
                $"Password must be at least {MinimumLength} characters.");
        }

        if (password.Length > 256)
        {
            throw new DomainException(
                "https://forge.invalid/problems/validation-error",
                "Password must not exceed 256 characters.");
        }

        if (CommonBreachedPasswords.Contains(password))
        {
            throw new DomainException(
                "https://forge.invalid/problems/validation-error",
                "Password appears in known breached-password lists. Choose a unique password.");
        }
    }
}
