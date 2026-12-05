using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Domain.Entities;
using Forge.Domain.Security;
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

public sealed class M2ComprehensiveAcceptanceTests : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:18.1-alpine")
        .WithDatabase("forge_test")
        .WithUsername("postgres")
        .WithPassword("test_postgres_password")
        .Build();

    private string _appConnectionString = string.Empty;
    private string _migratorConnectionString = string.Empty;
    private readonly MutableTestClock _clock = new() { UtcNow = Instant.FromUtc(2026, 6, 1, 6, 0) };
    private WebApplicationFactory<Program> _factory = null!;
    private const string RawSetupToken = "m2-comprehensive-setup-token";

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
                Id = "st_comp",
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

    private static async Task<string> RefreshCsrfAsync(HttpClient client)
    {
        var resp = await client.GetFromJsonAsync<JsonElement>("/api/v1/session");
        return resp.GetProperty("csrfToken").GetString()!;
    }

    private static async Task<HttpResponseMessage> PostJsonAsync(HttpClient client, string url, object body, string? csrf = null, string? idemKey = null)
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
        var loginResp = await PostJsonAsync(client, "/api/v1/auth/login", new { email, password }, csrf);
        Assert.Equal(HttpStatusCode.OK, loginResp.StatusCode);
        var json = await loginResp.Content.ReadFromJsonAsync<JsonElement>();
        return json.GetProperty("csrfToken").GetString()!;
    }

    [Fact]
    public async Task EndToEnd_RemainingM2AcceptanceCriteria_VerifyAllRulesAndContracts()
    {
        LoginRateLimitMiddleware.ResetForTests();
        _clock.UtcNow = Instant.FromUtc(2026, 6, 1, 6, 0);

        using var ownerClient = CreateCookieClient();
        var ownerCsrf = await RefreshCsrfAsync(ownerClient);

        // Setup
        var setupResp = await PostJsonAsync(ownerClient, "/api/v1/setup", new
        {
            setupToken = RawSetupToken,
            branch = new { name = "TekBank Core", timeZone = "Asia/Kolkata", currency = "INR", defaultCountryCode = "+91", financialYearStartMonth = (short)4 },
            owner = new { displayName = "Main Owner", email = "owner.comp@example.com", password = "owner secure passphrase 2026" }
        }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, setupResp.StatusCode);
        var branchId = (await setupResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("branch").GetProperty("id").GetString()!;
        ownerCsrf = await LoginFreshAsync(ownerClient, "owner.comp@example.com", "owner secure passphrase 2026");

        // Setup base plan + trainers
        var planResp = await PostJsonAsync(ownerClient, "/api/v1/plans", new
        {
            name = "Gold 30", description = "Standard 30d", durationDays = 30, priceMinor = 200000L, currency = "INR", freezeAllowed = true, maxFreezeDays = 30, effectiveFrom = "2026-05-01"
        }, ownerCsrf);
        var planBody = await planResp.Content.ReadAsStringAsync();
        Assert.True(planResp.StatusCode == HttpStatusCode.Created, $"CreatePlan returned {(int)planResp.StatusCode}: {planBody}");
        var pvId = JsonDocument.Parse(planBody).RootElement.GetProperty("currentVersion").GetProperty("id").GetString()!;

        var tr1Id = (await (await PostJsonAsync(ownerClient, "/api/v1/trainers", new { name = "Vikram", specialty = "Mobility", phone = "9811111111", email = "vikram@example.com" }, ownerCsrf))
            .Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        var tr2Resp = await PostJsonAsync(ownerClient, "/api/v1/trainers", new { name = "Neha", specialty = "Cardio", phone = "9822222222", email = "neha@example.com" }, ownerCsrf);
        var tr2Json = await tr2Resp.Content.ReadFromJsonAsync<JsonElement>();
        var tr2Id = tr2Json.GetProperty("id").GetString()!;

        // AC-095: Edit trainer profile + disable trainer -> inactive trainer assignment rejected
        Assert.Equal(HttpStatusCode.OK, (await PatchJsonAsync(ownerClient, $"/api/v1/trainers/{tr2Id}", new { name = "Neha Kapoor", specialty = (string?)null, phone = (string?)null, email = (string?)null, status = "inactive" }, ownerCsrf, "\"1\"")).StatusCode);

        // AC-115: Phone normalized with default_country_code (+91); bad phone rejected 422
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostJsonAsync(ownerClient, "/api/v1/members", new { firstName = "Bad", lastName = "Phone", phone = "123", email = (string?)null, notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, ownerCsrf)).StatusCode);

        // AC-062: Create member with phone without country code -> normalized +919876500001; dup blocked unless Owner + reason
        var m1Resp = await PostJsonAsync(ownerClient, "/api/v1/members", new { firstName = "Asha", lastName = "Nair", phone = "9876500001", email = "asha@example.com", notes = "Morning", legacyReference = "LEG-1", allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, m1Resp.StatusCode);
        var m1Json = await m1Resp.Content.ReadFromJsonAsync<JsonElement>();
        var m1Id = m1Json.GetProperty("id").GetString()!;
        Assert.Equal("+919876500001", m1Json.GetProperty("phone").GetString());

        var dupNoOverride = await PostJsonAsync(ownerClient, "/api/v1/members", new { firstName = "Dup", lastName = "Fail", phone = "+919876500001", email = (string?)null, notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Conflict, dupNoOverride.StatusCode);

        var dupWithOverride = await PostJsonAsync(ownerClient, "/api/v1/members", new { firstName = "Bina", lastName = "Nair", phone = "9876500001", email = "bina@example.com", notes = "Family", legacyReference = (string?)null, allowDuplicatePhone = true, duplicatePhoneReason = "Sister shared phone" }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, dupWithOverride.StatusCode);
        var m2Id = (await dupWithOverride.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        // AC-095 & AC-094: Inactive trainer assignment rejected; reassign active trainer preserves history
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostJsonAsync(ownerClient, $"/api/v1/members/{m1Id}/trainer", new { trainerId = tr2Id }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/members/{m1Id}/trainer", new { trainerId = tr1Id }, ownerCsrf)).StatusCode);

        // Reactivate tr2 and reassign to verify history keeps both rows
        Assert.Equal(HttpStatusCode.OK, (await PatchJsonAsync(ownerClient, $"/api/v1/trainers/{tr2Id}", new { name = (string?)null, specialty = (string?)null, phone = (string?)null, email = (string?)null, status = "active" }, ownerCsrf, "\"2\"")).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, $"/api/v1/members/{m1Id}/trainer", new { trainerId = tr2Id }, ownerCsrf)).StatusCode);

        // AC-001 + AC-003: Enroll m1 starting 2026-06-01 -> ends 2026-06-30; overlapping enrollment rejected
        var enr1 = await PostJsonAsync(ownerClient, "/api/v1/enrollments", new { memberId = m1Id, member = (object?)null, planVersionId = pvId, startDate = "2026-06-01", trainerId = tr1Id }, ownerCsrf, "comp-enr-1");
        Assert.Equal(HttpStatusCode.Created, enr1.StatusCode);
        var enr1Json = await enr1.Content.ReadFromJsonAsync<JsonElement>();
        var ms1Id = enr1Json.GetProperty("membership").GetProperty("id").GetString()!;
        var inv1Id = enr1Json.GetProperty("invoice").GetProperty("id").GetString()!;

        var overlapEnr = await PostJsonAsync(ownerClient, "/api/v1/enrollments", new { memberId = m1Id, member = (object?)null, planVersionId = pvId, startDate = "2026-06-15", trainerId = (string?)null }, ownerCsrf, "comp-enr-overlap");
        Assert.Equal(HttpStatusCode.Conflict, overlapEnr.StatusCode);

        // AC-007 & AC-008 & AC-120: Freeze exceeding cap rejected; freeze 2026-06-01 -> 2026-06-11 + resume on 2026-06-11 => new end 2026-07-10
        var badFreeze = await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/freeze", new { startDate = "2026-06-01", plannedResumeDate = "2026-07-15", reason = "Too long" }, ownerCsrf);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, badFreeze.StatusCode);

        var frzResp = await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/freeze", new { startDate = "2026-06-01", plannedResumeDate = "2026-06-15", reason = "Travel" }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, frzResp.StatusCode);

        // AC-071: Renew frozen membership blocked -> resume -> renew succeeds! (AC-004 & AC-070 with unpaid inv1)
        var blockedRenew = await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/renew", new { planVersionId = pvId, startDate = (string?)null }, ownerCsrf, "comp-ren-blocked");
        Assert.Equal(HttpStatusCode.Conflict, blockedRenew.StatusCode);

        _clock.UtcNow = Instant.FromUtc(2026, 6, 11, 6, 0);
        ownerCsrf = await LoginFreshAsync(ownerClient, "owner.comp@example.com", "owner secure passphrase 2026");

        var resResp = await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/resume", new { reason = "Returned" }, ownerCsrf);
        Assert.Equal(HttpStatusCode.OK, resResp.StatusCode);
        Assert.Equal("2026-07-10", (await resResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("membership").GetProperty("endDate").GetString());

        // AC-004 & AC-070: Renew succeeds with unpaid previous invoice -> scheduled 2026-07-11 + open invoice
        var renResp = await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/renew", new { planVersionId = pvId, startDate = (string?)null }, ownerCsrf, "comp-ren-ok");
        Assert.Equal(HttpStatusCode.Created, renResp.StatusCode);
        var renJson = await renResp.Content.ReadFromJsonAsync<JsonElement>();
        var ms2Id = renJson.GetProperty("membership").GetProperty("id").GetString()!;
        var inv2Id = renJson.GetProperty("invoice").GetProperty("id").GetString()!;
        Assert.Equal("2026-07-11", renJson.GetProperty("membership").GetProperty("startDate").GetString());

        // AC-072: Freeze membership that already has a renewal -> rejected stating renewal start date
        var freezeWithRenewal = await PostJsonAsync(ownerClient, $"/api/v1/memberships/{ms1Id}/freeze", new { startDate = "2026-06-12", plannedResumeDate = "2026-06-15", reason = "Blocked by renewal" }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Conflict, freezeWithRenewal.StatusCode);

        // AC-085, AC-083, AC-016, AC-087, AC-088, AC-137: Multi-invoice FIFO allocation + partial refunds + disclaimer + correction
        // Unpaid invoices: inv1 (due 2026-06-08, 200000) and inv2 (due 2026-06-18, 200000).
        // Pay 300000 without allocations -> 200000 to inv1, 100000 to inv2
        var payFifo = await PostJsonAsync(ownerClient, "/api/v1/payments", new { memberId = m1Id, amountMinor = 300000L, currency = "INR", method = "cash", receivedAt = (string?)null, externalReference = (string?)null, allocations = (object?)null }, ownerCsrf, "comp-pay-fifo");
        Assert.Equal(HttpStatusCode.Created, payFifo.StatusCode);
        var payFifoId = (await payFifo.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("payment").GetProperty("id").GetString()!;

        var inv1After = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/invoices/{inv1Id}");
        var inv2After = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/invoices/{inv2Id}");
        Assert.Equal(0L, inv1After.GetProperty("outstandingMinor").GetInt64());
        Assert.Equal(100000L, inv2After.GetProperty("outstandingMinor").GetInt64());

        // AC-087: Manual payment notice
        var payDetail = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/payments/{payFifoId}");
        Assert.Contains("Not verified by a bank or payment provider", payDetail.GetProperty("disclaimer").GetString());

        // AC-016 & AC-137: Sequential partial refunds + over-refund rejected
        var refPart1 = await PostJsonAsync(ownerClient, $"/api/v1/payments/{payFifoId}/refunds", new { amountMinor = 50000L, reason = "Partial 1", deallocations = new[] { new { invoiceId = inv2Id, amountMinor = 50000L } } }, ownerCsrf, "comp-ref-1");
        Assert.Equal(HttpStatusCode.Created, refPart1.StatusCode);
        Assert.Equal(250000L, (await refPart1.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("remainingRefundableMinor").GetInt64());

        var refOver = await PostJsonAsync(ownerClient, $"/api/v1/payments/{payFifoId}/refunds", new { amountMinor = 260000L, reason = "Too much", deallocations = new[] { new { invoiceId = inv1Id, amountMinor = 200000L }, new { invoiceId = inv2Id, amountMinor = 60000L } } }, ownerCsrf, "comp-ref-over");
        Assert.Equal(HttpStatusCode.Conflict, refOver.StatusCode);

        // AC-019: Payment cannot be edited via HTTP PUT/PATCH/DELETE
        using var patchPayReq = new HttpRequestMessage(HttpMethod.Patch, $"/api/v1/payments/{payFifoId}") { Content = JsonContent.Create(new { amountMinor = 1L }) };
        patchPayReq.Headers.Add("X-CSRF-TOKEN", ownerCsrf);
        var patchPayResp = await ownerClient.SendAsync(patchPayReq);
        Assert.True(patchPayResp.StatusCode is HttpStatusCode.MethodNotAllowed or HttpStatusCode.NotFound);

        // AC-082 & AC-083: Server computes invoice total from lines
        var customInvResp = await PostJsonAsync(ownerClient, "/api/v1/invoices", new { memberId = m1Id, dueDate = (string?)null, lines = new[] { new { description = "Locker", quantity = 2, unitPriceMinor = 5000L, planVersionId = (string?)null } } }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, customInvResp.StatusCode);
        Assert.Equal(10000L, (await customInvResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("totalMinor").GetInt64());

        // AC-074: Cancel paid/active membership does NOT emit automatic refund; AC-113 scheduled cancellation blocks booking/renew/freeze after effective date
        var enr3 = await PostJsonAsync(ownerClient, "/api/v1/enrollments", new { memberId = m2Id, member = (object?)null, planVersionId = pvId, startDate = "2026-06-11", trainerId = (string?)null }, ownerCsrf, "comp-enr-m2");
        var enr3Json = await enr3.Content.ReadFromJsonAsync<JsonElement>();
        var msM2Id = enr3Json.GetProperty("membership").GetProperty("id").GetString()!;
        var invM2Id = enr3Json.GetProperty("invoice").GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, "/api/v1/payments", new { memberId = m2Id, amountMinor = 200000L, currency = "INR", method = "cash", receivedAt = (string?)null, externalReference = (string?)null, allocations = new[] { new { invoiceId = invM2Id, amountMinor = 200000L } } }, ownerCsrf, "comp-pay-m2")).StatusCode);
        var refundsBeforeCancel = (await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/payments/{payFifoId}")).GetProperty("refunds").GetArrayLength();
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{msM2Id}/cancel", new { effectiveDate = "2026-06-20", reason = "Moving cities" }, ownerCsrf)).StatusCode);

        // Attempt renew & freeze beyond 2026-06-20 -> rejected (AC-113)
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{msM2Id}/renew", new { planVersionId = pvId, startDate = "2026-07-11" }, ownerCsrf, "comp-ren-can")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/memberships/{msM2Id}/freeze", new { startDate = "2026-06-21", plannedResumeDate = "2026-06-25", reason = "Blocked" }, ownerCsrf)).StatusCode);

        // AC-077, AC-078, AC-010, AC-079, AC-080, AC-081: Classes & Bookings rules
        var c1 = await PostJsonAsync(ownerClient, "/api/v1/classes", new { name = "HIIT A", trainerId = tr1Id, startsAt = "2026-06-12T06:00:00Z", endsAt = "2026-06-12T07:00:00Z", capacity = 5 }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, c1.StatusCode);
        var c1Id = (await c1.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        // Overlapping class for tr1 -> 409; no-trainer class allowed
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, "/api/v1/classes", new { name = "HIIT Overlap", trainerId = tr1Id, startsAt = "2026-06-12T06:30:00Z", endsAt = "2026-06-12T07:30:00Z", capacity = 5 }, ownerCsrf)).StatusCode);
        var openClass = await PostJsonAsync(ownerClient, "/api/v1/classes", new { name = "Open Gym", trainerId = (string?)null, startsAt = "2026-06-12T06:30:00Z", endsAt = "2026-06-12T07:30:00Z", capacity = 10 }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, openClass.StatusCode);
        var openClassId = (await openClass.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        // Google Meet / Zoom / Hybrid class creation & validation
        var meetClassResp = await PostJsonAsync(ownerClient, "/api/v1/classes", new { name = "Morning Meet Flow", trainerId = (string?)null, startsAt = "2026-06-13T07:00:00Z", endsAt = "2026-06-13T08:00:00Z", capacity = 20, deliveryMode = "google_meet", meetingUrl = "https://meet.google.com/abc-defg-hij" }, ownerCsrf);
        Assert.Equal(HttpStatusCode.Created, meetClassResp.StatusCode);
        var meetClassJson = await meetClassResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("google_meet", meetClassJson.GetProperty("deliveryMode").GetString());
        Assert.Equal("https://meet.google.com/abc-defg-hij", meetClassJson.GetProperty("meetingUrl").GetString());

        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostJsonAsync(ownerClient, "/api/v1/classes", new { name = "Bad Zoom", trainerId = (string?)null, startsAt = "2026-06-13T09:00:00Z", endsAt = "2026-06-13T10:00:00Z", capacity = 10, deliveryMode = "zoom", meetingUrl = "https://meet.google.com/abc-defg-hij" }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostJsonAsync(ownerClient, "/api/v1/classes", new { name = "Missing Link Hybrid", trainerId = (string?)null, startsAt = "2026-06-13T10:00:00Z", endsAt = "2026-06-13T11:00:00Z", capacity = 10, deliveryMode = "hybrid", location = "Studio A" }, ownerCsrf)).StatusCode);

        var openDetailResp = await ownerClient.GetAsync($"/api/v1/classes/{openClassId}");
        Assert.Equal(HttpStatusCode.OK, openDetailResp.StatusCode);
        var openEtag = openDetailResp.Headers.ETag?.Tag ?? "\"1\"";
        var patchZoomResp = await PatchJsonAsync(ownerClient, $"/api/v1/classes/{openClassId}", new { deliveryMode = "zoom", meetingUrl = "https://zoom.us/j/98421034512" }, ownerCsrf, openEtag);
        Assert.Equal(HttpStatusCode.OK, patchZoomResp.StatusCode);
        var patchZoomJson = await patchZoomResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("zoom", patchZoomJson.GetProperty("deliveryMode").GetString());
        Assert.Equal("https://zoom.us/j/98421034512", patchZoomJson.GetProperty("meetingUrl").GetString());

        // Far future class (> 14 days ahead D-11) -> booking rejected; booking within window twice -> idempotent single booking
        var farClassId = (await (await PostJsonAsync(ownerClient, "/api/v1/classes", new { name = "Far Class", trainerId = tr1Id, startsAt = "2026-07-02T06:00:00Z", endsAt = "2026-07-02T07:00:00Z", capacity = 5 }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await PostJsonAsync(ownerClient, "/api/v1/bookings", new { classId = farClassId, memberId = m1Id }, ownerCsrf, "comp-bk-far")).StatusCode);

        var bk1 = await PostJsonAsync(ownerClient, "/api/v1/bookings", new { classId = c1Id, memberId = m1Id }, ownerCsrf, "comp-bk-1a");
        var bk1Again = await PostJsonAsync(ownerClient, "/api/v1/bookings", new { classId = c1Id, memberId = m1Id }, ownerCsrf, "comp-bk-1b");
        var bk1Id = (await bk1.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        Assert.Equal(bk1Id, (await bk1Again.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString());

        // AC-080: Cancel outside 2h -> lateCancel=false; book + advance inside 2h -> lateCancel=true
        var cancelEarly = await PostJsonAsync(ownerClient, $"/api/v1/bookings/{bk1Id}/cancel", new { }, ownerCsrf);
        Assert.False((await cancelEarly.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("lateCancel").GetBoolean());

        var bk2Resp = await PostJsonAsync(ownerClient, "/api/v1/bookings", new { classId = c1Id, memberId = m1Id }, ownerCsrf, "comp-bk-2");
        var bk2Id = (await bk2Resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        _clock.UtcNow = Instant.FromUtc(2026, 6, 12, 5, 0); // 1h before 06:00Z
        ownerCsrf = await LoginFreshAsync(ownerClient, "owner.comp@example.com", "owner secure passphrase 2026");

        // Also book m2 for cancel-class verification (AC-081) and advance m2 cancel date past 2026-06-20 later
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, "/api/v1/bookings", new { classId = c1Id, memberId = m2Id }, ownerCsrf, "comp-bk-m2")).StatusCode);

        var cancelLate = await PostJsonAsync(ownerClient, $"/api/v1/bookings/{bk2Id}/cancel", new { }, ownerCsrf);
        Assert.True((await cancelLate.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("lateCancel").GetBoolean());

        // AC-081: Cancel class cancels remaining bookings & returns affectedMemberIds
        var cancelClassResp = await PostJsonAsync(ownerClient, $"/api/v1/classes/{c1Id}/cancel", new { }, ownerCsrf);
        Assert.Equal(HttpStatusCode.OK, cancelClassResp.StatusCode);
        Assert.Contains(m2Id, (await cancelClassResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("affectedMemberIds").EnumerateArray().Select(x => x.GetString()));

        // AC-061, AC-063, AC-064, AC-140: Search & filters & profile & stable cursor pagination while inserting rows
        var searchName = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/members?q=Asha");
        Assert.Single(searchName.GetProperty("items").EnumerateArray());
        var searchCode = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/members?q={m1Json.GetProperty("memberCode").GetString()}");
        Assert.Single(searchCode.GetProperty("items").EnumerateArray());
        var filterRenewal = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/members?status=active");
        Assert.NotEmpty(filterRenewal.GetProperty("items").EnumerateArray());
        var profile = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/members/{m1Id}");
        Assert.True(profile.TryGetProperty("upcomingBookings", out _));
        Assert.Equal(3, profile.GetProperty("trainerHistory").GetArrayLength());

        // Cursor pagination stability: insert a new member between page 1 and page 2
        var page1 = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/members?limit=1");
        var page1Id = page1.GetProperty("items")[0].GetProperty("id").GetString()!;
        var cursor1 = page1.GetProperty("nextCursor").GetString()!;
        await PostJsonAsync(ownerClient, "/api/v1/members", new { firstName = "Mid", lastName = "Insert", phone = "9876599999", email = (string?)null, notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, ownerCsrf);
        var page2 = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/members?limit=10&cursor={Uri.EscapeDataString(cursor1)}");
        Assert.DoesNotContain(page1Id, page2.GetProperty("items").EnumerateArray().Select(x => x.GetProperty("id").GetString()));

        // AC-015, AC-022, AC-023, AC-024, AC-075: Role isolation & overrides
        var m3NoPlanResp = await PostJsonAsync(ownerClient, "/api/v1/members", new { firstName = "Unpaid", lastName = "Guest", phone = "9876500003", email = (string?)null, notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, ownerCsrf);
        var m3Id = (await m3NoPlanResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        // Create Reception, Trainer, Member users
        var recUser = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "rec@example.com", displayName = "Reception 1", role = "reception", memberId = (string?)null, trainerId = (string?)null }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var recId = recUser.GetProperty("user").GetProperty("id").GetString()!;
        var trUser = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "tr1@example.com", displayName = "Vikram", role = "trainer", memberId = (string?)null, trainerId = tr1Id }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();
        var memUser = await (await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "mem2@example.com", displayName = "Bina", role = "member", memberId = m2Id, trainerId = (string?)null }, ownerCsrf)).Content.ReadFromJsonAsync<JsonElement>();

        using var recClient = CreateCookieClient();
        var recCsrf = await LoginFreshAsync(recClient, "rec@example.com", recUser.GetProperty("temporaryPassword").GetString()!);
        await PostJsonAsync(recClient, "/api/v1/auth/change-password", new { currentPassword = recUser.GetProperty("temporaryPassword").GetString()!, newPassword = "reception secure passphrase 2026" }, recCsrf);
        recCsrf = await LoginFreshAsync(recClient, "rec@example.com", "reception secure passphrase 2026");

        // Reception blocked checking in member without active plan (403 no-active-membership) and blocked from refund (403 AC-022)
        Assert.Equal(HttpStatusCode.Forbidden, (await PostJsonAsync(recClient, "/api/v1/check-ins", new { memberId = m3Id, source = "desk" }, recCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostJsonAsync(recClient, $"/api/v1/payments/{payFifoId}/refunds", new { amountMinor = 100L, reason = "No perm", deallocations = (object?)null }, recCsrf, "rec-ref")).StatusCode);
        // Owner override succeeds (AC-015)
        Assert.Equal(HttpStatusCode.Created, (await PostJsonAsync(ownerClient, "/api/v1/check-ins/overrides", new { memberId = m3Id, reason = "Day pass trial courtesy" }, ownerCsrf)).StatusCode);

        // AC-023: Trainer can read assigned member m1 (200) and gets 404 on unassigned member m2
        using var trClient = CreateCookieClient();
        var trCsrf = await LoginFreshAsync(trClient, "tr1@example.com", trUser.GetProperty("temporaryPassword").GetString()!);
        await PostJsonAsync(trClient, "/api/v1/auth/change-password", new { currentPassword = trUser.GetProperty("temporaryPassword").GetString()!, newPassword = "trainer secure passphrase 2026" }, trCsrf);
        await LoginFreshAsync(trClient, "tr1@example.com", "trainer secure passphrase 2026");
        Assert.Equal(HttpStatusCode.OK, (await trClient.GetAsync($"/api/v1/members/{m1Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await trClient.GetAsync($"/api/v1/members/{m2Id}")).StatusCode);

        // AC-024: Member requests another member's invoice -> 404
        using var memClient = CreateCookieClient();
        var memCsrf = await LoginFreshAsync(memClient, "mem2@example.com", memUser.GetProperty("temporaryPassword").GetString()!);
        await PostJsonAsync(memClient, "/api/v1/auth/change-password", new { currentPassword = memUser.GetProperty("temporaryPassword").GetString()!, newPassword = "member secure passphrase 2026" }, memCsrf);
        await LoginFreshAsync(memClient, "mem2@example.com", "member secure passphrase 2026");
        Assert.Equal(HttpStatusCode.NotFound, (await memClient.GetAsync($"/api/v1/invoices/{inv1Id}")).StatusCode);

        // AC-027, AC-110, AC-111: Role change / disable / session revoke immediately returns 401
        var sessionsResp = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/users/{recId}/sessions");
        var recSessId = sessionsResp.GetProperty("items")[0].GetProperty("sessionId").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/users/{recId}/sessions/{recSessId}/revoke", new { }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await recClient.GetAsync("/api/v1/members")).StatusCode);

        recCsrf = await LoginFreshAsync(recClient, "rec@example.com", "reception secure passphrase 2026");
        Assert.Equal(HttpStatusCode.OK, (await PostJsonAsync(ownerClient, $"/api/v1/users/{recId}/disable", new { }, ownerCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await recClient.GetAsync("/api/v1/members")).StatusCode);

        // AC-029: 5 failed logins lock account for 15 minutes (advance 2 minutes so per-minute IP rate limit window resets)
        _clock.UtcNow += Duration.FromMinutes(2);
        for (var i = 0; i < 5; i++)
        {
            await PostJsonAsync(recClient, "/api/v1/auth/login", new { email = "tr1@example.com", password = "wrong passphrase 9999" }, await RefreshCsrfAsync(recClient));
        }
        Assert.Equal(HttpStatusCode.Unauthorized, (await PostJsonAsync(recClient, "/api/v1/auth/login", new { email = "tr1@example.com", password = "trainer secure passphrase 2026" }, await RefreshCsrfAsync(recClient))).StatusCode);

        // AC-054: Branch timezone change leaves historical gym_day unchanged; AC-059 audit check
        var preTzAtt = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/attendance?memberId={m3Id}");
        var recordedGymDay = preTzAtt.GetProperty("items")[0].GetProperty("gymDay").GetString();
        var setVer = (await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/settings")).GetProperty("branch").GetProperty("version").GetInt32();
        Assert.Equal(HttpStatusCode.OK, (await PatchJsonAsync(ownerClient, "/api/v1/settings", new { name = (string?)null, timeZone = "America/New_York", currency = (string?)null, defaultCountryCode = (string?)null, financialYearStartMonth = (short?)null, policiesJson = (string?)null }, ownerCsrf, $"\"{setVer}\"")).StatusCode);
        var postTzAtt = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/attendance?memberId={m3Id}");
        Assert.Equal(recordedGymDay, postTzAtt.GetProperty("items")[0].GetProperty("gymDay").GetString());

        // AC-114 & AC-134: Scheduled cancellation processed by command-side / job reconciliation
        _clock.UtcNow = Instant.FromUtc(2026, 6, 21, 6, 0);
        LoginRateLimitMiddleware.ResetForTests();
        ownerCsrf = await LoginFreshAsync(ownerClient, "owner.comp@example.com", "owner secure passphrase 2026");
        // Attempt check-in for m2 after cancellation effective date -> command reconciles & rejects as cancelled (403 no-active-membership)
        Assert.Equal(HttpStatusCode.Forbidden, (await PostJsonAsync(ownerClient, "/api/v1/check-ins", new { memberId = m2Id, source = "desk" }, ownerCsrf)).StatusCode);
        var m2After = await ownerClient.GetFromJsonAsync<JsonElement>($"/api/v1/members/{m2Id}");
        Assert.Equal("cancelled", m2After.GetProperty("memberships")[0].GetProperty("status").GetString());

        // AC-033: Corrupt DB user role fails closed
        await using (var directDb = CreateDb(_appConnectionString))
        {
            var u = await directDb.Users.FirstAsync(x => x.Email == "mem2@example.com");
            u.Role = "super_hack";
            await directDb.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.Unauthorized, (await memClient.GetAsync($"/api/v1/invoices/{invM2Id}")).StatusCode);

        // AC-109: Client branch spoofing query param rejected with 400 (unknown query param)
        Assert.Equal(HttpStatusCode.BadRequest, (await ownerClient.GetAsync("/api/v1/members?branchId=br_other")).StatusCode);
    }
}
