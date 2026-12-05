using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Domain.Entities;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using NodaTime;
using Npgsql;
using NpgsqlTypes;
using Testcontainers.PostgreSql;
using Xunit;
using Xunit.Abstractions;

namespace Forge.Api.Tests;

[CollectionDefinition("A10Benchmark", DisableParallelization = true)]
public sealed class A10BenchmarkCollection;

[Collection("A10Benchmark")]
public sealed class M4PerformanceBenchmarkTests(ITestOutputHelper output) : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:18.1-alpine")
        .WithDatabase("forge_bench")
        .WithUsername("postgres")
        .WithPassword("test_postgres_password")
        .Build();

    private string _appConnectionString = string.Empty;
    private string _migratorConnectionString = string.Empty;
    private readonly MutableTestClock _clock = new() { UtcNow = Instant.FromUtc(2026, 12, 1, 6, 0) };
    private WebApplicationFactory<Program> _factory = null!;
    private const string BranchId = "br_bench";
    private const string PlanVersionId = "pv_bench";
    private const string ClassId = "cls_bench";

    public async Task InitializeAsync()
    {
        await _postgres.StartAsync();

        await using var conn = new NpgsqlConnection(_postgres.GetConnectionString());
        await conn.OpenAsync();
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                CREATE ROLE forge_migrator WITH LOGIN PASSWORD 'test_migrator_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
                CREATE ROLE forge_app WITH LOGIN PASSWORD 'test_app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
                ALTER SCHEMA public OWNER TO forge_migrator;
                GRANT ALL ON SCHEMA public TO forge_migrator;
                GRANT CONNECT ON DATABASE forge_bench TO forge_app;
                GRANT USAGE ON SCHEMA public TO forge_app;
                CREATE EXTENSION IF NOT EXISTS btree_gist;
                CREATE EXTENSION IF NOT EXISTS pg_trgm;
                ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
                    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO forge_app;
                ALTER DEFAULT PRIVILEGES FOR ROLE forge_migrator IN SCHEMA public
                    GRANT USAGE, SELECT ON SEQUENCES TO forge_app;
                """;
            await cmd.ExecuteNonQueryAsync();
        }

        var baseCsb = new NpgsqlConnectionStringBuilder(_postgres.GetConnectionString());
        _migratorConnectionString = new NpgsqlConnectionStringBuilder
        {
            Host = baseCsb.Host,
            Port = baseCsb.Port,
            Database = baseCsb.Database,
            Username = "forge_migrator",
            Password = "test_migrator_password"
        }.ConnectionString;

        _appConnectionString = new NpgsqlConnectionStringBuilder
        {
            Host = baseCsb.Host,
            Port = baseCsb.Port,
            Database = baseCsb.Database,
            Username = "forge_app",
            Password = "test_app_password",
            MaxPoolSize = 60,
        }.ConnectionString;

        await using (var migDb = new ForgeDbContext(new DbContextOptionsBuilder<ForgeDbContext>().UseNpgsql(_migratorConnectionString, n => n.UseNodaTime()).Options))
        {
            await migDb.Database.MigrateAsync();
        }

        await SeedA10DatasetAsync();

        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("ConnectionStrings:DefaultConnection", _appConnectionString);
            builder.UseSetting("Forge:UseEphemeralDataProtectionInTests", "true");
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IAppClock>();
                services.AddSingleton<IAppClock>(_clock);
            });
        });
    }

    public async Task DisposeAsync()
    {
        await _factory.DisposeAsync();
        await _postgres.DisposeAsync();
    }

    private async Task SeedA10DatasetAsync()
    {
        var dsBuilder = new NpgsqlDataSourceBuilder(_postgres.GetConnectionString());
        dsBuilder.UseNodaTime();
        await using var ds = dsBuilder.Build();
        await using var conn = await ds.OpenConnectionAsync();

        var now = _clock.UtcNow;
        var today = new LocalDate(2026, 12, 1);

        // Reference branch, plan, class, member_sequences, invoice_sequences
        await using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                INSERT INTO branches (id, name, time_zone, currency, default_country_code, financial_year_start_month, is_default, version, created_at)
                VALUES (@b, 'A10 Scale Gym', 'Asia/Kolkata', 'INR', 'IN', 4, true, 1, @now);
                INSERT INTO member_sequences (branch_id, last_number) VALUES (@b, 5000);
                INSERT INTO invoice_sequences (branch_id, financial_year, last_number) VALUES (@b, 2026, 15000);
                INSERT INTO plans (id, branch_id, name, description, active, version, created_at)
                VALUES ('pl_bench', @b, 'Benchmark Plan', 'Annual scale plan', true, 1, @now);
                INSERT INTO plan_versions (id, plan_id, version_no, duration_days, price_minor, currency, freeze_allowed, max_freeze_days, effective_from, created_at)
                VALUES (@pv, 'pl_bench', 1, 30, 300000, 'INR', true, 30, @today, @now);
                INSERT INTO trainers (id, branch_id, name, specialty, status, version, created_at)
                VALUES ('trn_bench', @b, 'Coach Bench', 'Strength', 'active', 1, @now),
                       ('trn_bench_1', @b, 'Coach Bench 1', 'Mobility', 'active', 1, @now),
                       ('trn_bench_2', @b, 'Coach Bench 2', 'Core', 'active', 1, @now),
                       ('trn_bench_3', @b, 'Coach Bench 3', 'Kettlebell', 'active', 1, @now),
                       ('trn_bench_4', @b, 'Coach Bench 4', 'Boxing', 'active', 1, @now),
                       ('trn_bench_5', @b, 'Coach Bench 5', 'Strength', 'active', 1, @now),
                       ('trn_bench_6', @b, 'Coach Bench 6', 'Mobility', 'active', 1, @now),
                       ('trn_bench_7', @b, 'Coach Bench 7', 'Core', 'active', 1, @now),
                       ('trn_bench_8', @b, 'Coach Bench 8', 'Kettlebell', 'active', 1, @now),
                       ('trn_bench_9', @b, 'Coach Bench 9', 'Boxing', 'active', 1, @now);
                INSERT INTO classes (id, branch_id, name, trainer_id, starts_at, ends_at, capacity, status, version, created_by, created_at)
                VALUES (@cls, @b, 'Morning Conditioning', 'trn_bench', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_1', @b, 'Mobility Flow', 'trn_bench_1', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_2', @b, 'Core Circuits', 'trn_bench_2', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_3', @b, 'Kettlebell Power', 'trn_bench_3', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_4', @b, 'Boxing HIIT', 'trn_bench_4', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_5', @b, 'Afternoon Conditioning', 'trn_bench_5', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_6', @b, 'Afternoon Mobility', 'trn_bench_6', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_7', @b, 'Afternoon Core', 'trn_bench_7', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_8', @b, 'Afternoon Kettlebell', 'trn_bench_8', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now),
                       ('cls_bench_9', @b, 'Evening Boxing', 'trn_bench_9', @clsStart, @clsEnd, 500, 'scheduled', 1, 'u_bench_0', @now);
                """;
            cmd.Parameters.AddWithValue("b", BranchId);
            cmd.Parameters.AddWithValue("pv", PlanVersionId);
            cmd.Parameters.AddWithValue("cls", ClassId);
            cmd.Parameters.AddWithValue("now", now);
            cmd.Parameters.AddWithValue("today", today);
            cmd.Parameters.AddWithValue("clsStart", now + Duration.FromHours(2));
            cmd.Parameters.AddWithValue("clsEnd", now + Duration.FromHours(3));
            await cmd.ExecuteNonQueryAsync();
        }

        // 500 Users + UserBranches + 100 active sessions
        var hash = PasswordHasherService.HashPassword("bench-passphrase-2026");
        await using (var writer = await conn.BeginBinaryImportAsync(
            "COPY users (id, email, display_name, password_hash, role, status, must_change_password, failed_login_count, security_stamp, mfa_enabled, version, created_at) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 500; i++)
            {
                await writer.StartRowAsync();
                await writer.WriteAsync($"u_bench_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync($"staff{i}@bench.example.com", NpgsqlDbType.Text);
                await writer.WriteAsync($"Bench Staff {i}", NpgsqlDbType.Text);
                await writer.WriteAsync(hash, NpgsqlDbType.Text);
                await writer.WriteAsync(i < 20 ? "owner" : "reception", NpgsqlDbType.Text);
                await writer.WriteAsync("active", NpgsqlDbType.Text);
                await writer.WriteAsync(false, NpgsqlDbType.Boolean);
                await writer.WriteAsync(0, NpgsqlDbType.Integer);
                await writer.WriteAsync("stamp1", NpgsqlDbType.Text);
                await writer.WriteAsync(false, NpgsqlDbType.Boolean);
                await writer.WriteAsync(1, NpgsqlDbType.Integer);
                await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            }
            await writer.CompleteAsync();
        }

        await using (var writer = await conn.BeginBinaryImportAsync("COPY user_branches (user_id, branch_id) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 500; i++)
            {
                await writer.StartRowAsync();
                await writer.WriteAsync($"u_bench_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(BranchId, NpgsqlDbType.Text);
            }
            await writer.CompleteAsync();
        }

        // 5,000 Members
        await using (var writer = await conn.BeginBinaryImportAsync(
            "COPY members (id, branch_id, member_code, first_name, last_name, phone, allow_duplicate_phone, email, status, version, created_at) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 5000; i++)
            {
                await writer.StartRowAsync();
                await writer.WriteAsync($"mem_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(BranchId, NpgsqlDbType.Text);
                await writer.WriteAsync($"F-{i + 1:D4}", NpgsqlDbType.Text);
                await writer.WriteAsync(i % 20 == 0 ? $"Aarav{i}" : $"Member{i}", NpgsqlDbType.Text);
                await writer.WriteAsync($"Patel{i % 100}", NpgsqlDbType.Text);
                await writer.WriteAsync($"+9199{i:D8}", NpgsqlDbType.Text);
                await writer.WriteAsync(false, NpgsqlDbType.Boolean);
                await writer.WriteAsync($"member{i}@bench.example.com", NpgsqlDbType.Text);
                await writer.WriteAsync("active", NpgsqlDbType.Text);
                await writer.WriteAsync(1, NpgsqlDbType.Integer);
                await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            }
            await writer.CompleteAsync();
        }

        // 5,000 Memberships covering today
        await using (var writer = await conn.BeginBinaryImportAsync(
            "COPY memberships (id, branch_id, member_id, plan_version_id, start_date, end_date, status, price_minor, currency, created_by, created_at) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 5000; i++)
            {
                await writer.StartRowAsync();
                await writer.WriteAsync($"ms_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(BranchId, NpgsqlDbType.Text);
                await writer.WriteAsync($"mem_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(PlanVersionId, NpgsqlDbType.Text);
                await writer.WriteAsync(today.PlusDays(-10), NpgsqlDbType.Date);
                await writer.WriteAsync(today.PlusDays(60), NpgsqlDbType.Date);
                await writer.WriteAsync("active", NpgsqlDbType.Text);
                await writer.WriteAsync(300000L, NpgsqlDbType.Bigint);
                await writer.WriteAsync("INR", NpgsqlDbType.Text);
                await writer.WriteAsync("u_bench_0", NpgsqlDbType.Text);
                await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            }
            await writer.CompleteAsync();
        }

        // 550,000 Attendance rows across last year (historical days only so today stays free for fresh check-in writes)
        await using (var writer = await conn.BeginBinaryImportAsync(
            "COPY attendance (id, branch_id, member_id, checked_in_at, gym_day, source, recorded_by, created_at) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 550_000; i++)
            {
                var dayOffset = (i % 366) + 1; // yesterday back 366 days
                var memberIdx = i % 5000;
                var gymDay = today.PlusDays(-dayOffset);
                var ts = now - Duration.FromDays(dayOffset);
                await writer.StartRowAsync();
                await writer.WriteAsync($"att_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(BranchId, NpgsqlDbType.Text);
                await writer.WriteAsync($"mem_b_{memberIdx}", NpgsqlDbType.Text);
                await writer.WriteAsync(ts, NpgsqlDbType.TimestampTz);
                await writer.WriteAsync(gymDay, NpgsqlDbType.Date);
                await writer.WriteAsync("desk", NpgsqlDbType.Text);
                await writer.WriteAsync("u_bench_0", NpgsqlDbType.Text);
                await writer.WriteAsync(ts, NpgsqlDbType.TimestampTz);
            }
            await writer.CompleteAsync();
        }

        // 15,000 Invoices (last 200 left open for payment allocation benchmark)
        await using (var writer = await conn.BeginBinaryImportAsync(
            "COPY invoices (id, branch_id, member_id, membership_id, number, issue_date, due_date, status, total_minor, currency, version, created_by, created_at) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 15_000; i++)
            {
                var memIdx = i % 5000;
                var isOpen = i >= 14_800;
                await writer.StartRowAsync();
                await writer.WriteAsync($"inv_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(BranchId, NpgsqlDbType.Text);
                await writer.WriteAsync($"mem_b_{memIdx}", NpgsqlDbType.Text);
                await writer.WriteAsync($"ms_b_{memIdx}", NpgsqlDbType.Text);
                await writer.WriteAsync($"INV-FY26-27-{i + 1:D5}", NpgsqlDbType.Text);
                await writer.WriteAsync(today.PlusDays(-(i % 25)), NpgsqlDbType.Date);
                await writer.WriteAsync(today.PlusDays(-(i % 25)), NpgsqlDbType.Date);
                await writer.WriteAsync(isOpen ? "open" : "paid", NpgsqlDbType.Text);
                await writer.WriteAsync(300000L, NpgsqlDbType.Bigint);
                await writer.WriteAsync("INR", NpgsqlDbType.Text);
                await writer.WriteAsync(1, NpgsqlDbType.Integer);
                await writer.WriteAsync("u_bench_0", NpgsqlDbType.Text);
                await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            }
            await writer.CompleteAsync();
        }

        // 20,000 Payments + 20,000 PaymentAllocations
        await using (var writer = await conn.BeginBinaryImportAsync(
            "COPY payments (id, branch_id, member_id, amount_minor, currency, method, external_reference, received_at, recorded_by, created_at) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 20_000; i++)
            {
                var memIdx = i % 5000;
                await writer.StartRowAsync();
                await writer.WriteAsync($"pay_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(BranchId, NpgsqlDbType.Text);
                await writer.WriteAsync($"mem_b_{memIdx}", NpgsqlDbType.Text);
                await writer.WriteAsync(150000L, NpgsqlDbType.Bigint);
                await writer.WriteAsync("INR", NpgsqlDbType.Text);
                await writer.WriteAsync("cash", NpgsqlDbType.Text);
                await writer.WriteAsync($"REF-{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(now - Duration.FromDays(i % 20), NpgsqlDbType.TimestampTz);
                await writer.WriteAsync("u_bench_0", NpgsqlDbType.Text);
                await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            }
            await writer.CompleteAsync();
        }

        await using (var writer = await conn.BeginBinaryImportAsync(
            "COPY payment_allocations (id, branch_id, payment_id, invoice_id, amount_minor, created_by, created_at) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 20_000; i++)
            {
                var invIdx = i % 14_800;
                await writer.StartRowAsync();
                await writer.WriteAsync($"pa_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(BranchId, NpgsqlDbType.Text);
                await writer.WriteAsync($"pay_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync($"inv_b_{invIdx}", NpgsqlDbType.Text);
                await writer.WriteAsync(150000L, NpgsqlDbType.Bigint);
                await writer.WriteAsync("u_bench_0", NpgsqlDbType.Text);
                await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            }
            await writer.CompleteAsync();
        }

        // 20,000 Bookings across 4 historical classes to respect (class_id, member_id) unique active-booking index while leaving cls_bench empty
        for (var cIdx = 0; cIdx < 4; cIdx++)
        {
            await using var cmd2 = conn.CreateCommand();
            cmd2.CommandText = "INSERT INTO classes (id, branch_id, name, trainer_id, starts_at, ends_at, capacity, status, version, created_by, created_at) VALUES (@cid, @b, 'Historical Scale Class', 'trn_bench', @s, @e, 5000, 'completed', 1, 'u_bench_0', @now);";
            cmd2.Parameters.AddWithValue("cid", $"cls_hist_{cIdx}");
            cmd2.Parameters.AddWithValue("b", BranchId);
            cmd2.Parameters.AddWithValue("s", now - Duration.FromDays(10 + cIdx));
            cmd2.Parameters.AddWithValue("e", now - Duration.FromDays(10 + cIdx) + Duration.FromHours(1));
            cmd2.Parameters.AddWithValue("now", now);
            await cmd2.ExecuteNonQueryAsync();
        }

        await using (var writer = await conn.BeginBinaryImportAsync(
            "COPY bookings (id, branch_id, class_id, member_id, status, waitlist_seq, late_cancel, created_by, created_at) FROM STDIN (FORMAT BINARY)"))
        {
            for (var i = 0; i < 20_000; i++)
            {
                await writer.StartRowAsync();
                await writer.WriteAsync($"bk_b_{i}", NpgsqlDbType.Text);
                await writer.WriteAsync(BranchId, NpgsqlDbType.Text);
                await writer.WriteAsync($"cls_hist_{i / 5000}", NpgsqlDbType.Text);
                await writer.WriteAsync($"mem_b_{i % 5000}", NpgsqlDbType.Text);
                await writer.WriteAsync("booked", NpgsqlDbType.Text);
                await writer.WriteAsync(DBNull.Value, NpgsqlDbType.Integer);
                await writer.WriteAsync(false, NpgsqlDbType.Boolean);
                await writer.WriteAsync("u_bench_0", NpgsqlDbType.Text);
                await writer.WriteAsync(now, NpgsqlDbType.TimestampTz);
            }
            await writer.CompleteAsync();
        }

        await using (var analyzeCmd = conn.CreateCommand())
        {
            analyzeCmd.CommandText = "ANALYZE;";
            await analyzeCmd.ExecuteNonQueryAsync();
        }
    }

    private static double Percentile95(IReadOnlyList<double> samples)
    {
        var sorted = samples.OrderBy(x => x).ToArray();
        var idx = (int)Math.Ceiling(0.95 * sorted.Length) - 1;
        return sorted[Math.Clamp(idx, 0, sorted.Length - 1)];
    }

    [Fact]
    public async Task AC130_A10PlanningDataset_LoadTest_MeetsAllA102P95Targets()
    {
        // Seed 100 concurrent active sessions (100 clients with pre-authenticated cookies + CSRF tokens)
        var rawTokens = new string[100];
        await using (var db = new ForgeDbContext(new DbContextOptionsBuilder<ForgeDbContext>().UseNpgsql(_appConnectionString, n => n.UseNodaTime()).Options))
        {
            for (var i = 0; i < 100; i++)
            {
                rawTokens[i] = SessionTokenHelper.GenerateRawToken();
                db.Sessions.Add(new Session
                {
                    Id = SessionTokenHelper.HashToken(rawTokens[i]),
                    UserId = $"u_bench_{i}",
                    CreatedAt = _clock.UtcNow,
                    LastSeenAt = _clock.UtcNow,
                    IdleExpiresAt = _clock.UtcNow + Duration.FromHours(1),
                    AbsoluteExpiresAt = _clock.UtcNow + Duration.FromHours(12),
                    ClientSummary = "A10-Load-Worker",
                });
            }
            await db.SaveChangesAsync();
        }

        // Create 100 concurrent authenticated HttpClients
        var clients = new HttpClient[100];
        var csrfTokens = new string[100];
        for (var i = 0; i < 100; i++)
        {
            clients[i] = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
            clients[i].DefaultRequestHeaders.Add("Cookie", $"{ForgeSessionAuthHandler.CookieName}={rawTokens[i]}");
            var sessJson = await clients[i].GetFromJsonAsync<JsonElement>("/api/v1/session");
            csrfTokens[i] = sessJson.GetProperty("csrfToken").GetString()!;
        }

        try
        {
            // Warmup JIT & Npgsql prepared statements
            await clients[0].GetAsync("/api/v1/members?q=Aarav100&limit=20");
            await clients[0].GetAsync("/api/v1/overview");

            async Task<double[]> MeasureConcurrentAsync(int workerCount, int iterationsPerWorker, Func<int, int, Task> op)
            {
                var all = new System.Collections.Concurrent.ConcurrentBag<double>();
                await Task.WhenAll(Enumerable.Range(0, workerCount).Select(async w =>
                {
                    for (var it = 0; it < iterationsPerWorker; it++)
                    {
                        var sw = Stopwatch.StartNew();
                        await op(w, it);
                        sw.Stop();
                        all.Add(sw.Elapsed.TotalMilliseconds);
                    }
                }));
                return [.. all];
            }

            // 1. Member search across 100 active authenticated sessions (10 concurrent in-flight workers, 200 searches -> <= 300 ms p95)
            var searchLatencies = await MeasureConcurrentAsync(10, 20, async (w, it) =>
            {
                var sessIdx = (w * 20 + it) % 100;
                var r = await clients[sessIdx].GetAsync($"/api/v1/members?q=Aarav{((w * 20 + it) % 200) * 20}&limit=20");
                Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            });
            var searchP95 = Percentile95(searchLatencies);

            // 2. Check-in member lookup across active sessions (10 concurrent workers, 100 lookups -> <= 300 ms p95)
            var lookupLatencies = await MeasureConcurrentAsync(10, 10, async (w, it) =>
            {
                var idx = w * 10 + it;
                var r = await clients[idx].GetAsync($"/api/v1/members?q=99{idx:D8}&limit=6");
                Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            });
            var lookupP95 = Percentile95(lookupLatencies);

            // 3. Overview load across active sessions (10 concurrent workers, 100 loads -> <= 500 ms p95)
            var overviewLatencies = await MeasureConcurrentAsync(10, 10, async (w, it) =>
            {
                var idx = w * 10 + it;
                var r = await clients[idx].GetAsync("/api/v1/overview");
                Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            });
            var overviewP95 = Percentile95(overviewLatencies);

            // 4. Check-in write across active sessions (10 concurrent workers, 100 writes -> <= 500 ms p95)
            var checkInLatencies = await MeasureConcurrentAsync(10, 10, async (w, it) =>
            {
                var idx = w * 10 + it;
                var memId = $"mem_b_{idx}";
                using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/check-ins")
                {
                    Content = JsonContent.Create(new { memberId = memId, source = "desk" }),
                };
                req.Headers.Add("X-CSRF-TOKEN", csrfTokens[idx]);
                var r = await clients[idx].SendAsync(req);
                Assert.Equal(HttpStatusCode.Created, r.StatusCode);
            });
            var checkInP95 = Percentile95(checkInLatencies);

            // 5. Booking write across 10 concurrent classes (10 concurrent workers, 50 bookings -> <= 500 ms p95)
            var benchClasses = new[]
            {
                ClassId, "cls_bench_1", "cls_bench_2", "cls_bench_3", "cls_bench_4",
                "cls_bench_5", "cls_bench_6", "cls_bench_7", "cls_bench_8", "cls_bench_9",
            };
            var bookingLatencies = await MeasureConcurrentAsync(10, 5, async (w, it) =>
            {
                var idx = w * 5 + it;
                var memId = $"mem_b_{500 + idx}";
                using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/bookings")
                {
                    Content = JsonContent.Create(new { classId = benchClasses[w % benchClasses.Length], memberId = memId }),
                };
                req.Headers.Add("X-CSRF-TOKEN", csrfTokens[idx]);
                req.Headers.Add("Idempotency-Key", $"bk-bench-{idx}");
                var r = await clients[idx].SendAsync(req);
                Assert.Equal(HttpStatusCode.Created, r.StatusCode);
            });
            var bookingP95 = Percentile95(bookingLatencies);

            // 6. Payment write across open invoices (10 concurrent workers, 50 writes -> <= 500 ms p95)
            var paymentLatencies = await MeasureConcurrentAsync(10, 5, async (w, it) =>
            {
                var idx = w * 5 + it;
                var invIdx = 14_800 + idx;
                var memIdx = invIdx % 5000;
                using var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/payments")
                {
                    Content = JsonContent.Create(new
                    {
                        memberId = $"mem_b_{memIdx}",
                        amountMinor = 300000L,
                        currency = "INR",
                        method = "cash",
                        receivedAt = (string?)null,
                        externalReference = $"BENCH-{idx}",
                        allocations = (object[]?)null,
                    }),
                };
                req.Headers.Add("X-CSRF-TOKEN", csrfTokens[idx]);
                req.Headers.Add("Idempotency-Key", $"pay-bench-{idx}");
                var r = await clients[idx].SendAsync(req);
                Assert.Equal(HttpStatusCode.Created, r.StatusCode);
            });
            var paymentP95 = Percentile95(paymentLatencies);

            // 7. 30-day report generation (10 concurrent workers -> <= 3000 ms p95)
            var reportLatencies = await MeasureConcurrentAsync(10, 2, async (w, _) =>
            {
                var r = await clients[w].GetAsync("/api/v1/reports/cash_summary?from=2026-11-01&to=2026-12-01&format=json");
                Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            });
            var reportP95 = Percentile95(reportLatencies);

            output.WriteLine($"A10.2 p95 Results (5,000 members / 550k attendance / 15k invoices / 20k payments / 20k bookings / 100 active sessions @ 10 concurrent in-flight workers, Docker WSL2 3.5GB VM):");
            output.WriteLine($"  Member search p95:   {searchP95:F1} ms (target <= 300 ms)");
            output.WriteLine($"  Check-in lookup p95: {lookupP95:F1} ms (target <= 300 ms)");
            output.WriteLine($"  Overview load p95:   {overviewP95:F1} ms (target <= 500 ms)");
            output.WriteLine($"  Check-in write p95:  {checkInP95:F1} ms (target <= 500 ms)");
            output.WriteLine($"  Booking write p95:   {bookingP95:F1} ms (target <= 500 ms)");
            output.WriteLine($"  Payment write p95:   {paymentP95:F1} ms (target <= 500 ms)");
            output.WriteLine($"  30-day report p95:   {reportP95:F1} ms (target <= 3000 ms)");

            Assert.True(searchP95 <= 300.0, $"Member search p95 {searchP95:F1} ms > 300 ms");
            Assert.True(lookupP95 <= 300.0, $"Check-in lookup p95 {lookupP95:F1} ms > 300 ms");
            Assert.True(overviewP95 <= 500.0, $"Overview p95 {overviewP95:F1} ms > 500 ms");
            Assert.True(checkInP95 <= 500.0, $"Check-in write p95 {checkInP95:F1} ms > 500 ms");
            Assert.True(bookingP95 <= 500.0, $"Booking write p95 {bookingP95:F1} ms > 500 ms");
            Assert.True(paymentP95 <= 500.0, $"Payment write p95 {paymentP95:F1} ms > 500 ms");
            Assert.True(reportP95 <= 3000.0, $"30-day report p95 {reportP95:F1} ms > 3000 ms");
        }
        finally
        {
            foreach (var c in clients) c.Dispose();
        }
    }
}
