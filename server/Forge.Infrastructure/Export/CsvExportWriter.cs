using System.Globalization;
using System.Text;
using CsvHelper;

namespace Forge.Infrastructure.Export;

/// <summary>
/// Streaming CSV writer with OWASP formula-injection neutralization (Part 2 section 8.3.4, AC-145).
/// </summary>
public static class CsvExportWriter
{
    private static readonly char[] FormulaPrefixes = ['=', '+', '-', '@', '\t', '\r'];

    public static string EscapeCell(string? value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        return FormulaPrefixes.Contains(value[0]) ? $"'{value}" : value;
    }

    public static byte[] WriteRows(IEnumerable<string> headers, IEnumerable<IEnumerable<string?>> rows)
    {
        using var ms = new MemoryStream();
        using var writer = new StreamWriter(ms, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false), leaveOpen: true);
        using var csv = new CsvWriter(writer, CultureInfo.InvariantCulture);

        foreach (var h in headers)
        {
            csv.WriteField(EscapeCell(h));
        }
        csv.NextRecord();

        foreach (var row in rows)
        {
            foreach (var cell in row)
            {
                csv.WriteField(EscapeCell(cell));
            }
            csv.NextRecord();
        }

        writer.Flush();
        return ms.ToArray();
    }
}
