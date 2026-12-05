using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Domain.Entities;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Services;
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

public sealed class M3OperationsIntegrationTests : IAsyncLifetime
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
    private const string RawSetupToken = "m3-setup-token-2026";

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

    private static async Task<HttpResponseMessage> PostJsonAsync(HttpClient client, string url, object body, string csrf, string? idemKey = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(body) };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (idemKey is not null) req.Headers.Add("Idempotency-Key", idemKey);
        return await client.SendAsync(req);
    }

    private static async Task<HttpResponseMessage> PatchJsonAsync(HttpClient client, string url, object body, string csrf, string ifMatch)
    {
        using var req = new HttpRequestMessage(HttpMethod.Patch, url) { Content = JsonContent.Create(body) };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        req.Headers.Add("If-Match", ifMatch);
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
    public async Task FullM3Operations_VerifyAllAssignedAcceptanceCriteria()
    {
        _clock.UtcNow = Instant.FromUtc(2026, 12, 1, 6, 0);
        using var ownerClient = CreateCookieClient();
        var ownerCsrf = await RefreshCsrfAsync(ownerClient);

        // Setup
        var setup = await PostJsonAsync(ownerClient, "/api/v1/setup", new
        {
            setupToken = RawSetupToken,
            branch = new { name = "TekBank M3", timeZone = "Asia/Kolkata", currency = "INR", defaultCountryCode = "+91", financialYearStartMonth = (short)4 },
            owner = new { displayName = "Owner M3", email = "owner.m3@example.com", password = "owner m3 passphrase 2026" }
        }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, setup.StatusCode);
        var branchId = (await setup.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("branch").GetProperty("id").GetString()!;
        ownerCsrf = await LoginFreshAsync(ownerClient, "owner.m3@example.com", "owner m3 passphrase 2026");

        // Create Plan, Trainers (2), Enrolled Member + Unassigned Member
        var plan = await (await PostJsonAsync(ownerClient, "/api/v1/plans", new { name = "Annual Pro", description = "10d", durationDays = 10, priceMinor = 100000L, currency = "INR", freezeAllowed = false, maxFreezeDays = 0, effectiveFrom = "2026-12-01" }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var pvId = plan.GetProperty("currentVersion").GetProperty("id").GetString()!;

        var tr1Id = (await (await PostJsonAsync(ownerClient, "/api/v1/trainers", new { name = "Coach One", specialty = "Strength", phone = "9800000001", email = "c1@example.com" }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        var tr2Id = (await (await PostJsonAsync(ownerClient, "/api/v1/trainers", new { name = "Coach Two", specialty = "Yoga", phone = "9800000002", email = "c2@example.com" }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var enr1 = await (await PostJsonAsync(ownerClient, "/api/v1/enrollments", new { memberId = (string?)null, member = new { firstName = "Kavya", lastName = "Rao", phone = "9810000001", email = "kavya@example.com", notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, planVersionId = pvId, startDate = "2026-12-01", trainerId = tr1Id }, ownerCsrf, "m3-enr-1")).Content.ReadFromJsonAsync<JsonElement>();
        var m1Id = enr1.GetProperty("member").GetProperty("id").GetString()!;
        var ms1Id = enr1.GetProperty("membership").GetProperty("id").GetString()!;
        var inv1Id = enr1.GetProperty("invoice").GetProperty("id").GetString()!;

        // Payment for cash reconciliation & report check (AC-039, AC-040)
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, "/api/v1/payments", new { memberId = m1Id, amountMinor = 100000L, currency = "INR", method = "cash", receivedAt = (string?)null, externalReference = "CASH-M3", allocations = new[] { new { invoiceId = inv1Id, amountMinor = 100000L } } }, ownerCsrf, "m3-pay-1")).StatusCode);

        // AC-067 & AC-069: Renewals + partial unique open follow-up
        var renList = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/renewals?window=14");
        Assert.Single(renList.GetProperty("items").EnumerateArray());
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/follow-ups", new { outcome = "contacted", note = "Called once", followUpOn = "2026-12-05", closePreviousOpen = false }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/follow-ups", new { outcome = "will_renew", note = "Dup open", followUpOn = "2026-12-06", closePreviousOpen = false }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/follow-ups", new { outcome = "will_renew", note = "Closing prev", followUpOn = "2026-12-06", closePreviousOpen = true }, ownerCsrf)).StatusCode);

        // AC-089, AC-090, AC-091, AC-092, AC-011: Leads CRM
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostJsonAsync(ownerClient, "/api/v1/leads", new { firstName = "Bad", lastName = "Lead", phone = "12", email = (string?)null, source = "web", followUpOn = (string?)null }, ownerCsrf)).StatusCode);
        var ld1 = await (await PostJsonAsync(ownerClient, "/api/v1/leads", new { firstName = "Samir", lastName = "Patel", phone = "9810000001", email = "samir@example.com", source = "walk_in", followUpOn = "2026-12-01" }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var ld1Id = ld1.GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{ld1Id}/stage", new { stage = "won", lostReason = (string?)null, trialAt = (string?)null }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{ld1Id}/stage", new { stage = "lost", lostReason = "Budget", trialAt = (string?)null }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{ld1Id}/stage", new { stage = "contacted", lostReason = (string?)null, trialAt = (string?)null }, ownerCsrf)).StatusCode);

        // Lead phone matches Kavya -> 409 without confirmExistingMemberId, 200 with confirmation
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{ld1Id}/convert", new { confirmExistingMemberId = (string?)null, planVersionId = (string?)null, startDate = (string?)null }, ownerCsrf, "m3-conv-no")).StatusCode);
        var convOk = await PostJsonAsync(ownerClient, $"/api/v1/leads/{ld1Id}/convert", new { confirmExistingMemberId = m1Id, planVersionId = (string?)null, startDate = (string?)null }, ownerCsrf, "m3-conv-ok");
        Assert.Equal(HttpStatusCode.OK, convOk.StatusCode);
        Assert.True((await convOk.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("linkedExisting").GetBoolean());

        var ld2 = await (await PostJsonAsync(ownerClient, "/api/v1/leads", new { firstName = "Nisha", lastName = "Roy", phone = "9810000099", email = "nisha@example.com", source = "instagram", followUpOn = (string?)null }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var ld2Id = ld2.GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{ld2Id}/stage", new { stage = "contacted", lostReason = (string?)null, trialAt = (string?)null }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/leads/{ld2Id}/convert", new { confirmExistingMemberId = (string?)null, planVersionId = (string?)null, startDate = (string?)null }, ownerCsrf, "m3-conv-2")).StatusCode);
        var convReplay = await PostJsonAsync(ownerClient, $"/api/v1/leads/{ld2Id}/convert", new { confirmExistingMemberId = (string?)null, planVersionId = (string?)null, startDate = (string?)null }, ownerCsrf, "m3-conv-2-other");
        Assert.Equal(HttpStatusCode.OK, convReplay.StatusCode);

        var funnel = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/reports/lead_funnel");
        Assert.True(funnel.GetProperty("activitiesCount").GetInt32() >= 6);

        // Create Trainer 1, Trainer 2 (unassigned), Reception, Member users
        var tr1User = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "c1.u@example.com", displayName = "Coach One", role = "trainer", memberId = (string?)null, trainerId = tr1Id }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var tr1UserId = tr1User.GetProperty("user").GetProperty("id").GetString()!;
        var tr2User = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "c2.u@example.com", displayName = "Coach Two", role = "trainer", memberId = (string?)null, trainerId = tr2Id }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var memUser = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "kavya.u@example.com", displayName = "Kavya Rao", role = "member", memberId = m1Id, trainerId = (string?)null }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var recUser = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "rec.m3@example.com", displayName = "Reception M3", role = "reception", memberId = (string?)null, trainerId = (string?)null }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();

        async Task<(HttpClient client, string csrf)> ActivateUserAsync(JsonElement createdUser, string email, string newPwd)
        {
            var c = CreateCookieClient();
            var tempPwd = createdUser.GetProperty("temporaryPassword").GetString()!;
            var cs = await LoginFreshAsync(c, email, tempPwd);
            await PostJsonAsync(c, "/api/v1/auth/change-password", new { currentPassword = tempPwd, newPassword = newPwd }, cs);
            cs = await LoginFreshAsync(c, email, newPwd);
            return (c, cs);
        }

        var (tr1Client, tr1Csrf) = await ActivateUserAsync(tr1User, "c1.u@example.com", "coach one passphrase 2026");
        var (tr2Client, _) = await ActivateUserAsync(tr2User, "c2.u@example.com", "coach two passphrase 2026");
        var (memClient, memCsrf) = await ActivateUserAsync(memUser, "kavya.u@example.com", "kavya portal passphrase 2026");
        var (recClient, _) = await ActivateUserAsync(recUser, "rec.m3@example.com", "reception m3 passphrase 2026");

        using var d1 = tr1Client; using var d2 = tr2Client; using var d3 = memClient; using var d4 = recClient;

        // AC-031, AC-032, AC-096, AC-097, AC-098, AC-129: Health privacy (D-24), Workouts, Consent, Assessments
        // Non-assigned Owner & unassigned Trainer 2 get 404 on assessments and workouts
        Assert.Equal(HttpStatusCode.NotFound, (await ownerClient.GetAsync($"/api/v1/members/{m1Id}/assessments")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await tr2Client.GetAsync($"/api/v1/members/{m1Id}/assessments")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await tr2Client.GetAsync($"/api/v1/members/{m1Id}/workout-plans")).StatusCode);

        // Assessment blocked without active consent (409)
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(tr1Client, $"/api/v1/members/{m1Id}/assessments", new { measuresJson = """{"weightKg":62}""", notes = "SECRET HEALTH NOTE", assessedOn = (string?)null }, tr1Csrf)).StatusCode);

        // Member grants consent -> Trainer records assessment -> Member & assigned Trainer can read it -> audit log contains zero health notes
        var cnsResp = await PostJsonAsync(memClient, $"/api/v1/members/{m1Id}/consents", new { purpose = "assessments", evidenceNote = "Member signed consent in portal" }, memCsrf);
        Assert.Equal(HttpStatusCode.Created, cnsResp.StatusCode);

        var asmResp = await PostJsonAsync(tr1Client, $"/api/v1/members/{m1Id}/assessments", new { measuresJson = """{"weightKg":62}""", notes = "SECRET_CLINICAL_TEXT_DO_NOT_AUDIT", assessedOn = (string?)null }, tr1Csrf);
        Assert.Equal(HttpStatusCode.Created, asmResp.StatusCode);
        var asmList = await memClient.GetFromJsonAsync<JsonElement>($"/api/v1/members/{m1Id}/assessments");
        Assert.Contains("non-medical", asmList.GetProperty("disclaimer").GetString());
        Assert.Single(asmList.GetProperty("items").EnumerateArray());

        var auditLog = await ownerClient.GetStringAsync("/api/v1/audit?limit=100");
        Assert.DoesNotContain("SECRET_CLINICAL_TEXT_DO_NOT_AUDIT", auditLog);

        // Workouts: create v1 draft -> publish -> published cannot be re-published -> edit creates draft v2 (AC-096)
        var wpResp = await (await PostJsonAsync(tr1Client, $"/api/v1/members/{m1Id}/workout-plans", new { title = "Strength Base", contentJson = """{"day1":"Squat 5x5"}""" }, tr1Csrf)).Content.ReadFromJsonAsync<JsonElement>();
        var wpId = wpResp.GetProperty("id").GetString()!;
        var wpv1Id = wpResp.GetProperty("draftVersionId").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(tr1Client, $"/api/v1/workout-plans/{wpId}/versions/{wpv1Id}/publish", new { }, tr1Csrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(tr1Client, $"/api/v1/workout-plans/{wpId}/versions/{wpv1Id}/publish", new { }, tr1Csrf)).StatusCode);
        var wpv2Resp = await PostJsonAsync(tr1Client, $"/api/v1/workout-plans/{wpId}/versions", new { contentJson = """{"day1":"Squat 3x5 + Deadlift"}""" }, tr1Csrf);
        Assert.Equal(HttpStatusCode.Created, wpv2Resp.StatusCode);
        Assert.Equal(2, (await wpv2Resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("versionNo").GetInt32());

        // AC-093: Expenses create + void writes reversal row
        var exp1 = await (await PostJsonAsync(ownerClient, "/api/v1/expenses", new { category = "Utilities", amountMinor = 50000L, expenseDate = "2026-12-01", supplier = "Power Grid", reference = "BILL-1" }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var exp1Id = exp1.GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/expenses/{exp1Id}/void", new { reason = "Duplicate utility bill" }, ownerCsrf)).StatusCode);
        var expList = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/expenses");
        Assert.Equal(2, expList.GetProperty("items").GetArrayLength());
        Assert.Equal(0L, expList.GetProperty("netTotalMinor").GetInt64());

        // AC-036 & AC-084: Inventory thresholds & insufficient stock rejection
        var item1 = await (await PostJsonAsync(ownerClient, "/api/v1/inventory", new { name = "Protein Bar", category = "Snacks", unit = "pcs", reorderThreshold = 2, supplier = "FitFood", unitCostMinor = 10000L }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var item1Id = item1.GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/inventory/{item1Id}/movements", new { delta = 3, reason = "received", note = (string?)null }, ownerCsrf)).StatusCode);
        var issueToLow = await (await PostJsonAsync(ownerClient, $"/api/v1/inventory/{item1Id}/movements", new { delta = -2, reason = "issued", note = (string?)null }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("low", issueToLow.GetProperty("status").GetString());
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/inventory/{item1Id}/movements", new { delta = -5, reason = "issued", note = (string?)null }, ownerCsrf)).StatusCode);

        // AC-038, AC-099, AC-100: Assets & overdue maintenance & trainer status update
        var ast1 = await (await PostJsonAsync(ownerClient, "/api/v1/assets", new { assetTag = "TREAD-01", name = "Treadmill 1", serialNumber = "SN1", location = "Zone A", purchaseDate = (string?)null, warrantyUntil = (string?)null }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var ast1Id = ast1.GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, "/api/v1/assets", new { assetTag = "TREAD-01", name = "Dup", serialNumber = (string?)null, location = "Zone B", purchaseDate = (string?)null, warrantyUntil = (string?)null }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await PatchJsonAsync(ownerClient, $"/api/v1/assets/{ast1Id}", new { name = (string?)null, location = (string?)null, status = "out_of_service" }, ownerCsrf, "\"1\"")).StatusCode);
        var mnt1 = await (await PostJsonAsync(ownerClient, "/api/v1/maintenance", new { assetId = ast1Id, description = "Belt tension check", dueOn = "2026-11-28", assigneeUserId = tr1UserId }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var mnt1Id = mnt1.GetProperty("id").GetString()!;

        var ovBeforeMnt = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/overview");
        Assert.Equal(1, ovBeforeMnt.GetProperty("overdueMaintenanceCount").GetInt32());
        Assert.Equal(HttpStatusCode.OK, (await PatchJsonAsync(tr1Client, $"/api/v1/maintenance/{mnt1Id}", new { status = "done", assigneeUserId = (string?)null }, tr1Csrf, "\"1\"")).StatusCode);

        // AC-101: Trainer-only active announcement hidden from Reception & Member
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, "/api/v1/announcements", new { title = "Trainer Briefing", body = "Check mats", audience = "trainers", publishAt = "2026-12-01T00:00:00Z", expiresAt = "2026-12-05T00:00:00Z" }, ownerCsrf)).StatusCode);
        var trAnn = await tr1Client.GetFromJsonAsync<JsonElement>("/api/v1/announcements");
        var recAnn = await recClient.GetFromJsonAsync<JsonElement>("/api/v1/announcements");
        Assert.Single(trAnn.GetProperty("items").EnumerateArray());
        Assert.Empty(recAnn.GetProperty("items").EnumerateArray());

        // AC-039, AC-040, AC-042, AC-102, AC-119: Insights + Reports + Reconciliation anomaly detection
        var ins7 = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/insights/summary?period=7d");
        Assert.Equal(100000L, ins7.GetProperty("netCashCollectedMinor").GetInt64());
        var cashCsv = await ownerClient.GetStringAsync("/api/v1/reports/cash_summary?from=2026-12-01&to=2026-12-01&format=csv");
        Assert.Contains("100000", cashCsv);

        // Inject synthetic orphan negative inventory to trigger reconciliation incident detection (AC-119)
        await using (var directDb = CreateDb(_appConnectionString))
        {
            directDb.InventoryMovements.Add(new InventoryMovement { Id = "imv_bad", BranchId = branchId, ItemId = "item_orphan", Delta = -2, Reason = "damaged", CreatedBy = "sys", CreatedAt = _clock.UtcNow });
            await directDb.SaveChangesAsync();
        }
        var reconRun = await PostJsonAsync(ownerClient, "/api/v1/admin/reconciliation-incidents/run", new { }, ownerCsrf);
        Assert.Equal(1, (await reconRun.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("detectedCount").GetInt32());

        // AC-103 & AC-104: Member & Trainer self-service portals
        var memPortal = await memClient.GetFromJsonAsync<JsonElement>("/api/v1/portal/member");
        Assert.Equal(m1Id, memPortal.GetProperty("member").GetProperty("id").GetString());
        var trPortal = await tr1Client.GetFromJsonAsync<JsonElement>("/api/v1/portal/trainer");
        Assert.Single(trPortal.GetProperty("assignedMembers").EnumerateArray());

        // AC-051, AC-052, AC-105, AC-106, AC-145: Member CSV import preview + Owner apply + dedup
        var csvText = "first_name,last_name,phone,email,notes,legacy_reference\n" +
                      "Valid,One,9820000001,valid1@example.com,=FORMULA,LEG-CSV-1\n" +
                      "Dup,Phone,9810000001,dup@example.com,,LEG-CSV-2\n" +
                      "Bad,Email,9820000002,not-an-email,,LEG-CSV-3\n";
        using var previewContent = new ByteArrayContent(Encoding.UTF8.GetBytes(csvText));
        previewContent.Headers.ContentType = new MediaTypeHeaderValue("text/csv");
        using var previewReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/imports/members/preview") { Content = previewContent };
        previewReq.Headers.Add("X-CSRF-TOKEN", ownerCsrf);
        var prevResp = await ownerClient.SendAsync(previewReq);
        Assert.Equal(HttpStatusCode.OK, prevResp.StatusCode);
        var prevJson = await prevResp.Content.ReadFromJsonAsync<JsonElement>();
        var previewId = prevJson.GetProperty("previewId").GetString()!;
        Assert.Equal(1, prevJson.GetProperty("validRowCount").GetInt32());
        Assert.Equal(2, prevJson.GetProperty("errorCount").GetInt32());

        // Preview wrote 0 rows; apply writes 1 row; re-applying writes 0 duplicate rows (AC-052, AC-106)
        var apply1 = await PostJsonAsync(ownerClient, $"/api/v1/imports/{previewId}/apply", new { confirm = true, expectedValidRowCount = 1 }, ownerCsrf, "m3-imp-1");
        Assert.Equal(1, (await apply1.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("createdCount").GetInt32());
        var apply2 = await PostJsonAsync(ownerClient, $"/api/v1/imports/{previewId}/apply", new { confirm = true, expectedValidRowCount = 1 }, ownerCsrf, "m3-imp-2");
        Assert.Equal(0, (await apply2.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("createdCount").GetInt32());

        // AC-116 & AC-142: Privacy export TTL cleanup + 3-year health retention blocked by legal hold -> unblocked after hold lifted
        var expPrep = await (await PostJsonAsync(ownerClient, $"/api/v1/members/{m1Id}/privacy-export", new { }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var expToken = expPrep.GetProperty("token").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await ownerClient.GetAsync($"/api/v1/privacy-exports/{expToken}")).StatusCode);

        _clock.UtcNow += Duration.FromDays(2); // Exceed 1h TTL -> expires & deletes temp file
        ownerCsrf = await LoginFreshAsync(ownerClient, "owner.m3@example.com", "owner m3 passphrase 2026");
        Assert.Equal(HttpStatusCode.NotFound, (await ownerClient.GetAsync($"/api/v1/privacy-exports/{expToken}")).StatusCode);

        // Advance 4 years -> expire ms1 and check retention: create legal hold -> confirms 0 wiped; clear hold -> wipes 1 assessment
        _clock.UtcNow = Instant.FromUtc(2030, 12, 15, 6, 0);
        ownerCsrf = await LoginFreshAsync(ownerClient, "owner.m3@example.com", "owner m3 passphrase 2026");
        // Mark ms1 expired via lifecycle reconciliation first
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, "/api/v1/retention/legal-holds", new { memberId = m1Id, reason = "Active dispute" }, ownerCsrf)).StatusCode);
        await using (var directDb = CreateDb(_appConnectionString))
        {
            await MembershipLifecycleService.ReconcileBranchThroughTodayAsync(directDb, branchId, _clock.UtcNow, CancellationToken.None);
        }
        var dueWithHold = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/retention/due");
        Assert.True(dueWithHold.GetProperty("items")[0].GetProperty("hasLegalHold").GetBoolean());
        var wipedHeld = await PostJsonAsync(ownerClient, "/api/v1/retention/confirm-delete", new { memberIds = new[] { m1Id } }, ownerCsrf);
        Assert.Equal(0, (await wipedHeld.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("wipedAssessmentCount").GetInt32());

        await using (var directDb = CreateDb(_appConnectionString))
        {
            var hold = await directDb.LegalHolds.FirstAsync(h => h.MemberId == m1Id);
            hold.Active = false;
            await directDb.SaveChangesAsync();
        }
        var wipedUnlocked = await PostJsonAsync(ownerClient, "/api/v1/retention/confirm-delete", new { memberIds = new[] { m1Id } }, ownerCsrf);
        Assert.Equal(1, (await wipedUnlocked.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("wipedAssessmentCount").GetInt32());
    }
}
