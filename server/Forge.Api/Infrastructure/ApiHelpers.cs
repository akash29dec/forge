using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Forge.Application.Problems;
using Forge.Domain.Exceptions;
using Microsoft.AspNetCore.Antiforgery;

namespace Forge.Api.Infrastructure;

public static class ApiHelpers
{
    public static async Task ValidateCsrfAsync(HttpContext context, IAntiforgery antiforgery)
    {
        try
        {
            await antiforgery.ValidateRequestAsync(context);
        }
        catch (AntiforgeryValidationException)
        {
            throw new DomainException(ProblemTypes.CsrfValidationFailed, "Missing or invalid X-CSRF-TOKEN.", StatusCodes.Status403Forbidden);
        }
    }

    public static void ValidateAllowedQueryParams(HttpRequest request, params string[] allowedKeys)
    {
        var allowed = new HashSet<string>(allowedKeys, StringComparer.OrdinalIgnoreCase);
        foreach (var key in request.Query.Keys)
        {
            if (!allowed.Contains(key))
            {
                throw new DomainException(
                    ProblemTypes.ValidationError,
                    $"Unknown query parameter '{key}'.",
                    StatusCodes.Status400BadRequest);
            }
        }
    }

    public static int ParseLimit(HttpRequest request, int defaultLimit = 25)
    {
        if (!request.Query.TryGetValue("limit", out var raw) || string.IsNullOrWhiteSpace(raw))
        {
            return defaultLimit;
        }
        if (!int.TryParse(raw, out var limit) || limit < 1 || limit > 100)
        {
            throw new DomainException(ProblemTypes.ValidationError, "limit must be between 1 and 100.", 400);
        }
        return limit;
    }

    public static void RequireIfMatch(HttpRequest request, int currentVersion)
    {
        if (!request.Headers.TryGetValue("If-Match", out var raw) || string.IsNullOrWhiteSpace(raw))
        {
            throw new DomainException(
                ProblemTypes.PreconditionRequired,
                "If-Match header is required.",
                StatusCodes.Status428PreconditionRequired);
        }

        var normalized = raw.ToString().Trim().Trim('"');
        if (normalized.StartsWith("W/", StringComparison.OrdinalIgnoreCase))
        {
            normalized = normalized[2..].Trim().Trim('"');
        }

        if (!int.TryParse(normalized, out var expectedVersion) || expectedVersion != currentVersion)
        {
            throw new DomainException(
                ProblemTypes.PreconditionFailed,
                "Resource version does not match If-Match header.",
                StatusCodes.Status412PreconditionFailed);
        }
    }

    public static void SetETag(HttpResponse response, int version)
    {
        response.Headers.ETag = $"\"{version}\"";
    }

    private sealed record CursorEnvelope(string BranchId, string QuerySig, string LastSortKey, string LastId, string HighWaterIso, string Sig);

    public static string EncodeCursor(string branchId, string querySignature, string lastSortKey, string lastId, string highWaterIso)
    {
        var sig = ComputeCursorSig(branchId, querySignature, lastSortKey, lastId, highWaterIso);
        var env = new CursorEnvelope(branchId, querySignature, lastSortKey, lastId, highWaterIso, sig);
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(env));
        return Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');
    }

    public static (string LastSortKey, string LastId, string HighWaterIso) DecodeCursor(
        string cursor,
        string expectedBranchId,
        string expectedQuerySignature)
    {
        try
        {
            var padded = cursor.Replace('-', '+').Replace('_', '/');
            padded = (padded.Length % 4) switch
            {
                2 => padded + "==",
                3 => padded + "=",
                _ => padded
            };
            var json = Encoding.UTF8.GetString(Convert.FromBase64String(padded));
            var env = JsonSerializer.Deserialize<CursorEnvelope>(json);
            if (env is null ||
                env.BranchId != expectedBranchId ||
                env.QuerySig != expectedQuerySignature ||
                !CryptographicOperations.FixedTimeEquals(
                    Encoding.UTF8.GetBytes(env.Sig),
                    Encoding.UTF8.GetBytes(ComputeCursorSig(env.BranchId, env.QuerySig, env.LastSortKey, env.LastId, env.HighWaterIso))))
            {
                throw new DomainException(ProblemTypes.ValidationError, "Invalid or filter-mismatched cursor.", 400);
            }
            return (env.LastSortKey, env.LastId, env.HighWaterIso);
        }
        catch (DomainException)
        {
            throw;
        }
        catch
        {
            throw new DomainException(ProblemTypes.ValidationError, "Malformed pagination cursor.", 400);
        }
    }

    private static string ComputeCursorSig(string branchId, string querySig, string lastSortKey, string lastId, string highWaterIso)
    {
        var input = $"{branchId}|{querySig}|{lastSortKey}|{lastId}|{highWaterIso}";
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(input)));
    }

    public static void ApplyNoStoreHeaders(HttpContext httpContext)
    {
        httpContext.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate, private";
        httpContext.Response.Headers.Pragma = "no-cache";
        httpContext.Response.Headers.Expires = "0";
    }

    public static void ValidateMaxLength(string? value, int maxLength, string fieldName)
    {
        if (value is not null && value.Trim().Length > maxLength)
        {
            throw new DomainException(ProblemTypes.ValidationError, $"{fieldName} must be {maxLength} characters or fewer.", 422);
        }
    }

    public static void ValidateJsonObjectOrThrow(string json, string fieldName)
    {
        if (string.IsNullOrWhiteSpace(json) || Encoding.UTF8.GetByteCount(json) > 32_768)
        {
            throw new DomainException(ProblemTypes.ValidationError, $"{fieldName} must be non-empty JSON under 32 KB.", 422);
        }
        if (json.IndexOf('\0') >= 0)
        {
            throw new DomainException(ProblemTypes.ValidationError, $"{fieldName} contains unsupported null bytes.", 422);
        }
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                throw new DomainException(ProblemTypes.ValidationError, $"{fieldName} must be a JSON object.", 422);
            }
            ValidateJsonElementSafe(doc.RootElement, fieldName);
        }
        catch (JsonException)
        {
            throw new DomainException(ProblemTypes.ValidationError, $"{fieldName} must be valid JSON.", 422);
        }
    }

    private static void ValidateJsonElementSafe(JsonElement element, string fieldName)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.String:
                var str = element.GetString();
                if (str is not null && str.IndexOf('\0') >= 0)
                {
                    throw new DomainException(ProblemTypes.ValidationError, $"{fieldName} contains unsupported null characters.", 422);
                }
                break;
            case JsonValueKind.Object:
                foreach (var prop in element.EnumerateObject())
                {
                    if (prop.Name is "__proto__" or "constructor" or "prototype" || prop.Name.IndexOf('\0') >= 0)
                    {
                        throw new DomainException(ProblemTypes.ValidationError, $"{fieldName} contains a forbidden property name.", 422);
                    }
                    ValidateJsonElementSafe(prop.Value, fieldName);
                }
                break;
            case JsonValueKind.Array:
                foreach (var item in element.EnumerateArray())
                {
                    ValidateJsonElementSafe(item, fieldName);
                }
                break;
        }
    }
}
