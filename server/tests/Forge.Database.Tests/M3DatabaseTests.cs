using Forge.Domain.Entities;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Npgsql;
using Testcontainers.PostgreSql;
using Xunit;

namespace Forge.Database.Tests;

public sealed class M3DatabaseTests : IAsyncLifetime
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
        var migratorCs = new NpgsqlConnectionStringBuilder
        {
            Host = baseCsb.Host,
            Port = baseCsb.Port,
            Database = baseCsb.Database,
            Username = "forge_migrator",
            Password = "test_migrator_password"
        }.ConnectionString;

        await using var migratorDb = CreateDb(migratorCs);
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

    public async Task DisposeAsync() => await _postgres.DisposeAsync();

    private static ForgeDbContext CreateDb(string cs) =>
        new(new DbContextOptionsBuilder<ForgeDbContext>().UseNpgsql(cs, n => n.UseNodaTime()).Options);

    [Theory]
    [InlineData("lead_activities")]
    [InlineData("expenses")]
    [InlineData("inventory_movements")]
    public async Task M3AppendOnlyTables_DenyUpdateAndDeleteForForgeApp(string tableName)
    {
        await using var conn = new NpgsqlConnection(_appConnectionString);
        await conn.OpenAsync();

        await using var updateCmd = conn.CreateCommand();
        updateCmd.CommandText = $"UPDATE {tableName} SET id = id WHERE false;";
        var updateEx = await Assert.ThrowsAsync<PostgresException>(() => updateCmd.ExecuteNonQueryAsync());
        Assert.Equal("42501", updateEx.SqlState);

        await using var deleteCmd = conn.CreateCommand();
        deleteCmd.CommandText = $"DELETE FROM {tableName} WHERE false;";
        var deleteEx = await Assert.ThrowsAsync<PostgresException>(() => deleteCmd.ExecuteNonQueryAsync());
        Assert.Equal("42501", deleteEx.SqlState);
    }

    [Fact]
    public async Task ConcurrentFinalInventoryUnitIssue_AllowsExactOneWinner_AC037()
    {
        var now = Instant.FromUtc(2026, 12, 1, 10, 0);
        await using (var seedDb = CreateDb(_appConnectionString))
        {
            seedDb.InventoryItems.Add(new InventoryItem
            {
                Id = "itm_last",
                BranchId = "br_inv",
                Name = "Electrolyte Bottle",
                Category = "Beverages",
                Unit = "pcs",
                ReorderThreshold = 2,
                UnitCostMinor = 5000,
                Currency = "INR",
                CreatedAt = now,
            });
            seedDb.InventoryMovements.Add(new InventoryMovement
            {
                Id = "imv_seed",
                BranchId = "br_inv",
                ItemId = "itm_last",
                Delta = 1,
                Reason = "received",
                CreatedBy = "u1",
                CreatedAt = now,
            });
            await seedDb.SaveChangesAsync();
        }

        var ready = 0;
        var go = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        async Task<bool> TryIssueLastUnitAsync(string movId)
        {
            await using var db = CreateDb(_appConnectionString);
            await using var tx = await db.Database.BeginTransactionAsync();
            if (Interlocked.Increment(ref ready) == 2) go.TrySetResult();
            await go.Task;

            var item = await RowLockHelper.LockInventoryItemAsync(db, "br_inv", "itm_last", CancellationToken.None);
            var onHand = await db.InventoryMovements.Where(m => m.ItemId == item.Id).SumAsync(m => (int?)m.Delta) ?? 0;
            if (onHand < 1)
            {
                await tx.RollbackAsync();
                return false;
            }

            db.InventoryMovements.Add(new InventoryMovement
            {
                Id = movId,
                BranchId = "br_inv",
                ItemId = item.Id,
                Delta = -1,
                Reason = "issued",
                CreatedBy = "u1",
                CreatedAt = now,
            });
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return true;
        }

        var results = await Task.WhenAll(TryIssueLastUnitAsync("imv_1"), TryIssueLastUnitAsync("imv_2"));
        Assert.Equal(1, results.Count(x => x));

        await using var checkDb = CreateDb(_appConnectionString);
        var finalQty = await checkDb.InventoryMovements.Where(m => m.ItemId == "itm_last").SumAsync(m => m.Delta);
        Assert.Equal(0, finalQty);
    }

    [Fact]
    public async Task PartialUniqueIndex_PreventsSecondOpenFollowUp_AndConcurrentLeadConvertCreatesSingleMember_AC011_AC069()
    {
        var now = Instant.FromUtc(2026, 12, 1, 10, 0);
        await using (var seedDb = CreateDb(_appConnectionString))
        {
            seedDb.Branches.Add(new Branch { Id = "br_m3", Name = "M3 Gym", TimeZone = "Asia/Kolkata", Currency = "INR", DefaultCountryCode = "+91", FinancialYearStartMonth = 4, CreatedAt = now });
            seedDb.RenewalFollowUps.Add(new RenewalFollowUp
            {
                Id = "fu1",
                BranchId = "br_m3",
                MembershipId = "ms_u1",
                Status = "open",
                Outcome = "contacted",
                Note = "First call",
                CreatedBy = "u1",
                CreatedAt = now,
            });
            seedDb.Leads.Add(new Lead
            {
                Id = "ld_race",
                BranchId = "br_m3",
                FirstName = "Race",
                LastName = "Lead",
                Phone = "+919876543210",
                Source = "web",
                Stage = "contacted",
                OwnerUserId = "u1",
                CreatedAt = now,
            });
            await seedDb.SaveChangesAsync();
        }

        // AC-069 partial unique index rejects second open follow-up
        await using (var dbDup = CreateDb(_appConnectionString))
        {
            dbDup.RenewalFollowUps.Add(new RenewalFollowUp
            {
                Id = "fu2",
                BranchId = "br_m3",
                MembershipId = "ms_u1",
                Status = "open",
                Outcome = "contacted",
                Note = "Duplicate open",
                CreatedBy = "u1",
                CreatedAt = now,
            });
            var ex = await Assert.ThrowsAsync<DbUpdateException>(() => dbDup.SaveChangesAsync());
            Assert.IsType<PostgresException>(ex.InnerException);
            Assert.Equal("23505", ((PostgresException)ex.InnerException!).SqlState);
        }

        // AC-011 concurrent lead conversion creates exact one Member
        var ready = 0;
        var go = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        async Task<string> ConvertOnceAsync()
        {
            await using var db = CreateDb(_appConnectionString);
            await using var tx = await db.Database.BeginTransactionAsync();
            if (Interlocked.Increment(ref ready) == 2) go.TrySetResult();
            await go.Task;

            var lead = await RowLockHelper.LockLeadAsync(db, "br_m3", "ld_race", CancellationToken.None);
            if (!string.IsNullOrEmpty(lead.ConvertedMemberId))
            {
                await tx.CommitAsync();
                return lead.ConvertedMemberId;
            }

            var code = await RowLockHelper.NextMemberCodeAsync(db, "br_m3", CancellationToken.None);
            var mem = new Member
            {
                Id = $"mem_{Guid.NewGuid():N}",
                BranchId = "br_m3",
                MemberCode = code,
                FirstName = lead.FirstName,
                LastName = lead.LastName,
                Phone = lead.Phone,
                Status = "active",
                CreatedAt = now,
            };
            db.Members.Add(mem);
            lead.ConvertedMemberId = mem.Id;
            lead.Stage = "won";
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return mem.Id;
        }

        var convertedIds = await Task.WhenAll(ConvertOnceAsync(), ConvertOnceAsync());
        Assert.Equal(convertedIds[0], convertedIds[1]);

        await using var checkDb = CreateDb(_appConnectionString);
        Assert.Equal(1, await checkDb.Members.CountAsync(m => m.BranchId == "br_m3"));
    }
}
