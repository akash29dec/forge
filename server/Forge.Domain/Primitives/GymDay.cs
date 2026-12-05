using NodaTime;

namespace Forge.Domain.Primitives;

/// <summary>
/// Derives branch-local gym calendar dates from UTC instants using IANA time zones (Part 1 section A8.4).
/// </summary>
public static class GymDay
{
    public static LocalDate FromUtcInstant(Instant instant, string ianaTimeZone)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(ianaTimeZone);
        var zone = DateTimeZoneProviders.Tzdb.GetZoneOrNull(ianaTimeZone)
            ?? throw new ArgumentException($"Unknown IANA time zone '{ianaTimeZone}'.", nameof(ianaTimeZone));

        return instant.InZone(zone).Date;
    }
}
