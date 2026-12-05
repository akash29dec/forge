using System.Security.Cryptography;
using System.Text;
using NodaTime;

namespace Forge.Infrastructure.Security;

public static class TotpService
{
    private const string Base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    public static string GenerateSecretBase32(int byteLength = 20)
    {
        var bytes = RandomNumberGenerator.GetBytes(byteLength);
        return EncodeBase32(bytes);
    }

    public static string BuildOtpAuthUri(string issuer, string accountEmail, string secretBase32)
    {
        var escapedIssuer = Uri.EscapeDataString(issuer);
        var escapedAccount = Uri.EscapeDataString(accountEmail);
        return $"otpauth://totp/{escapedIssuer}:{escapedAccount}?secret={secretBase32}&issuer={escapedIssuer}&algorithm=SHA1&digits=6&period=30";
    }

    public static string ComputeCode(string secretBase32, Instant utcNow, int stepOffset = 0)
    {
        var secret = DecodeBase32(secretBase32);
        var counter = (utcNow.ToUnixTimeSeconds() / 30L) + stepOffset;
        Span<byte> counterBytes = stackalloc byte[8];
        for (var i = 7; i >= 0; i--)
        {
            counterBytes[i] = (byte)(counter & 0xFF);
            counter >>= 8;
        }

        using var hmac = new HMACSHA1(secret);
        var hash = hmac.ComputeHash(counterBytes.ToArray());
        var offset = hash[^1] & 0x0F;
        var binaryCode =
            ((hash[offset] & 0x7F) << 24)
            | (hash[offset + 1] << 16)
            | (hash[offset + 2] << 8)
            | hash[offset + 3];
        var otp = binaryCode % 1_000_000;
        return otp.ToString("D6");
    }

    public static bool VerifyCode(string secretBase32, string? code, Instant utcNow)
    {
        if (string.IsNullOrWhiteSpace(code)) return false;
        var clean = code.Trim().Replace(" ", "", StringComparison.Ordinal);
        if (clean.Length != 6 || !clean.All(char.IsAsciiDigit)) return false;

        for (var offset = -1; offset <= 1; offset++)
        {
            var expected = ComputeCode(secretBase32, utcNow, offset);
            if (CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(clean), Encoding.ASCII.GetBytes(expected)))
            {
                return true;
            }
        }
        return false;
    }

    public static IReadOnlyList<string> GenerateRecoveryCodes(int count = 8)
    {
        var list = new List<string>(count);
        for (var i = 0; i < count; i++)
        {
            var bytes = RandomNumberGenerator.GetBytes(5);
            var hex = Convert.ToHexString(bytes);
            list.Add($"{hex[..5]}-{hex[5..]}");
        }
        return list;
    }

    public static string EncodeBase32(ReadOnlySpan<byte> data)
    {
        if (data.Length == 0) return string.Empty;
        var sb = new StringBuilder((data.Length * 8 + 4) / 5);
        int buffer = data[0];
        var next = 1;
        var bitsLeft = 8;
        while (bitsLeft > 0 || next < data.Length)
        {
            if (bitsLeft < 5)
            {
                if (next < data.Length)
                {
                    buffer <<= 8;
                    buffer |= data[next++] & 0xFF;
                    bitsLeft += 8;
                }
                else
                {
                    var pad = 5 - bitsLeft;
                    buffer <<= pad;
                    bitsLeft += pad;
                }
            }
            var index = (buffer >> (bitsLeft - 5)) & 0x1F;
            bitsLeft -= 5;
            sb.Append(Base32Alphabet[index]);
        }
        return sb.ToString();
    }

    public static byte[] DecodeBase32(string base32)
    {
        var clean = base32.Trim().TrimEnd('=').ToUpperInvariant();
        if (clean.Length == 0) return [];
        var output = new List<byte>(clean.Length * 5 / 8);
        var buffer = 0;
        var bitsLeft = 0;
        foreach (var ch in clean)
        {
            var val = Base32Alphabet.IndexOf(ch);
            if (val < 0) throw new FormatException("Invalid Base32 character in TOTP secret.");
            buffer <<= 5;
            buffer |= val & 0x1F;
            bitsLeft += 5;
            if (bitsLeft >= 8)
            {
                output.Add((byte)((buffer >> (bitsLeft - 8)) & 0xFF));
                bitsLeft -= 8;
            }
        }
        return [.. output];
    }
}
