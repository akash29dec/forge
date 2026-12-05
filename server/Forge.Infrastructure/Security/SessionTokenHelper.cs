using System.Security.Cryptography;
using System.Text;

namespace Forge.Infrastructure.Security;

public static class SessionTokenHelper
{
    public static string GenerateRawToken()
    {
        var bytes = RandomNumberGenerator.GetBytes(32); // 256 bits
        return Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');
    }

    public static string HashToken(string rawToken)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(rawToken));
        return Convert.ToHexStringLower(bytes);
    }

    public static string HashCanonicalPayload(string method, string path, string canonicalJson)
    {
        var input = $"{method.ToUpperInvariant()}|{path}|{canonicalJson}";
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(input)));
    }
}
