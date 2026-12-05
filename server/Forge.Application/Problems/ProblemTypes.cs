namespace Forge.Application.Problems;

/// <summary>
/// Stable RFC 7807 / 9457 machine-readable problem identifiers (Part 2 section 8.3.2).
/// </summary>
public static class ProblemTypes
{
    public const string ValidationError = "https://forge.invalid/problems/validation-error";
    public const string CsrfValidationFailed = "csrf-validation-failed";
    public const string PasswordChangeRequired = "password-change-required";
    public const string PreconditionRequired = "https://forge.invalid/problems/precondition-required";
    public const string PreconditionFailed = "https://forge.invalid/problems/precondition-failed";
    public const string IdempotencyConflict = "https://forge.invalid/problems/idempotency-conflict";
    public const string RateLimitExceeded = "https://forge.invalid/problems/rate-limit-exceeded";
    public const string ServiceUnavailable = "https://forge.invalid/problems/service-unavailable";
}
