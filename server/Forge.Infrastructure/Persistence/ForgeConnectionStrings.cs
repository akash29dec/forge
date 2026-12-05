using Microsoft.Extensions.Configuration;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Resolves runtime (forge_app) and migration (forge_migrator) PostgreSQL connection strings
/// from explicit overrides or standalone POSTGRES_* / FORGE_*_PASSWORD environment variables.
/// </summary>
public static class ForgeConnectionStrings
{
    public static string ResolveAppConnection(IConfiguration? configuration = null)
    {
        var explicitConn = configuration?.GetConnectionString("DefaultConnection")
            ?? Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection");
        if (!string.IsNullOrWhiteSpace(explicitConn))
        {
            return explicitConn;
        }

        return BuildRoleConnection(configuration, "forge_app", "FORGE_APP_PASSWORD");
    }

    public static string ResolveMigrationConnection(IConfiguration? configuration = null)
    {
        var explicitConn = configuration?.GetConnectionString("MigrationConnection")
            ?? Environment.GetEnvironmentVariable("ConnectionStrings__MigrationConnection");
        if (!string.IsNullOrWhiteSpace(explicitConn))
        {
            return explicitConn;
        }

        return BuildRoleConnection(configuration, "forge_migrator", "FORGE_MIGRATOR_PASSWORD");
    }

    private static string BuildRoleConnection(IConfiguration? configuration, string username, string passwordKey)
    {
        var host = GetSetting(configuration, "POSTGRES_HOST") ?? "127.0.0.1";
        var portRaw = GetSetting(configuration, "POSTGRES_PORT");
        var port = int.TryParse(portRaw, out var parsedPort) && parsedPort > 0 ? parsedPort : 5432;
        var database = GetSetting(configuration, "POSTGRES_DB") ?? "forge";
        var password = GetSetting(configuration, passwordKey) ?? "REPLACE_LOCALLY";

        return new NpgsqlConnectionStringBuilder
        {
            Host = host,
            Port = port,
            Database = database,
            Username = username,
            Password = password,
        }.ConnectionString;
    }

    private static string? GetSetting(IConfiguration? configuration, string key)
    {
        var val = configuration?[key] ?? Environment.GetEnvironmentVariable(key);
        return string.IsNullOrWhiteSpace(val) ? null : val.Trim();
    }
}
