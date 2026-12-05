using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using Forge.Domain.Entities;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Services;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Npgsql;
using Testcontainers.PostgreSql;
using Xunit;

namespace Forge.Database.Tests;

public sealed class M4ProductionResilienceTests : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:18.1-alpine")
        .WithDatabase("forge_primary")
        .WithUsername("postgres")
        .WithPassword("test_postgres_password")
        .Build();

    private string _adminBaseCs = string.Empty;
    private string _migratorCs = string.Empty;
    private string _appCs = string.Empty;

    public async Task InitializeAsync()
    {
        await _postgres.StartAsync();
        _adminBaseCs = _postgres.GetConnectionString();

        await using var conn = new NpgsqlConnection(_adminBaseCs);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE ROLE forge_migrator WITH LOGIN PASSWORD 'test_migrator_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
            CREATE ROLE forge_app WITH LOGIN PASSWORD 'test_app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
            ALTER SCHEMA public OWNER TO forge_migrator;
            GRANT ALL ON SCHEMA public TO forge_migrator;
            GRANT CONNECT ON DATABASE forge_primary TO forge_app;
            GRANT USAGE ON SCHEMA public TO forge_app;
            CREATE EXTENSION IF NOT EXISTS btree_gist;
            CREATE EXTENSION IF NOT EXISTS pg_trgm;
            ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO forge_app;
            ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
                GRANT USAGE, SELECT ON SEQUENCES TO forge_app;
            """;
        await cmd.ExecuteNonQueryAsync();

        var csb = new NpgsqlConnectionStringBuilder(_adminBaseCs);
        _migratorCs = new NpgsqlConnectionStringBuilder
        {
            Host = csb.Host,
            Port = csb.Port,
            Database = "forge_primary",
            Username = "forge_migrator",
            Password = "test_migrator_password"
        }.ConnectionString;

        _appCs = new NpgsqlConnectionStringBuilder
        {
            Host = csb.Host,
            Port = csb.Port,
            Database = "forge_primary",
            Username = "forge_app",
            Password = "test_app_password"
        }.ConnectionString;

        await using var migDb = CreateDb(_migratorCs);
        await migDb.Database.MigrateAsync();
    }

    public async Task DisposeAsync() => await _postgres.DisposeAsync();

    private static ForgeDbContext CreateDb(string cs) =>
        new(new DbContextOptionsBuilder<ForgeDbContext>().UseNpgsql(cs, n => n.UseNodaTime()).Options);

    [Fact]
    public async Task AC143_EncryptedBackup_DetectsWrongMissingKeys_AndRestoresToIsolatedDbWithTombstoneReplay()
    {
        var now = Instant.FromUtc(2026, 12, 1, 9, 0);
        const string branchId = "br_bkp";
        const string memberId = "mem_priv_bkp";

        await using (var db = CreateDb(_appCs))
        {
            db.Branches.Add(new Branch { Id = branchId, Name = "Backup Branch", TimeZone = "Asia/Kolkata", Currency = "INR", DefaultCountryCode = "IN", CreatedAt = now });
            db.Members.Add(new Member { Id = memberId, BranchId = branchId, MemberCode = "F-501", FirstName = "Kavita", LastName = "Menon", Phone = "+919800001111", Email = "kavita@example.com", Status = "active", Version = 1, CreatedAt = now });
            db.Invoices.Add(new Invoice { Id = "inv_bkp", BranchId = branchId, MemberId = memberId, Number = "INV-BKP-1", IssueDate = new LocalDate(2026, 12, 1), DueDate = new LocalDate(2026, 12, 1), Status = "paid", TotalMinor = 250000, Currency = "INR", CreatedBy = "u1", CreatedAt = now });
            db.Payments.Add(new Payment { Id = "pay_bkp", BranchId = branchId, MemberId = memberId, AmountMinor = 250000, Currency = "INR", Method = "cash", ExternalReference = "R-1", ReceivedAt = now, RecordedBy = "u1", CreatedAt = now });
            db.PaymentAllocations.Add(new PaymentAllocation { Id = "pa_bkp", BranchId = branchId, PaymentId = "pay_bkp", InvoiceId = "inv_bkp", AmountMinor = 250000, CreatedBy = "u1", CreatedAt = now });
            await db.SaveChangesAsync();
        }

        // 1. Produce real PostgreSQL dump inside container and encrypt with versioned key v1
        var rtoWatch = Stopwatch.StartNew();
        var dumpExec = await _postgres.ExecAsync(["pg_dump", "-U", "postgres", "--no-owner", "--no-privileges", "forge_primary"]);
        Assert.Equal(0, dumpExec.ExitCode);
        var plainDumpBytes = Encoding.UTF8.GetBytes(dumpExec.Stdout);

        var keyV1 = RandomNumberGenerator.GetBytes(32);
        var wrongKeyV2 = RandomNumberGenerator.GetBytes(32);
        var encryptedBackup = BackupCryptoService.EncryptBackup(plainDumpBytes, "bkp-key-v1", keyV1, DateTimeOffset.UtcNow);

        // Missing key & wrong key & tampered ciphertext MUST fail closed (AC-143)
        var missingErr = Assert.Throws<BackupRecoveryException>(() =>
            BackupCryptoService.DecryptBackup(encryptedBackup, new Dictionary<string, byte[]> { ["other-key"] = keyV1 }));
        Assert.Equal("missing_key", missingErr.ReasonCode);

        var wrongErr = Assert.Throws<BackupRecoveryException>(() =>
            BackupCryptoService.DecryptBackup(encryptedBackup, new Dictionary<string, byte[]> { ["bkp-key-v1"] = wrongKeyV2 }));
        Assert.Equal("wrong_key_or_corrupt", wrongErr.ReasonCode);

        var tampered = encryptedBackup.ToArray();
        tampered[^1] ^= 0xFF;
        var corruptErr = Assert.Throws<BackupRecoveryException>(() =>
            BackupCryptoService.DecryptBackup(tampered, new Dictionary<string, byte[]> { ["bkp-key-v1"] = keyV1 }));
        Assert.Equal("wrong_key_or_corrupt", corruptErr.ReasonCode);

        // 2. Simulate post-backup live anonymization generating an append-only privacy tombstone
        var postBackupTombstone = new PrivacyActionTombstone
        {
            Id = "tmb_post_bkp_1",
            BranchId = branchId,
            TargetType = "member",
            TargetId = memberId,
            ActionType = "anonymize_member",
            EffectiveAt = now + Duration.FromHours(1),
            ReasonCode = "member_request",
            CreatedBy = "owner_1",
            CreatedAt = now + Duration.FromHours(1),
        };

        // 3. Provision isolated second restore database inside container
        await using (var adminConn = new NpgsqlConnection(_adminBaseCs))
        {
            await adminConn.OpenAsync();
            await using var createDbCmd = adminConn.CreateCommand();
            createDbCmd.CommandText = "CREATE DATABASE forge_isolated_restore OWNER forge_migrator;";
            await createDbCmd.ExecuteNonQueryAsync();
            await using var grantCmd = adminConn.CreateCommand();
            grantCmd.CommandText = "GRANT CONNECT ON DATABASE forge_isolated_restore TO forge_app;";
            await grantCmd.ExecuteNonQueryAsync();
        }

        var restoreAdminCs = new NpgsqlConnectionStringBuilder(_adminBaseCs) { Database = "forge_isolated_restore" }.ConnectionString;
        await using (var rConn = new NpgsqlConnection(restoreAdminCs))
        {
            await rConn.OpenAsync();
            await using var ext = rConn.CreateCommand();
            ext.CommandText = "CREATE EXTENSION IF NOT EXISTS btree_gist; CREATE EXTENSION IF NOT EXISTS pg_trgm; ALTER SCHEMA public OWNER TO forge_migrator; GRANT ALL ON SCHEMA public TO forge_migrator; GRANT USAGE ON SCHEMA public TO forge_app;";
            await ext.ExecuteNonQueryAsync();
        }

        // Decrypt with versioned keyring and restore SQL into isolated database
        var (decryptedBytes, header) = BackupCryptoService.DecryptBackup(encryptedBackup, new Dictionary<string, byte[]> { ["bkp-key-v1"] = keyV1 });
        Assert.Equal("bkp-key-v1", header.KeyId);

        var dumpFile = "/tmp/forge_restore_test.sql";
        await _postgres.CopyAsync(decryptedBytes, dumpFile);
        var restoreExec = await _postgres.ExecAsync(["psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "forge_isolated_restore", "-f", dumpFile]);
        Assert.Equal(0, restoreExec.ExitCode);

        await using (var grantRestoredConn = new NpgsqlConnection(restoreAdminCs))
        {
            await grantRestoredConn.OpenAsync();
            await using var grCmd = grantRestoredConn.CreateCommand();
            grCmd.CommandText = "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO forge_app;";
            await grCmd.ExecuteNonQueryAsync();
        }

        var restoredAppCs = new NpgsqlConnectionStringBuilder(_appCs) { Database = "forge_isolated_restore" }.ConnectionString;
        await using (var restoreDb = CreateDb(restoredAppCs))
        {
            // Snapshot initially still has Kavita Menon PII
            var beforeReplay = await restoreDb.Members.AsNoTracking().FirstAsync(m => m.Id == memberId);
            Assert.Equal("Kavita", beforeReplay.FirstName);

            // Apply separately retained tombstone BEFORE enabling traffic (AC-142, AC-143)
            restoreDb.PrivacyActionTombstones.Add(postBackupTombstone);
            await restoreDb.SaveChangesAsync();

            var reapplied = await RetentionService.ReplayTombstonesAsync(restoreDb, branchId, CancellationToken.None);
            Assert.Equal(1, reapplied);

            var afterReplay = await restoreDb.Members.AsNoTracking().FirstAsync(m => m.Id == memberId);
            Assert.Equal("Anonymized", afterReplay.FirstName);
            Assert.Null(afterReplay.Phone);
            Assert.Null(afterReplay.Email);

            // Financial ledger totals intact
            Assert.Equal(250000, await restoreDb.Payments.SumAsync(p => p.AmountMinor));
            Assert.Equal(250000, await restoreDb.PaymentAllocations.SumAsync(a => a.AmountMinor));
        }

        rtoWatch.Stop();
        Assert.True(rtoWatch.Elapsed < TimeSpan.FromMinutes(2), $"Isolated restore RTO exceeded expectation: {rtoWatch.Elapsed}");
    }

    [Fact]
    public async Task AC144_CredentialAndKeyRotation_AndMidTransactionDbInterruption_LeaveZeroPartialWrites()
    {
        // 1. DataProtection key ring persistence + rotation check
        var sp1 = new ServiceCollection()
            .AddDbContext<ForgeDbContext>(o => o.UseNpgsql(_appCs, n => n.UseNodaTime()))
            .AddDataProtection().SetApplicationName("Forge").PersistKeysToDbContext<ForgeDbContext>()
            .Services.BuildServiceProvider();

        var protector1 = sp1.GetRequiredService<IDataProtectionProvider>().CreateProtector("Forge.M4");
        var protectedPayload = protector1.Protect("cookie-secret-claim-1");

        // Rotate DataProtection key (create a newer active key while retaining prior key in DB)
        var km = sp1.GetRequiredService<IKeyManager>();
        km.CreateNewKey(DateTimeOffset.UtcNow, DateTimeOffset.UtcNow.AddDays(90));

        var sp2 = new ServiceCollection()
            .AddDbContext<ForgeDbContext>(o => o.UseNpgsql(_appCs, n => n.UseNodaTime()))
            .AddDataProtection().SetApplicationName("Forge").PersistKeysToDbContext<ForgeDbContext>()
            .Services.BuildServiceProvider();
        var protector2 = sp2.GetRequiredService<IDataProtectionProvider>().CreateProtector("Forge.M4");
        Assert.Equal("cookie-secret-claim-1", protector2.Unprotect(protectedPayload));
        var payloadFromNewKey = protector2.Protect("cookie-secret-claim-2");
        Assert.Equal("cookie-secret-claim-2", protector2.Unprotect(payloadFromNewKey));

        // 2. DB credential rotation (Procedure 4)
        await using (var adminConn = new NpgsqlConnection(_adminBaseCs))
        {
            await adminConn.OpenAsync();
            await using var alter = adminConn.CreateCommand();
            alter.CommandText = "ALTER ROLE forge_app WITH PASSWORD 'rotated_app_password_2026';";
            await alter.ExecuteNonQueryAsync();
        }

        NpgsqlConnection.ClearAllPools();
        await Assert.ThrowsAnyAsync<PostgresException>(async () =>
        {
            await using var oldConn = new NpgsqlConnection(_appCs);
            await oldConn.OpenAsync();
        });

        var rotatedAppCs = new NpgsqlConnectionStringBuilder(_appCs) { Password = "rotated_app_password_2026" }.ConnectionString;
        await using (var newDb = CreateDb(rotatedAppCs))
        {
            Assert.True(await newDb.Database.CanConnectAsync());
        }

        // 3. Mid-transaction DB interruption via pg_terminate_backend leaves zero partial writes & recovers cleanly
        var now = Instant.FromUtc(2026, 12, 1, 10, 0);
        await using (var seedDb = CreateDb(rotatedAppCs))
        {
            seedDb.Branches.Add(new Branch { Id = "br_rot", Name = "Rotation Branch", TimeZone = "Asia/Kolkata", Currency = "INR", DefaultCountryCode = "IN", CreatedAt = now });
            await seedDb.SaveChangesAsync();
        }

        await using (var victimConn = new NpgsqlConnection(rotatedAppCs))
        {
            await victimConn.OpenAsync();
            var victimPid = victimConn.ProcessID;

            await using var tx = await victimConn.BeginTransactionAsync();
            await using (var insCmd = victimConn.CreateCommand())
            {
                insCmd.Transaction = tx;
                insCmd.CommandText = "INSERT INTO members (id, branch_id, member_code, first_name, last_name, status, allow_duplicate_phone, version, created_at) VALUES ('mem_partial_should_rollback', 'br_rot', 'F-999', 'Ghost', 'Row', 'active', false, 1, NOW());";
                await insCmd.ExecuteNonQueryAsync();
            }

            // Terminate backend before commit!
            await using (var killerConn = new NpgsqlConnection(_adminBaseCs))
            {
                await killerConn.OpenAsync();
                await using var killCmd = killerConn.CreateCommand();
                killCmd.CommandText = $"SELECT pg_terminate_backend({victimPid});";
                await killCmd.ExecuteScalarAsync();
            }

            await Assert.ThrowsAnyAsync<Exception>(async () => await tx.CommitAsync());
        }

        // Verify ZERO partial writes and subsequent DB transaction succeeds normally
        await using (var verifyDb = CreateDb(rotatedAppCs))
        {
            Assert.False(await verifyDb.Members.AnyAsync(m => m.Id == "mem_partial_should_rollback"));
            verifyDb.Members.Add(new Member
            {
                Id = "mem_post_recovery",
                BranchId = "br_rot",
                MemberCode = "F-1000",
                FirstName = "Recovered",
                LastName = "Member",
                Status = "active",
                Version = 1,
                CreatedAt = now,
            });
            await verifyDb.SaveChangesAsync();
            Assert.True(await verifyDb.Members.AnyAsync(m => m.Id == "mem_post_recovery"));
        }
    }
}
