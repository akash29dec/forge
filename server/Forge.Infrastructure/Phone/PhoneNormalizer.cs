using Forge.Domain.Exceptions;
using PhoneNumbers;

namespace Forge.Infrastructure.Phone;

/// <summary>
/// E.164 phone number normalizer using branch default country code (D-34, FR-MEM-02, AC-115).
/// </summary>
public static class PhoneNormalizer
{
    private static readonly PhoneNumberUtil Util = PhoneNumberUtil.GetInstance();

    public static string? NormalizeNullable(string? rawPhone, string defaultCountryCode)
    {
        if (string.IsNullOrWhiteSpace(rawPhone))
        {
            return null;
        }

        var trimmed = rawPhone.Trim();
        var defaultRegion = ResolveRegionFromDialCode(defaultCountryCode);

        try
        {
            var parsed = trimmed.StartsWith('+')
                ? Util.Parse(trimmed, null)
                : Util.Parse(trimmed, defaultRegion);

            if (!Util.IsValidNumber(parsed))
            {
                throw new DomainException("https://forge.invalid/problems/validation-error", "Phone number is not valid.");
            }

            return Util.Format(parsed, PhoneNumberFormat.E164);
        }
        catch (NumberParseException)
        {
            throw new DomainException("https://forge.invalid/problems/validation-error", "Phone number could not be normalized to E.164.");
        }
    }

    private static string ResolveRegionFromDialCode(string defaultCountryCode)
    {
        var cleaned = defaultCountryCode.Trim().TrimStart('+');
        if (int.TryParse(cleaned, out var code))
        {
            var region = Util.GetRegionCodeForCountryCode(code);
            if (!string.IsNullOrWhiteSpace(region) && region != "ZZ")
            {
                return region;
            }
        }
        return "IN";
    }
}
