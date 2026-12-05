using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using CsvHelper;
using CsvHelper.Configuration;
using Forge.Domain.Exceptions;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Phone;
using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Services;

public sealed record CsvImportRow(
    int RowNumber,
    string FirstName,
    string LastName,
    string? NormalizedPhone,
    string? Email,
    string? Notes,
    string? LegacyReference);

public sealed record CsvImportError(int RowNumber, string Reason);

public sealed record CsvPreviewResult(
    string FileHash,
    int TotalRows,
    List<CsvImportRow> ValidRows,
    List<CsvImportError> Errors);

/// <summary>
/// Parses and validates member CSV uploads (max 5 MiB, never writes business tables during preview) (AC-051, AC-052, AC-105, AC-106, AC-145).
/// </summary>
public static partial class CsvImportService
{
    public const int MaxFileBytes = 5 * 1024 * 1024; // 5 MiB (Sec 8.3.1)

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.Compiled)]
    private static partial Regex SimpleEmailRegex();

    public static async Task<CsvPreviewResult> ParseAndValidateAsync(
        ForgeDbContext db,
        string branchId,
        string defaultCountryCode,
        byte[] csvBytes,
        CancellationToken ct)
    {
        if (csvBytes.Length == 0 || csvBytes.Length > MaxFileBytes)
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "CSV file must be between 1 byte and 5 MiB.", 422);
        }

        var fileHash = Convert.ToHexStringLower(SHA256.HashData(csvBytes));
        var existingPhones = await db.Members
            .Where(m => m.BranchId == branchId && m.Phone != null)
            .Select(m => m.Phone!)
            .ToListAsync(ct);
        var branchPhoneSet = existingPhones.ToHashSet(StringComparer.Ordinal);

        var existingLegacy = await db.Members
            .Where(m => m.BranchId == branchId && m.LegacyReference != null)
            .Select(m => m.LegacyReference!)
            .ToListAsync(ct);
        var branchLegacySet = existingLegacy.ToHashSet(StringComparer.OrdinalIgnoreCase);

        var seenFilePhones = new HashSet<string>(StringComparer.Ordinal);
        var seenFileLegacy = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var validRows = new List<CsvImportRow>();
        var errors = new List<CsvImportError>();
        var totalRows = 0;

        try
        {
            using var ms = new MemoryStream(csvBytes);
            using var reader = new StreamReader(ms, Encoding.UTF8);
            var cfg = new CsvConfiguration(CultureInfo.InvariantCulture)
            {
                TrimOptions = TrimOptions.Trim,
                MissingFieldFound = null,
                BadDataFound = null,
            };
            using var csv = new CsvReader(reader, cfg);

            if (!await csv.ReadAsync() || !csv.ReadHeader())
            {
                throw new DomainException("https://forge.invalid/problems/validation-error", "CSV header row is missing.", 422);
            }

            var headers = csv.HeaderRecord?.Select(h => h.Trim().ToLowerInvariant()).ToHashSet() ?? [];
            if (!headers.Contains("first_name") || !headers.Contains("last_name"))
            {
                throw new DomainException("https://forge.invalid/problems/validation-error", "CSV requires first_name and last_name columns.", 422);
            }

            var rowNum = 1; // 1 = header; data starts at row 2
            while (await csv.ReadAsync())
            {
                rowNum++;
                totalRows++;

                var firstName = (csv.GetField("first_name") ?? string.Empty).Trim();
                var lastName = (csv.GetField("last_name") ?? string.Empty).Trim();
                var rawPhone = csv.TryGetField<string>("phone", out var pVal) ? pVal?.Trim() : null;
                var rawEmail = csv.TryGetField<string>("email", out var eVal) ? eVal?.Trim() : null;
                var notes = csv.TryGetField<string>("notes", out var nVal) ? nVal?.Trim() : null;
                var legacyRef = csv.TryGetField<string>("legacy_reference", out var lVal) ? lVal?.Trim() : null;

                var rowReasons = new List<string>();

                if (string.IsNullOrWhiteSpace(firstName) || string.IsNullOrWhiteSpace(lastName))
                {
                    rowReasons.Add("Missing required first_name or last_name.");
                }

                string? normalizedPhone = null;
                if (!string.IsNullOrWhiteSpace(rawPhone))
                {
                    try
                    {
                        normalizedPhone = PhoneNormalizer.NormalizeNullable(rawPhone, defaultCountryCode);
                        if (normalizedPhone is not null)
                        {
                            if (branchPhoneSet.Contains(normalizedPhone) || !seenFilePhones.Add(normalizedPhone))
                            {
                                rowReasons.Add($"Duplicate phone '{normalizedPhone}'.");
                            }
                        }
                    }
                    catch (DomainException)
                    {
                        rowReasons.Add($"Invalid phone '{rawPhone}'.");
                    }
                }

                if (!string.IsNullOrWhiteSpace(rawEmail) && !SimpleEmailRegex().IsMatch(rawEmail))
                {
                    rowReasons.Add($"Invalid email '{rawEmail}'.");
                }

                if (!string.IsNullOrWhiteSpace(legacyRef))
                {
                    if (branchLegacySet.Contains(legacyRef) || !seenFileLegacy.Add(legacyRef))
                    {
                        rowReasons.Add($"Duplicate legacy_reference '{legacyRef}'.");
                    }
                }

                if (rowReasons.Count > 0)
                {
                    errors.Add(new CsvImportError(rowNum, string.Join(" ", rowReasons)));
                }
                else
                {
                    validRows.Add(new CsvImportRow(
                        rowNum,
                        firstName,
                        lastName,
                        normalizedPhone,
                        string.IsNullOrWhiteSpace(rawEmail) ? null : rawEmail,
                        string.IsNullOrWhiteSpace(notes) ? null : notes,
                        string.IsNullOrWhiteSpace(legacyRef) ? null : legacyRef));
                }
            }
        }
        catch (DomainException)
        {
            throw;
        }
        catch (Exception)
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "Malformed CSV content.", 422);
        }

        return new CsvPreviewResult(fileHash, totalRows, validRows, errors);
    }

    public static string SerializeRows(List<CsvImportRow> rows) => JsonSerializer.Serialize(rows);
    public static string SerializeErrors(List<CsvImportError> errors) => JsonSerializer.Serialize(errors);
}
