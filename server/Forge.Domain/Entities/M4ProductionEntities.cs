using NodaTime;

namespace Forge.Domain.Entities;

public sealed class MfaCredential
{
    public string Id { get; set; } = string.Empty;
    public string UserId { get; set; } = string.Empty;
    public string SecretBase32 { get; set; } = string.Empty;
    public Instant CreatedAt { get; set; }
    public Instant? VerifiedAt { get; set; }
}

public sealed class MfaRecoveryCode
{
    public string Id { get; set; } = string.Empty;
    public string UserId { get; set; } = string.Empty;
    public string CodeHash { get; set; } = string.Empty;
    public Instant? UsedAt { get; set; }
    public Instant CreatedAt { get; set; }
}

public sealed class MfaChallenge
{
    public string Id { get; set; } = string.Empty;
    public string UserId { get; set; } = string.Empty;
    public string TokenHash { get; set; } = string.Empty;
    public Instant ExpiresAt { get; set; }
    public Instant? ConsumedAt { get; set; }
    public Instant CreatedAt { get; set; }
}
