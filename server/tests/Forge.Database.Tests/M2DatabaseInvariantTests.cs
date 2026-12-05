using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Testcontainers.PostgreSql;
using Xunit;

namespace Forge.Database.Tests;

public sealed class M2DatabaseInvariantTests : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:18.1-alpine")
        .WithDatabase("forge_test")
        .WithUsername("postgres")
        .WithPassword("test_postgres_password")
        .Build();

    private string _appConnectionString = string.Empty;

    public async Task InitializeAsync()
    {
        await _postgres.StartAsync();

        await using var conn = new NpgsqlConnection(_postgres.GetConnectionString());
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE ROLE forge_migrator WITH LOGIN PASSWORD 'test_migrator_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
            CREATE ROLE forge_app WITH LOGIN PASSWORD 'test_app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
            ALTER SCHEMA public OWNER TO forge_migrator;
            GRANT ALL ON SCHEMA public TO forge_migrator;
            GRANT CONNECT ON DATABASE forge_test TO forge_app;
            GRANT USAGE ON SCHEMA public TO forge_app;
            CREATE EXTENSION IF NOT EXISTS btree_gist;
            CREATE EXTENSION IF NOT EXISTS pg_trgm;
            ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO forge_app;
            ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
                GRANT USAGE, SELECT ON SEQUENCES TO forge_app;
            """;
        await cmd.ExecuteNonQueryAsync();

        var baseCsb = new NpgsqlConnectionStringBuilder(_postgres.GetConnectionString());
        var migratorCsb = new NpgsqlConnectionStringBuilder
        {
            Host = baseCsb.Host,
            Port = baseCsb.Port,
            Database = baseCsb.Database,
            Username = "forge_migrator",
            Password = "test_migrator_password"
        };

        var options = new DbContextOptionsBuilder<ForgeDbContext>()
            .UseNpgsql(migratorCsb.ConnectionString, npgsql => npgsql.UseNodaTime())
            .Options;

        await using var migratorDb = new ForgeDbContext(options);
        await migratorDb.Database.MigrateAsync();

        _appConnectionString = new NpgsqlConnectionStringBuilder
        {
            Host = baseCsb.Host,
            Port = baseCsb.Port,
            Database = baseCsb.Database,
            Username = "forge_app",
            Password = "test_app_password"
        }.ConnectionString;
    }

    public async Task DisposeAsync()
    {
        await _postgres.DisposeAsync();
    }

    [Theory]
    [InlineData("payments")]
    [InlineData("payment_allocations")]
    [InlineData("refunds")]
    [InlineData("attendance")]
    [InlineData("membership_events")]
    [InlineData("audit_events")]
    [InlineData("privacy_action_tombstones")]
    public async Task ForgeAppRole_CannotUpdateOrDelete_AppendOnlyTables(string tableName)
    {
        await using var conn = new NpgsqlConnection(_appConnectionString);
        await conn.OpenAsync();

        await using var updateCmd = conn.CreateCommand();
        updateCmd.CommandText = $"UPDATE {tableName} SET id = id;";
        var updateEx = await Assert.ThrowsAsync<PostgresException>(() => updateCmd.ExecuteNonQueryAsync());
        Assert.Equal("42501", updateEx.SqlState);

        await using var deleteCmd = conn.CreateCommand();
        deleteCmd.CommandText = $"DELETE FROM {tableName};";
        var deleteEx = await Assert.ThrowsAsync<PostgresException>(() => deleteCmd.ExecuteNonQueryAsync());
        Assert.Equal("42501", deleteEx.SqlState);
    }

    [Fact]
    public async Task BtreeGist_ExclusionConstraints_PreventOverlappingMembershipsAndClasses()
    {
        await using var conn = new NpgsqlConnection(_appConnectionString);
        await conn.OpenAsync();

        await using var seedCmd = conn.CreateCommand();
        seedCmd.CommandText = """
            INSERT INTO branches (id, name, time_zone, currency, default_country_code, financial_year_start_month, is_default, version, created_at)
            VALUES ('b1', 'Main', 'Asia/Kolkata', 'INR', '+91', 4, true, 1, now());

            INSERT INTO trainers (id, branch_id, name, specialty, status, version, created_at)
            VALUES ('t1', 'b1', 'Trainer 1', 'Strength', 'active', 1, now());

            INSERT INTO memberships (id, branch_id, member_id, plan_version_id, start_date, end_date, status, price_minor, currency, created_by, created_at)
            VALUES ('ms1', 'b1', 'm1', 'pv1', '2026-12-01', '2026-12-31', 'active', 1000, 'INR', 'u1', now());

            INSERT INTO classes (id, branch_id, name, trainer_id, starts_at, ends_at, capacity, status, version, created_by, created_at)
            VALUES ('c1', 'b1', 'Class 1', 't1', '2026-12-01T06:00:00Z', '2026-12-01T07:00:00Z', 10, 'scheduled', 1, 'u1', now());
            """;
        await seedCmd.ExecuteNonQueryAsync();

        // Overlapping membership rejected (23P01 exclusion_violation)
        await using var msOverlap = conn.CreateCommand();
        msOverlap.CommandText = """
            INSERT INTO memberships (id, branch_id, member_id, plan_version_id, start_date, end_date, status, price_minor, currency, created_by, created_at)
            VALUES ('ms2', 'b1', 'm1', 'pv1', '2026-12-15', '2027-01-15', 'scheduled', 1000, 'INR', 'u1', now());
            """;
        var msEx = await Assert.ThrowsAsync<PostgresException>(() => msOverlap.ExecuteNonQueryAsync());
        Assert.Equal("23P01", msEx.SqlState);

        // Overlapping scheduled class for same trainer rejected (23P01)
        await using var clsOverlap = conn.CreateCommand();
        clsOverlap.CommandText = """
            INSERT INTO classes (id, branch_id, name, trainer_id, starts_at, ends_at, capacity, status, version, created_by, created_at)
            VALUES ('c2', 'b1', 'Class 2', 't1', '2026-12-01T06:30:00Z', '2026-12-01T07:30:00Z', 10, 'scheduled', 1, 'u1', now());
            """;
        var clsEx = await Assert.ThrowsAsync<PostgresException>(() => clsOverlap.ExecuteNonQueryAsync());
        Assert.Equal("23P01", clsEx.SqlState);
    }
}
