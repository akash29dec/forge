using Forge.Application.Abstractions;
using NodaTime;

namespace Forge.Infrastructure.Time;

public sealed class NodaTimeAppClock : IAppClock
{
    public Instant UtcNow => SystemClock.Instance.GetCurrentInstant();
}
