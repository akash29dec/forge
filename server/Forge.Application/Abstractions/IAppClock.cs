using NodaTime;

namespace Forge.Application.Abstractions;

/// <summary>
/// Authoritative server UTC clock abstraction (never trusts browser local clock).
/// </summary>
public interface IAppClock
{
    Instant UtcNow { get; }
}
