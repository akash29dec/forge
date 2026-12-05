using Forge.Domain.Entities;
using Forge.Domain.Exceptions;
using Forge.Domain.Security;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using NodaTime;
using Npgsql;
using Testcontainers.PostgreSql;
using Xunit;

namespace Forge.Database.Tests;

public sealed class M2AdditionalDbTests : IAsyncLifetime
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

    [Fact]
    public async Task EnrollmentRollback_OnMidTransactionFailure_PersistsZeroRows_AC002()
    {
        var now = Instant.FromUtc(2026, 11, 1, 10, 0);
        await using (var seedDb = CreateDb(_appConnectionString))
        {
            seedDb.Branches.Add(new Branch { Id = "br_rb", Name = "RB Gym", TimeZone = "Asia/Kolkata", Currency = "INR", DefaultCountryCode = "+91", FinancialYearStartMonth = 4, CreatedAt = now });
            seedDb.Plans.Add(new Plan { Id = "pl_rb", BranchId = "br_rb", Name = "Monthly", Active = true, CreatedAt = now });
            seedDb.PlanVersions.Add(new PlanVersion { Id = "pv_rb", PlanId = "pl_rb", VersionNo = 1, DurationDays = 30, PriceMinor = 150000, Currency = "INR", EffectiveFrom = new LocalDate(2026, 11, 1), CreatedAt = now });
            await seedDb.SaveChangesAsync();
        }

        await using (var db = CreateDb(_appConnectionString))
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            db.Members.Add(new Member { Id = "mem_rb", BranchId = "br_rb", MemberCode = "M-000001", FirstName = "Rollback", LastName = "Test", Status = "active", CreatedAt = now });
            db.Memberships.Add(new Membership { Id = "ms_rb", BranchId = "br_rb", MemberId = "mem_rb", PlanVersionId = "pv_rb", StartDate = new LocalDate(2026, 11, 1), EndDate = new LocalDate(2026, 11, 30), Status = "active", PriceMinor = 150000, Currency = "INR", CreatedBy = "u1", CreatedAt = now });
            await db.SaveChangesAsync();

            // Simulate a mid-transaction DB failure before invoice/commit
            await Assert.ThrowsAnyAsync<Exception>(async () =>
            {
                await db.Database.ExecuteSqlRawAsync("INSERT INTO invoices (id) VALUES ('bad_null_columns');");
            });
            await tx.RollbackAsync();
        }

        await using var verifyDb = CreateDb(_appConnectionString);
        Assert.False(await verifyDb.Members.AnyAsync(m => m.Id == "mem_rb"));
        Assert.False(await verifyDb.Memberships.AnyAsync(ms => ms.Id == "ms_rb"));
        Assert.False(await verifyDb.Invoices.AnyAsync(i => i.BranchId == "br_rb"));
    }

    [Fact]
    public async Task ConcurrentLastOwnerDisable_LeavesAtLeastOneActiveOwner_AC030()
    {
        var now = Instant.FromUtc(2026, 11, 1, 10, 0);
        await using (var seedDb = CreateDb(_appConnectionString))
        {
            seedDb.Branches.Add(new Branch { Id = "br_ow", Name = "Owner Gym", TimeZone = "Asia/Kolkata", Currency = "INR", DefaultCountryCode = "+91", FinancialYearStartMonth = 4, CreatedAt = now });
            seedDb.Users.Add(new User { Id = "ow1", Email = "ow1@example.com", DisplayName = "Owner 1", PasswordHash = "h", Role = RoleNames.Owner, Status = "active", SecurityStamp = "s1", CreatedAt = now });
            seedDb.Users.Add(new User { Id = "ow2", Email = "ow2@example.com", DisplayName = "Owner 2", PasswordHash = "h", Role = RoleNames.Owner, Status = "active", SecurityStamp = "s2", CreatedAt = now });
            seedDb.UserBranches.Add(new UserBranch { UserId = "ow1", BranchId = "br_ow" });
            seedDb.UserBranches.Add(new UserBranch { UserId = "ow2", BranchId = "br_ow" });
            await seedDb.SaveChangesAsync();
        }

        var ready = 0;
        var go = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        async Task<bool> TryDisableOwnerAsync(string ownerId)
        {
            await using var db = CreateDb(_appConnectionString);
            await using var tx = await db.Database.BeginTransactionAsync();
            if (Interlocked.Increment(ref ready) == 2) go.TrySetResult();
            await go.Task;

            await RowLockHelper.AcquireAdvisoryLockAsync(db, "owner-guard:br_ow", CancellationToken.None);
            var activeCount = await (
                from u in db.Users
                join ub in db.UserBranches on u.Id equals ub.UserId
                where ub.BranchId == "br_ow" && u.Role == RoleNames.Owner && u.Status == "active"
                select u.Id
            ).CountAsync();

            if (activeCount <= 1)
            {
                await tx.RollbackAsync();
                return false;
            }

            var target = await db.Users.FirstAsync(u => u.Id == ownerId);
            target.Status = "disabled";
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return true;
        }

        var results = await Task.WhenAll(TryDisableOwnerAsync("ow1"), TryDisableOwnerAsync("ow2"));
        Assert.Equal(1, results.Count(r => r));

        await using var checkDb = CreateDb(_appConnectionString);
        var remainingActiveOwners = await checkDb.Users.CountAsync(u => (u.Id == "ow1" || u.Id == "ow2") && u.Status == "active");
        Assert.Equal(1, remainingActiveOwners);
    }

    [Fact]
    public async Task PartialUniqueIndex_PreventsTwoOpenFreezesPerMembership_AC073()
    {
        var now = Instant.FromUtc(2026, 11, 1, 10, 0);
        await using (var seedDb = CreateDb(_appConnectionString))
        {
            seedDb.Memberships.Add(new Membership { Id = "ms_f", BranchId = "br_f", MemberId = "m_f", PlanVersionId = "pv1", StartDate = new LocalDate(2026, 11, 1), EndDate = new LocalDate(2026, 12, 31), Status = "active", PriceMinor = 1000, Currency = "INR", CreatedBy = "u1", CreatedAt = now });
            seedDb.Freezes.Add(new Freeze { Id = "fr_1", BranchId = "br_f", MembershipId = "ms_f", StartDate = new LocalDate(2026, 11, 10), PlannedResumeDate = new LocalDate(2026, 11, 15), RemainingDays = 52, Status = "scheduled", Reason = "Trip 1", CreatedBy = "u1", CreatedAt = now });
            await seedDb.SaveChangesAsync();
        }

        await using var db2 = CreateDb(_appConnectionString);
        db2.Freezes.Add(new Freeze { Id = "fr_2", BranchId = "br_f", MembershipId = "ms_f", StartDate = new LocalDate(2026, 11, 20), PlannedResumeDate = new LocalDate(2026, 11, 25), RemainingDays = 0, Status = "scheduled", Reason = "Trip 2", CreatedBy = "u1", CreatedAt = now });
        var ex = await Assert.ThrowsAsync<DbUpdateException>(() => db2.SaveChangesAsync());
        Assert.IsType<PostgresException>(ex.InnerException);
        Assert.Equal("23505", ((PostgresException)ex.InnerException!).SqlState);
    }

    [Fact]
    public async Task ConcurrentRefundAndAllocation_PreventNegativeUnallocated_AC138()
    {
        var now = Instant.FromUtc(2026, 11, 1, 10, 0);
        await using (var seedDb = CreateDb(_appConnectionString))
        {
            seedDb.Payments.Add(new Payment { Id = "pay_race", BranchId = "br_race", MemberId = "m1", AmountMinor = 1000, Currency = "INR", Method = "cash", ReceivedAt = now, RecordedBy = "u1", CreatedAt = now });
            seedDb.Invoices.Add(new Invoice { Id = "inv_race", BranchId = "br_race", MemberId = "m1", Number = "INV-2026-000001", IssueDate = new LocalDate(2026, 11, 1), DueDate = new LocalDate(2026, 11, 8), Status = "open", TotalMinor = 1000, Currency = "INR", CreatedBy = "u1", CreatedAt = now });
            await seedDb.SaveChangesAsync();
        }

        var ready = 0;
        var go = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var tAlloc = Task.Run(async () =>
        {
            await using var db = CreateDb(_appConnectionString);
            await using var tx = await db.Database.BeginTransactionAsync();
            if (Interlocked.Increment(ref ready) == 2) go.TrySetResult();
            await go.Task;

            var p = await RowLockHelper.LockPaymentAsync(db, "br_race", "pay_race", CancellationToken.None);
            var alloc = await db.PaymentAllocations.Where(a => a.PaymentId == p.Id).SumAsync(a => (long?)a.AmountMinor) ?? 0;
            var refunded = await db.Refunds.Where(r => r.PaymentId == p.Id).SumAsync(r => (long?)r.AmountMinor) ?? 0;
            var avail = p.AmountMinor - alloc - refunded;
            if (avail < 800) { await tx.RollbackAsync(); return false; }

            db.PaymentAllocations.Add(new PaymentAllocation { Id = "pa_race", BranchId = "br_race", PaymentId = p.Id, InvoiceId = "inv_race", AmountMinor = 800, CreatedAt = now, CreatedBy = "u1" });
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return true;
        });

        var tRefund = Task.Run(async () =>
        {
            await using var db = CreateDb(_appConnectionString);
            await using var tx = await db.Database.BeginTransactionAsync();
            if (Interlocked.Increment(ref ready) == 2) go.TrySetResult();
            await go.Task;

            var p = await RowLockHelper.LockPaymentAsync(db, "br_race", "pay_race", CancellationToken.None);
            var alloc = await db.PaymentAllocations.Where(a => a.PaymentId == p.Id).SumAsync(a => (long?)a.AmountMinor) ?? 0;
            var refunded = await db.Refunds.Where(r => r.PaymentId == p.Id).SumAsync(r => (long?)r.AmountMinor) ?? 0;
            var avail = p.AmountMinor - alloc - refunded;
            if (avail < 800) { await tx.RollbackAsync(); return false; }

            db.Refunds.Add(new Refund { Id = "ref_race", BranchId = "br_race", PaymentId = p.Id, AmountMinor = 800, Reason = "Race", ApprovedBy = "u1", CreatedBy = "u1", CreatedAt = now });
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return true;
        });

        var res = await Task.WhenAll(tAlloc, tRefund);
        Assert.Equal(1, res.Count(x => x));
    }
}
