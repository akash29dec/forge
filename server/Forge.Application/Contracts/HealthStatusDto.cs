namespace Forge.Application.Contracts;

public sealed record HealthStatusDto(
    string Status,
    string Database,
    string TimestampUtc);
