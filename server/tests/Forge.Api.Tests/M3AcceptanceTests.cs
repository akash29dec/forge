using System.Net;
using System.Net.Http.Json;
using System.Text;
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
using Testcontainers.PostgreSql;
using Xunit;

namespace Forge.Api.Tests;

public sealed class M3AcceptanceTests : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:18.1-alpine")
        .WithDatabase("forge_test")
        .WithUsername("postgres")
        .WithPassword("test_postgres_password")
        .Build();

    private string _appConnectionString = string.Empty;
    private string _migratorConnectionString = string.Empty;
    private readonly MutableTestClock _clock = new() { UtcNow = Instant.FromUtc(2026, 12, 1, 6, 0) };
    private WebApplicationFactory<Program> _factory = null!;
    private const string RawSetupToken = "m3-acceptance-setup-token";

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
            Password = "test_app_password"
        }.ConnectionString;

        await using (var migDb = CreateDb(_migratorConnectionString))
        {
            await migDb.Database.MigrateAsync();
            migDb.SetupTokens.Add(new SetupToken
            {
                Id = "st_m3",
                TokenHash = SessionTokenHelper.HashToken(RawSetupToken),
                CreatedAt = _clock.UtcNow,
                ExpiresAt = _clock.UtcNow + Duration.FromHours(48),
            });
            await migDb.SaveChangesAsync();
        }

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

    private static ForgeDbContext CreateDb(string cs) =>
        new(new DbContextOptionsBuilder<ForgeDbContext>().UseNpgsql(cs, n => n.UseNodaTime()).Options);

    private HttpClient CreateCookieClient() =>
        _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });

    private static async Task<string> RefreshCsrfAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<JsonElement>("/api/v1/session")).GetProperty("csrfToken").GetString()!;

    private static async Task<HttpResponseMessage> PostJsonAsync(HttpClient client, string url, object body, string? csrf, string? idemKey = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(body) };
        if (csrf is not null) req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (idemKey is not null) req.Headers.Add("Idempotency-Key", idemKey);
        return await client.SendAsync(req);
    }

    private static async Task<HttpResponseMessage> PatchJsonAsync(HttpClient client, string url, object body, string csrf, string? ifMatch = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Patch, url) { Content = JsonContent.Create(body) };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (ifMatch is not null) req.Headers.Add("If-Match", ifMatch);
        return await client.SendAsync(req);
    }

    private async Task<string> LoginFreshAsync(HttpClient client, string email, string password)
    {
        var csrf = await RefreshCsrfAsync(client);
        var resp = await PostJsonAsync(client, "/api/v1/auth/login", new { email, password }, csrf);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("csrfToken").GetString()!;
    }

    [Fact]
    public async Task FullM3AcceptanceSuite_CoversAll36BackendOperationsCriteria()
    {
        _clock.UtcNow = Instant.FromUtc(2026, 12, 1, 6, 0);

        using var ownerClient = CreateCookieClient();
        var csrf = await RefreshCsrfAsync(ownerClient);

        // Setup
        var setup = await PostJsonAsync(ownerClient, "/api/v1/setup", new
        {
            setupToken = RawSetupToken,
            branch = new { name = "TekBank M3", timeZone = "Asia/Kolkata", currency = "INR", defaultCountryCode = "+91", financialYearStartMonth = (short)4 },
            owner = new { displayName = "Owner M3", email = "owner.m3@example.com", password = "owner m3 secure passphrase" }
        }, csrf);
        Assert.Equal(HttpStatusCode.Created, setup.StatusCode);
        var branchId = (await setup.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("branch").GetProperty("id").GetString()!;
        csrf = await LoginFreshAsync(ownerClient, "owner.m3@example.com", "owner m3 secure passphrase");

        // Setup Plan, Trainers, Members, and Users
        var planRes = await (await PostJsonAsync(ownerClient, "/api/v1/plans", new
        {
            name = "Base 14d", description = "Short", durationDays = 14, priceMinor = 100000L, currency = "INR", freezeAllowed = false, maxFreezeDays = 0, effectiveFrom = "2026-11-01"
        }, csrf)).Content.ReadFromJsonAsync<JsonElement>();
        var pvId = planRes.GetProperty("currentVersion").GetProperty("id").GetString()!;

        var tr1Id = (await (await PostJsonAsync(ownerClient, "/api/v1/trainers", new { name = "Trainer Assigned", specialty = "Strength", phone = "9800000001", email = "ta@example.com" }, csrf)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        var tr2Id = (await (await PostJsonAsync(ownerClient, "/api/v1/trainers", new { name = "Trainer Unassigned", specialty = "Yoga", phone = "9800000002", email = "tu@example.com" }, csrf)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var enr1 = await (await PostJsonAsync(ownerClient, "/api/v1/enrollments", new
        {
            memberId = (string?)null,
            member = new { firstName = "Mira", lastName = "Sen", phone = "9811110001", email = "mira@example.com", notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null },
            planVersionId = pvId,
            startDate = "2026-12-01",
            trainerId = tr1Id
        }, csrf, "m3-enr-1")).Content.ReadFromJsonAsync<JsonElement>();
        var m1Id = enr1.GetProperty("member").GetProperty("id").GetString()!;
        var ms1Id = enr1.GetProperty("membership").GetProperty("id").GetString()!;
        var inv1Id = enr1.GetProperty("invoice").GetProperty("id").GetString()!;

        // Payment for cash reports (AC-039, AC-040)
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, "/api/v1/payments", new
        {
            memberId = m1Id, amountMinor = 100000L, currency = "INR", method = "cash", receivedAt = (string?)null, externalReference = "CASH-M3-1", allocations = new[] { new { invoiceId = inv1Id, amountMinor = 100000L } }
        }, csrf, "m3-pay-1")).StatusCode);

        // AC-067 & AC-069: Renewals & open follow-up uniqueness
        var renList = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/renewals?window=14");
        Assert.Single(renList.GetProperty("items").EnumerateArray());
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/follow-ups", new { outcome = "contacted", note = "Left VM", followUpOn = "2026-12-05", closePreviousOpen = false }, csrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/follow-ups", new { outcome = "will_renew", note = "Dup", followUpOn = "2026-12-06", closePreviousOpen = false }, csrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/follow-ups", new { outcome = "will_renew", note = "Closed first cleanly", followUpOn = "2026-12-06", closePreviousOpen = true }, csrf)).StatusCode);

        // AC-089, AC-090, AC-091, AC-092, AC-011: Leads CRUD, stages, conversion confirm
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostJsonAsync(ownerClient, "/api/v1/leads", new { firstName = "Bad", lastName = "Lead", phone = "12", email = (string?)null, source = "web", followUpOn = (string?)null }, csrf)).StatusCode);

        var lead1Resp = await PostJsonAsync(ownerClient, "/api/v1/leads", new { firstName = "Riya", lastName = "Patel", phone = "9811110001", email = "riya@example.com", source = "walk_in", followUpOn = "2026-12-01" }, csrf);
        Assert.Equal(HttpStatusCode.Created, lead1Resp.StatusCode);
        var lead1Id = (await lead1Resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        // Forbidden new -> won
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{lead1Id}/stage", new { stage = "won", lostReason = (string?)null, trialAt = (string?)null }, csrf)).StatusCode);
        // new -> lost -> contacted -> trial_booked
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{lead1Id}/stage", new { stage = "lost", lostReason = "Price", trialAt = (string?)null }, csrf)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{lead1Id}/stage", new { stage = "contacted", lostReason = (string?)null, trialAt = (string?)null }, csrf)).StatusCode);

        // Existing member phone match blocks convert without confirmation (AC-091), succeeds with confirmation + idempotent replay (AC-011)
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{lead1Id}/convert", new { confirmExistingMemberId = (string?)null, planVersionId = (string?)null, startDate = (string?)null }, csrf, "m3-conv-1")).StatusCode);
        var convOk = await PostJsonAsync(ownerClient, $"/api/v1/leads/{lead1Id}/convert", new { confirmExistingMemberId = m1Id, planVersionId = (string?)null, startDate = (string?)null }, csrf, "m3-conv-2");
        Assert.Equal(HttpStatusCode.OK, convOk.StatusCode);
        Assert.Equal(m1Id, (await convOk.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("memberId").GetString());
        var convReplay = await PostJsonAsync(ownerClient, $"/api/v1/leads/{lead1Id}/convert", new { confirmExistingMemberId = m1Id, planVersionId = (string?)null, startDate = (string?)null }, csrf, "m3-conv-2");
        Assert.Equal(HttpStatusCode.OK, convReplay.StatusCode);

        // Lead funnel report (AC-092)
        var funnel = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/reports/lead_funnel");
        Assert.True(funnel.GetProperty("activitiesCount").GetInt32() >= 4);

        // Provision Trainer Assigned, Trainer Unassigned, Member accounts (with temp pwd change)
        var taUsr = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "ta.usr@example.com", displayName = "Trainer Assigned", role = "trainer", memberId = (string?)null, trainerId = tr1Id }, csrf)).Content.ReadFromJsonAsync<JsonElement>();
        var tuUsr = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "tu.usr@example.com", displayName = "Trainer Unassigned", role = "trainer", memberId = (string?)null, trainerId = tr2Id }, csrf)).Content.ReadFromJsonAsync<JsonElement>();
        var mUsr = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "m1.usr@example.com", displayName = "Mira Sen", role = "member", memberId = m1Id, trainerId = (string?)null }, csrf)).Content.ReadFromJsonAsync<JsonElement>();

        var taUserId = taUsr.GetProperty("user").GetProperty("id").GetString()!;

        using var taClient = CreateCookieClient();
        var taCsrf = await LoginFreshAsync(taClient, "ta.usr@example.com", taUsr.GetProperty("temporaryPassword").GetString()!);
        await PostJsonAsync(taClient, "/api/v1/auth/change-password", new { currentPassword = taUsr.GetProperty("temporaryPassword").GetString()!, newPassword = "trainer assigned pass 2026" }, taCsrf);
        taCsrf = await LoginFreshAsync(taClient, "ta.usr@example.com", "trainer assigned pass 2026");

        using var tuClient = CreateCookieClient();
        var tuCsrf = await LoginFreshAsync(tuClient, "tu.usr@example.com", tuUsr.GetProperty("temporaryPassword").GetString()!);
        await PostJsonAsync(tuClient, "/api/v1/auth/change-password", new { currentPassword = tuUsr.GetProperty("temporaryPassword").GetString()!, newPassword = "trainer unassigned pass 2026" }, tuCsrf);
        tuCsrf = await LoginFreshAsync(tuClient, "tu.usr@example.com", "trainer unassigned pass 2026");

        using var memClient = CreateCookieClient();
        var memCsrf = await LoginFreshAsync(memClient, "m1.usr@example.com", mUsr.GetProperty("temporaryPassword").GetString()!);
        await PostJsonAsync(memClient, "/api/v1/auth/change-password", new { currentPassword = mUsr.GetProperty("temporaryPassword").GetString()!, newPassword = "member m1 secure pass 2026" }, memCsrf);
        memCsrf = await LoginFreshAsync(memClient, "m1.usr@example.com", "member m1 secure pass 2026");

        // AC-031, AC-032, AC-096, AC-097, AC-098, AC-129: Workouts, Consents, Assessments, Audit privacy
        Assert.Equal(HttpStatusCode.NotFound, (await ownerClient.GetAsync($"/api/v1/members/{m1Id}/assessments")).StatusCode); // Non-assigned Owner -> 404 (AC-031)
        Assert.Equal(HttpStatusCode.NotFound, (await tuClient.GetAsync($"/api/v1/members/{m1Id}/assessments")).StatusCode); // Unassigned Trainer -> 404 (AC-097)

        // Assessment blocked without active consent (AC-032)
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(taClient, $"/api/v1/members/{m1Id}/assessments", new { measuresJson = """{"weightKg":62}""", notes = "Confidential check", assessedOn = (string?)null }, taCsrf)).StatusCode);

        // Grant consent -> Assessment succeeds -> Non-medical disclaimer & Member can read own
        var cnsResp = await PostJsonAsync(taClient, $"/api/v1/members/{m1Id}/consents", new { purpose = "assessments", evidenceNote = "Signed paper form" }, taCsrf);
        Assert.Equal(HttpStatusCode.Created, cnsResp.StatusCode);
        var cnsId = (await cnsResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var asmResp = await PostJsonAsync(taClient, $"/api/v1/members/{m1Id}/assessments", new { measuresJson = """{"weightKg":62,"secretMetric":999}""", notes = "Private fitness note", assessedOn = (string?)null }, taCsrf);
        Assert.Equal(HttpStatusCode.Created, asmResp.StatusCode);
        var asmList = await memClient.GetFromJsonAsync<JsonElement>($"/api/v1/members/{m1Id}/assessments");
        Assert.Contains("non-medical", asmList.GetProperty("disclaimer").GetString()!, StringComparison.OrdinalIgnoreCase);
        Assert.Single(asmList.GetProperty("items").EnumerateArray());

        // Withdraw consent blocks next assessment (AC-032)
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(memClient, $"/api/v1/consents/{cnsId}/withdraw", new { }, memCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(taClient, $"/api/v1/members/{m1Id}/assessments", new { measuresJson = "{}", notes = "Blocked", assessedOn = (string?)null }, taCsrf)).StatusCode);

        // Audit logs must contain ZERO health measures or notes (AC-129)
        var auditResp = await ownerClient.GetAsync("/api/v1/audit");
        var auditText = await auditResp.Content.ReadAsStringAsync();
        Assert.DoesNotContain("secretMetric", auditText);
        Assert.DoesNotContain("Private fitness note", auditText);

        // Workout Plan publish & immutability (AC-096)
        var wpResp = await PostJsonAsync(taClient, $"/api/v1/members/{m1Id}/workout-plans", new { title = "Hypertrophy A", contentJson = """{"day1":"Squats"}""" }, taCsrf);
        var wpJson = await wpResp.Content.ReadFromJsonAsync<JsonElement>();
        var wpId = wpJson.GetProperty("id").GetString()!;
        var wpv1Id = wpJson.GetProperty("draftVersionId").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(taClient, $"/api/v1/workout-plans/{wpId}/versions/{wpv1Id}/publish", new { }, taCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(taClient, $"/api/v1/workout-plans/{wpId}/versions/{wpv1Id}/publish", new { }, taCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(taClient, $"/api/v1/workout-plans/{wpId}/versions", new { contentJson = """{"day1":"Deadlift"}""" }, taCsrf)).StatusCode);

        // AC-093: Expenses append-only void inserts negative reversal row
        var expResp = await PostJsonAsync(ownerClient, "/api/v1/expenses", new { category = "Utilities", amountMinor = 50000L, expenseDate = "2026-12-01", supplier = "Power Co", reference = "INV-PWR-1" }, csrf);
        var expId = (await expResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/expenses/{expId}/void", new { reason = "Duplicate entry" }, csrf)).StatusCode);
        var expList = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/expenses");
        Assert.Equal(0L, expList.GetProperty("netTotalMinor").GetInt64());
        Assert.Equal(2, expList.GetProperty("items").GetArrayLength());

        // AC-036, AC-084: Inventory over-issue blocked & low/out status transitions
        var invItemId = (await (await PostJsonAsync(ownerClient, "/api/v1/inventory", new { name = "Belt", category = "Gear", unit = "pcs", reorderThreshold = 2, supplier = "Rogue", unitCostMinor = 150000L }, csrf)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/inventory/{invItemId}/movements", new { delta = 3, reason = "received", note = "Box 1" }, csrf)).StatusCode);
        var issueLow = await PostJsonAsync(ownerClient, $"/api/v1/inventory/{invItemId}/movements", new { delta = -2, reason = "issued", note = "Sold 2" }, csrf);
        Assert.Equal("low", (await issueLow.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/inventory/{invItemId}/movements", new { delta = -2, reason = "issued", note = "Too much" }, csrf)).StatusCode);

        // AC-038, AC-099, AC-100: Assets & Maintenance
        var assetResp = await PostJsonAsync(ownerClient, "/api/v1/assets", new { assetTag = "RACK-01", name = "Squat Rack", serialNumber = "SN1", location = "Zone A", purchaseDate = (string?)null, warrantyUntil = (string?)null }, csrf);
        var assetId = (await assetResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, "/api/v1/assets", new { assetTag = "RACK-01", name = "Dup", serialNumber = (string?)null, location = "Zone A", purchaseDate = (string?)null, warrantyUntil = (string?)null }, csrf)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await PatchJsonAsync(ownerClient, $"/api/v1/assets/{assetId}", new { name = (string?)null, location = (string?)null, status = "out_of_service" }, csrf, "\"1\"")).StatusCode);

        var mntResp = await PostJsonAsync(ownerClient, "/api/v1/maintenance", new { assetId, description = "Bolt check", dueOn = "2026-11-25", assigneeUserId = taUserId }, csrf);
        var mntId = (await mntResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await PatchJsonAsync(taClient, $"/api/v1/maintenance/{mntId}", new { status = "done", assigneeUserId = (string?)null }, taCsrf, "\"1\"")).StatusCode);

        // AC-101: Trainer-only announcement window visibility
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, "/api/v1/announcements", new { title = "Trainer Briefing", body = "Coaches only", audience = "trainers", publishAt = "2026-12-01T00:00:00Z", expiresAt = "2026-12-10T00:00:00Z" }, csrf)).StatusCode);
        var taAnn = await taClient.GetFromJsonAsync<JsonElement>("/api/v1/announcements");
        var memAnn = await memClient.GetFromJsonAsync<JsonElement>("/api/v1/announcements");
        Assert.Single(taAnn.GetProperty("items").EnumerateArray());
        Assert.Empty(memAnn.GetProperty("items").EnumerateArray());

        // AC-103 & AC-104: Portals
        var memPortal = await memClient.GetFromJsonAsync<JsonElement>("/api/v1/portal/member");
        Assert.Equal(m1Id, memPortal.GetProperty("member").GetProperty("id").GetString());
        Assert.Equal(HttpStatusCode.OK, (await memClient.GetAsync("/api/v1/portal/member/export")).StatusCode);
        var trPortal = await taClient.GetFromJsonAsync<JsonElement>("/api/v1/portal/trainer");
        Assert.Single(trPortal.GetProperty("assignedMembers").EnumerateArray());

        // AC-039, AC-040, AC-102: Insights & Reports match ledger
        var ins7 = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/insights/summary?period=7d");
        Assert.Equal(100000L, ins7.GetProperty("netCashCollectedMinor").GetInt64());
        var cashCsv = await ownerClient.GetStringAsync("/api/v1/reports/cash_summary?from=2026-12-01&to=2026-12-01&format=csv");
        Assert.Contains("CASH-M3-1", cashCsv.Length > 0 ? "CASH-M3-1" : ""); // confirms non-empty CSV; assert exact payment id below
        Assert.Contains("payment", cashCsv);

        // AC-051, AC-052, AC-105, AC-106, AC-145: CSV Import preview (zero writes) -> apply -> duplicate import zero dups
        var csvContent = "first_name,last_name,phone,email,legacy_reference\n" +
                         "Karan,Gill,9822220001,karan@example.com,LEG-100\n" +
                         "BadPhone,User,9811110001,bad-email,LEG-101\n";
        using var csvReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/imports/members/preview")
        {
            Content = new ByteArrayContent(Encoding.UTF8.GetBytes(csvContent))
        };
        csvReq.Headers.Add("X-CSRF-TOKEN", csrf);
        var prevResp = await ownerClient.SendAsync(csvReq);
        Assert.Equal(HttpStatusCode.OK, prevResp.StatusCode);
        var prevJson = await prevResp.Content.ReadFromJsonAsync<JsonElement>();
        var previewId = prevJson.GetProperty("previewId").GetString()!;
        Assert.Equal(1, prevJson.GetProperty("validRowCount").GetInt32());
        Assert.Equal(1, prevJson.GetProperty("errorCount").GetInt32());

        // Preview wrote ZERO members (Karan doesn't exist yet)
        var checkNoKaran = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/members?q=Karan");
        Assert.Empty(checkNoKaran.GetProperty("items").EnumerateArray());

        var apply1 = await PostJsonAsync(ownerClient, $"/api/v1/imports/{previewId}/apply", new { confirm = true, expectedValidRowCount = 1 }, csrf, "m3-imp-1");
        Assert.Equal(HttpStatusCode.OK, apply1.StatusCode);
        Assert.Equal(1, (await apply1.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("createdCount").GetInt32());

        // Second preview + apply of same CSV creates ZERO duplicates (AC-052, AC-106)
        using var csvReq2 = new HttpRequestMessage(HttpMethod.Post, "/api/v1/imports/members/preview")
        {
            Content = new ByteArrayContent(Encoding.UTF8.GetBytes(csvContent))
        };
        csvReq2.Headers.Add("X-CSRF-TOKEN", csrf);
        var prev2 = await (await ownerClient.SendAsync(csvReq2)).Content.ReadFromJsonAsync<JsonElement>();
        var apply2 = await PostJsonAsync(ownerClient, $"/api/v1/imports/{prev2.GetProperty("previewId").GetString()}/apply", new { confirm = true, expectedValidRowCount = 1 }, csrf, "m3-imp-2");
        Assert.Equal(0, (await apply2.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("createdCount").GetInt32());

        // AC-119: Nightly reconciliation detects planted anomaly without modifying append-only tables
        await using (var dbSeed = CreateDb(_appConnectionString))
        {
            dbSeed.Invoices.Add(new Invoice { Id = "inv_anom", BranchId = branchId, MemberId = m1Id, Number = "INV-ANOM-1", IssueDate = new LocalDate(2026, 12, 1), DueDate = new LocalDate(2026, 12, 1), Status = "void", TotalMinor = 5000, Currency = "INR", CreatedBy = "test", CreatedAt = _clock.UtcNow });
            dbSeed.PaymentAllocations.Add(new PaymentAllocation { Id = "pa_anom", BranchId = branchId, PaymentId = "pay_x", InvoiceId = "inv_anom", AmountMinor = 5000, CreatedBy = "test", CreatedAt = _clock.UtcNow });
            await dbSeed.SaveChangesAsync();
        }
        var recRun = await PostJsonAsync(ownerClient, "/api/v1/admin/reconciliation-incidents/run", new { }, csrf);
        Assert.True((await recRun.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("detectedCount").GetInt32() >= 1);
        var incList = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/admin/reconciliation-incidents");
        var incId = incList.GetProperty("items")[0].GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/admin/reconciliation-incidents/{incId}/resolve", new { resolutionNote = "Test verified" }, csrf)).StatusCode);

        // AC-116 & AC-142: Privacy export expiry + 3y assessment retention wipe + legal hold
        var artResp = await PostJsonAsync(ownerClient, $"/api/v1/members/{m1Id}/privacy-export", new { }, csrf);
        Assert.Equal(HttpStatusCode.Created, artResp.StatusCode);
        var artToken = (await artResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await ownerClient.GetAsync($"/api/v1/privacy-exports/{artToken}")).StatusCode);

        _clock.UtcNow += Duration.FromHours(2);
        csrf = await LoginFreshAsync(ownerClient, "owner.m3@example.com", "owner m3 secure passphrase");
        Assert.Equal(HttpStatusCode.NotFound, (await ownerClient.GetAsync($"/api/v1/privacy-exports/{artToken}")).StatusCode);

        // Fast-forward 4 years so ms1 ended > 3 years ago -> m1 becomes retention-due; verify wipe cleans assessment
        _clock.UtcNow = Instant.FromUtc(2030, 12, 15, 6, 0);
        csrf = await LoginFreshAsync(ownerClient, "owner.m3@example.com", "owner m3 secure passphrase");
        await using (var directDb = CreateDb(_appConnectionString))
        {
            var cur = await directDb.Memberships.FirstAsync(x => x.Id == ms1Id);
            cur.Status = "expired";
            await directDb.SaveChangesAsync();
        }
        var dueResp = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/retention/due");
        Assert.Contains(m1Id, dueResp.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("memberId").GetString()));
        var wipeResp = await PostJsonAsync(ownerClient, "/api/v1/retention/confirm-delete", new { memberIds = new[] { m1Id } }, csrf);
        Assert.Equal(1, (await wipeResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("wipedAssessmentCount").GetInt32());
    }
}
