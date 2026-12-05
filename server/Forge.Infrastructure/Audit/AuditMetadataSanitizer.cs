using System.Text.Json;

namespace Forge.Infrastructure.Audit;

/// <summary>
/// Guarantees audit_events.metadata stores non-sensitive metadata keys only—never secrets,
/// health/assessment measures, workout content, or unmasked member PII (Part 1 A11, AC-129).
/// </summary>
public static class AuditMetadataSanitizer
{
    private static readonly HashSet<string> ForbiddenKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "password",
        "passwordHash",
        "tempPassword",
        "token",
        "csrfToken",
        "setupToken",
        "phone",
        "email",
        "notes",
        "firstName",
        "lastName",
        "measures",
        "workoutContent",
        "bodyFat",
        "weight"
    };

    public static string SerializeSafe(IReadOnlyDictionary<string, object?>? metadata)
    {
        if (metadata is null || metadata.Count == 0)
        {
            return "{}";
        }

        var safe = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var (key, value) in metadata)
        {
            if (ForbiddenKeys.Contains(key))
            {
                continue;
            }

            safe[key] = value is string s && s.Length > 200 ? s[..200] : value;
        }

        return JsonSerializer.Serialize(safe);
    }
}
