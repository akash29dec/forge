using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Forge.Infrastructure.Services;

public sealed record BackupHeader(string KeyId, DateTimeOffset CreatedAtUtc, string Sha256Hex);

public sealed class BackupRecoveryException(string reasonCode, string message) : Exception(message)
{
    public string ReasonCode { get; } = reasonCode;
}

/// <summary>
/// Versioned AES-256-GCM envelope for PostgreSQL backup encryption & tamper/wrong-key verification (AC-143).
/// Format: "FRGBKP01" (8B) | headerLen (4B BE) | headerUtf8 | nonce (12B) | tag (16B) | ciphertext.
/// </summary>
public static class BackupCryptoService
{
    private static readonly byte[] Magic = "FRGBKP01"u8.ToArray();

    public static byte[] EncryptBackup(ReadOnlySpan<byte> plaintext, string keyId, byte[] key32, DateTimeOffset createdAtUtc)
    {
        if (string.IsNullOrWhiteSpace(keyId)) throw new ArgumentException("Key ID required.", nameof(keyId));
        if (key32.Length != 32) throw new ArgumentException("AES-256 key must be 32 bytes.", nameof(key32));

        var shaHex = Convert.ToHexStringLower(SHA256.HashData(plaintext));
        var headerJson = JsonSerializer.SerializeToUtf8Bytes(new BackupHeader(keyId, createdAtUtc, shaHex));
        var nonce = RandomNumberGenerator.GetBytes(12);
        var tag = new byte[16];
        var ciphertext = new byte[plaintext.Length];

        using var aes = new AesGcm(key32, tag.Length);
        aes.Encrypt(nonce, plaintext, ciphertext, tag, headerJson);

        var output = new byte[Magic.Length + 4 + headerJson.Length + nonce.Length + tag.Length + ciphertext.Length];
        var offset = 0;
        Magic.CopyTo(output.AsSpan(offset));
        offset += Magic.Length;
        BinaryPrimitives.WriteInt32BigEndian(output.AsSpan(offset, 4), headerJson.Length);
        offset += 4;
        headerJson.CopyTo(output.AsSpan(offset));
        offset += headerJson.Length;
        nonce.CopyTo(output.AsSpan(offset));
        offset += nonce.Length;
        tag.CopyTo(output.AsSpan(offset));
        offset += tag.Length;
        ciphertext.CopyTo(output.AsSpan(offset));
        return output;
    }

    public static (byte[] Plaintext, BackupHeader Header) DecryptBackup(
        ReadOnlySpan<byte> envelope,
        IReadOnlyDictionary<string, byte[]> versionedKeyring)
    {
        if (envelope.Length < Magic.Length + 4 + 12 + 16 || !envelope[..Magic.Length].SequenceEqual(Magic))
        {
            throw new BackupRecoveryException("invalid_format", "Backup file header invalid or unsupported.");
        }

        var offset = Magic.Length;
        var headerLen = BinaryPrimitives.ReadInt32BigEndian(envelope.Slice(offset, 4));
        offset += 4;
        if (headerLen <= 0 || offset + headerLen + 28 > envelope.Length)
        {
            throw new BackupRecoveryException("invalid_format", "Corrupted backup header length.");
        }

        var headerBytes = envelope.Slice(offset, headerLen);
        offset += headerLen;
        var header = JsonSerializer.Deserialize<BackupHeader>(headerBytes)
            ?? throw new BackupRecoveryException("invalid_format", "Unparseable backup metadata header.");

        if (!versionedKeyring.TryGetValue(header.KeyId, out var key32) || key32.Length != 32)
        {
            throw new BackupRecoveryException("missing_key", $"Required backup decryption key '{header.KeyId}' is missing.");
        }

        var nonce = envelope.Slice(offset, 12);
        offset += 12;
        var tag = envelope.Slice(offset, 16);
        offset += 16;
        var ciphertext = envelope[offset..];
        var plaintext = new byte[ciphertext.Length];

        try
        {
            using var aes = new AesGcm(key32, tag.Length);
            aes.Decrypt(nonce, ciphertext, tag, plaintext, headerBytes);
        }
        catch (CryptographicException)
        {
            throw new BackupRecoveryException("wrong_key_or_corrupt", "Backup failed authenticated decryption (wrong key or tampered payload); marked unusable.");
        }

        var actualSha = Convert.ToHexStringLower(SHA256.HashData(plaintext));
        if (!string.Equals(actualSha, header.Sha256Hex, StringComparison.OrdinalIgnoreCase))
        {
            throw new BackupRecoveryException("checksum_mismatch", "Decrypted payload checksum mismatch; backup marked unusable.");
        }

        return (plaintext, header);
    }
}
