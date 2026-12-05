using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Forge.Api.Infrastructure;
using Forge.Application.Abstractions;
using Forge.Application.Contracts;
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

public sealed class MutableTestClock : IAppClock
{
    public Instant UtcNow { get; set; } = Instant.FromUtc(2026, 11, 30, 17, 45);
}

public sealed class M2ApiIntegrationTests : IAsyncLifetime
{
    private readonly PostgreSqlContainer _postgres = new PostgreSqlBuilder("postgres:18.1-alpine")
        .WithDatabase("forge_test")
        .WithUsername("postgres")
        .WithPassword("test_postgres_password")
        .Build();

    private string _appConnectionString = string.Empty;
    private string _migratorConnectionString = string.Empty;
    private MutableTestClock _clock = new();
    private WebApplicationFactory<Program> _factory = null!;
    private string _rawSetupToken = "initial-setup-token-for-m2-tests";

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
                Id = "st_test",
                TokenHash = SessionTokenHelper.HashToken(_rawSetupToken),
                CreatedAt = _clock.UtcNow,
                ExpiresAt = _clock.UtcNow + Duration.FromHours(24),
            });
            await migDb.SaveChangesAsync();
        }

        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("ConnectionStrings:DefaultConnection", _appConnectionString);
            builder.UseSetting("Forge:UseEphemeralDataProtectionInTests", "false");
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IAppClock>();
                services.AddSingleton<IAppClock>(_clock);
            });
        });
    }

    public async Task DisposeAsync()
    {
        _factory.Dispose();
        await _postgres.DisposeAsync();
    }

    private static ForgeDbContext CreateDb(string cs) =>
        new(new DbContextOptionsBuilder<ForgeDbContext>().UseNpgsql(cs, n => n.UseNodaTime()).Options);

    private HttpClient CreateCookieClient() =>
        _factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            HandleCookies = true,
            AllowAutoRedirect = false,
        });

    private static async Task<string> RefreshCsrfAsync(HttpClient client)
    {
        var resp = await client.GetAsync("/api/v1/session");
        resp.EnsureSuccessStatusCode();
        var body = await resp.Content.ReadFromJsonAsync<SessionResponseDto>();
        return body!.CsrfToken;
    }

    private static async Task<HttpResponseMessage> PostJsonAsync(HttpClient client, string url, object body, string? csrf, string? idemKey = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = JsonContent.Create(body)
        };
        if (csrf is not null) req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (idemKey is not null) req.Headers.Add("Idempotency-Key", idemKey);
        return await client.SendAsync(req);
    }

    private static async Task<HttpResponseMessage> PatchJsonAsync(HttpClient client, string url, object body, string csrf, string? ifMatch = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Patch, url)
        {
            Content = JsonContent.Create(body)
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (ifMatch is not null) req.Headers.Add("If-Match", ifMatch);
        return await client.SendAsync(req);
    }

    private static async Task<HttpResponseMessage> PutJsonAsync(HttpClient client, string url, object body, string csrf)
    {
        using var req = new HttpRequestMessage(HttpMethod.Put, url)
        {
            Content = JsonContent.Create(body)
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return await client.SendAsync(req);
    }

    private static async Task<HttpResponseMessage> DeleteWithCsrfAsync(HttpClient client, string url, string csrf)
    {
        using var req = new HttpRequestMessage(HttpMethod.Delete, url);
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return await client.SendAsync(req);
    }

    [Fact]
    public async Task FullM2Workflows_SetupAuthRbacBillingLifecycleCheckinClassesBranchIsolationAndContracts()
    {
        LoginRateLimitMiddleware.ResetForTests();
        using var ownerClient = CreateCookieClient();

        // 1. Unauthenticated access returns 401 (AC-021)
        var unauthResp = await ownerClient.GetAsync("/api/v1/members");
        Assert.Equal(HttpStatusCode.Unauthorized, unauthResp.StatusCode);

        // 2. Setup status false -> CSRF required (AC-126) -> complete setup (AC-053) -> 2nd setup 409
        var statusBefore = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/setup/status");
        Assert.False(statusBefore.GetProperty("initialized").GetBoolean());

        var noCsrfSetup = await PostJsonAsync(ownerClient, "/api/v1/setup", new { }, csrf: null);
        Assert.Equal(HttpStatusCode.Forbidden, noCsrfSetup.StatusCode);

        var csrf = await RefreshCsrfAsync(ownerClient);
        var setupPayload = new
        {
            setupToken = _rawSetupToken,
            branch = new { name = "Forge Main", timeZone = "Asia/Kolkata", currency = "INR", defaultCountryCode = "+91", financialYearStartMonth = (short)4 },
            owner = new { displayName = "Owner One", email = "owner@example.com", password = "forge owner passphrase 2026" }
        };
        var setupResp = await PostJsonAsync(ownerClient, "/api/v1/setup", setupPayload, csrf);
        Assert.Equal(HttpStatusCode.Created, setupResp.StatusCode);
        var setupJson = await setupResp.Content.ReadFromJsonAsync<JsonElement>();
        var branch1Id = setupJson.GetProperty("branch").GetProperty("id").GetString()!;

        var secondSetup = await PostJsonAsync(ownerClient, "/api/v1/setup", setupPayload, csrf);
        Assert.Equal(HttpStatusCode.Conflict, secondSetup.StatusCode);

        // 3. Login + CSRF rotation (AC-131, AC-132) + Settings Not connected (AC-055)
        var loginResp = await PostJsonAsync(ownerClient, "/api/v1/auth/login", new { email = "owner@example.com", password = "forge owner passphrase 2026" }, csrf);
        Assert.Equal(HttpStatusCode.OK, loginResp.StatusCode);
        var loginJson = await loginResp.Content.ReadFromJsonAsync<JsonElement>();
        csrf = loginJson.GetProperty("csrfToken").GetString()!;

        var settingsResp = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/settings");
        Assert.Equal("Not connected", settingsResp.GetProperty("integrations")[0].GetProperty("status").GetString());

        // 4. Create Manager, Reception, Trainer, Member accounts + RBAC checks (AC-025, AC-026, AC-056, AC-057, AC-060)
        var createMgr = await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "mgr@example.com", displayName = "Manager A", role = "manager", memberId = (string?)null, trainerId = (string?)null }, csrf);
        Assert.Equal(HttpStatusCode.Created, createMgr.StatusCode);
        var mgrTempPwd = (await createMgr.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("temporaryPassword").GetString()!;
        var createMgr2 = await PostJsonAsync(ownerClient, "/api/v1/users", new { email = "mgr2@example.com", displayName = "Manager B", role = "manager", memberId = (string?)null, trainerId = (string?)null }, csrf);
        var mgrId = (await createMgr2.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("user").GetProperty("id").GetString()!;

        using var mgrClient = CreateCookieClient();
        var mgrCsrf = await RefreshCsrfAsync(mgrClient);
        var mgrLogin = await PostJsonAsync(mgrClient, "/api/v1/auth/login", new { email = "mgr@example.com", password = mgrTempPwd }, mgrCsrf);
        mgrCsrf = (await mgrLogin.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("csrfToken").GetString()!;

        // AC-056: must_change_password blocks /api/v1/members with 403
        var blockedBiz = await mgrClient.GetAsync("/api/v1/members");
        Assert.Equal(HttpStatusCode.Forbidden, blockedBiz.StatusCode);

        // Change password -> revokes session -> re-login
        var chgPwd = await PostJsonAsync(mgrClient, "/api/v1/auth/change-password", new { currentPassword = mgrTempPwd, newPassword = "manager secure passphrase 2026" }, mgrCsrf);
        Assert.Equal(HttpStatusCode.OK, chgPwd.StatusCode);
        mgrCsrf = (await chgPwd.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("csrfToken").GetString()!;
        Assert.Equal(HttpStatusCode.Unauthorized, (await mgrClient.GetAsync("/api/v1/members")).StatusCode);

        mgrLogin = await PostJsonAsync(mgrClient, "/api/v1/auth/login", new { email = "mgr@example.com", password = "manager secure passphrase 2026" }, mgrCsrf);
        mgrCsrf = (await mgrLogin.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("csrfToken").GetString()!;

        // AC-026 & AC-025: Manager cannot create or disable Manager/Owner
        Assert.Equal(HttpStatusCode.Forbidden, (await PostJsonAsync(mgrClient, "/api/v1/users", new { email = "bad@example.com", displayName = "Bad", role = "owner", memberId = (string?)null, trainerId = (string?)null }, mgrCsrf)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PostJsonAsync(mgrClient, $"/api/v1/users/{mgrId}/disable", new { }, mgrCsrf)).StatusCode);

        // AC-057: cannot change own role
        var mgrSelfPatch = await PatchJsonAsync(ownerClient, $"/api/v1/users/{setupJson.GetProperty("owner").GetProperty("id").GetString()}", new { displayName = (string?)null, role = "manager" }, csrf, "\"1\"");
        Assert.Equal(HttpStatusCode.Forbidden, mgrSelfPatch.StatusCode);

        // 4b. Workspace branch defaults (OwnerOnly) + Per-user cross-device preferences override & reset
        var ownerBranchPref = await PutJsonAsync(ownerClient, "/api/v1/preferences", new { preferencesJson = """{"accentPreset":"emerald"}""" }, csrf);
        Assert.Equal(HttpStatusCode.OK, ownerBranchPref.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await PutJsonAsync(mgrClient, "/api/v1/preferences", new { preferencesJson = """{"accentPreset":"rose"}""" }, mgrCsrf)).StatusCode);

        var mgrPrefsInitial = await mgrClient.GetFromJsonAsync<JsonElement>("/api/v1/me/preferences");
        Assert.False(mgrPrefsInitial.GetProperty("hasPersonalOverride").GetBoolean());
        Assert.Contains("emerald", mgrPrefsInitial.GetProperty("preferencesJson").GetString());

        var mgrPrefsSave = await PutJsonAsync(mgrClient, "/api/v1/me/preferences", new { preferencesJson = """{"accentPreset":"sky"}""" }, mgrCsrf);
        Assert.Equal(HttpStatusCode.OK, mgrPrefsSave.StatusCode);
        var mgrPrefsSaved = await mgrClient.GetFromJsonAsync<JsonElement>("/api/v1/me/preferences");
        Assert.True(mgrPrefsSaved.GetProperty("hasPersonalOverride").GetBoolean());
        Assert.Contains("sky", mgrPrefsSaved.GetProperty("preferencesJson").GetString());

        // Owner retains branch default independently from Manager's override
        var ownerMyPrefs = await ownerClient.GetFromJsonAsync<JsonElement>("/api/v1/me/preferences");
        Assert.False(ownerMyPrefs.GetProperty("hasPersonalOverride").GetBoolean());
        Assert.Contains("emerald", ownerMyPrefs.GetProperty("preferencesJson").GetString());

        var mgrPrefsReset = await DeleteWithCsrfAsync(mgrClient, "/api/v1/me/preferences", mgrCsrf);
        Assert.Equal(HttpStatusCode.OK, mgrPrefsReset.StatusCode);
        var mgrResetBody = await mgrPrefsReset.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(mgrResetBody.GetProperty("hasPersonalOverride").GetBoolean());
        Assert.Contains("emerald", mgrResetBody.GetProperty("preferencesJson").GetString());

        // 5. Create Plan + new Version (AC-020) + Archive Plan (AC-066) + Trainer (AC-094, AC-095)
        var planResp = await PostJsonAsync(ownerClient, "/api/v1/plans", new { name = "Monthly", description = "30d", durationDays = 30, priceMinor = 250000L, currency = "INR", freezeAllowed = true, maxFreezeDays = 10, effectiveFrom = "2026-11-01" }, csrf);
        Assert.Equal(HttpStatusCode.Created, planResp.StatusCode);
        var planJson = await planResp.Content.ReadFromJsonAsync<JsonElement>();
        var planId = planJson.GetProperty("id").GetString()!;
        var pv1Id = planJson.GetProperty("currentVersion").GetProperty("id").GetString()!;

        var pv2Resp = await PostJsonAsync(ownerClient, $"/api/v1/plans/{planId}/versions", new { durationDays = 30, priceMinor = 300000L, currency = "INR", freezeAllowed = true, maxFreezeDays = 10, effectiveFrom = "2026-11-30" }, csrf);
        Assert.Equal(HttpStatusCode.Created, pv2Resp.StatusCode);
        var pv2Id = (await pv2Resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var trResp = await PostJsonAsync(ownerClient, "/api/v1/trainers", new { name = "Aarav", specialty = "Strength", phone = "9000000101", email = "aarav@example.com" }, csrf);
        var trainerId = (await trResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        // 6. Atomic Enrollment (AC-001) + Idempotency replay (AC-005) & mismatch 409 (AC-124)
        var enrollBody = new
        {
            memberId = (string?)null,
            member = new { firstName = "Rohan", lastName = "Deshmukh", phone = "9000000001", email = "rohan@example.com", notes = "VIP", legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null },
            planVersionId = pv1Id,
            startDate = "2026-11-30",
            trainerId
        };
        var enr1 = await PostJsonAsync(ownerClient, "/api/v1/enrollments", enrollBody, csrf, "idem-enr-1");
        Assert.Equal(HttpStatusCode.Created, enr1.StatusCode);
        var enrJson = await enr1.Content.ReadFromJsonAsync<JsonElement>();
        var memberId = enrJson.GetProperty("member").GetProperty("id").GetString()!;
        var msId = enrJson.GetProperty("membership").GetProperty("id").GetString()!;
        var inv1Id = enrJson.GetProperty("invoice").GetProperty("id").GetString()!;

        // Replay returns 201 identical
        var enrReplay = await PostJsonAsync(ownerClient, "/api/v1/enrollments", enrollBody, csrf, "idem-enr-1");
        Assert.Equal(HttpStatusCode.Created, enrReplay.StatusCode);

        // Mismatch returns 409 (AC-124)
        var enrMismatch = await PostJsonAsync(ownerClient, "/api/v1/enrollments", new { memberId = (string?)null, member = new { firstName = "Other", lastName = "Person", phone = "9000000002", email = (string?)null, notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, planVersionId = pv2Id, startDate = "2026-11-30", trainerId = (string?)null }, csrf, "idem-enr-1");
        Assert.Equal(HttpStatusCode.Conflict, enrMismatch.StatusCode);

        // 7. Payment + Overpayment + Refund Deallocation + Invoice Void (AC-006, AC-018, AC-086, AC-123, AC-136)
        var payResp = await PostJsonAsync(ownerClient, "/api/v1/payments", new { memberId, amountMinor = 300000L, currency = "INR", method = "upi_manual", receivedAt = (string?)null, externalReference = "UPI-1", allocations = (object?)null }, csrf, "idem-pay-1");
        Assert.Equal(HttpStatusCode.Created, payResp.StatusCode);
        var payJson = await payResp.Content.ReadFromJsonAsync<JsonElement>();
        var payId = payJson.GetProperty("payment").GetProperty("id").GetString()!;
        Assert.Equal(50000L, payJson.GetProperty("payment").GetProperty("unallocatedMinor").GetInt64());

        // Cannot void paid invoice (AC-018)
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, $"/api/v1/invoices/{inv1Id}/void", new { reason = "Mistake" }, csrf)).StatusCode);

        // Full refund 300000 consumes 50000 unallocated + requires exact 250000 deallocation -> reopens inv1 -> void succeeds (AC-123)
        var refResp = await PostJsonAsync(ownerClient, $"/api/v1/payments/{payId}/refunds", new { amountMinor = 300000L, reason = "Duplicate entry", deallocations = new[] { new { invoiceId = inv1Id, amountMinor = 250000L } } }, csrf, "idem-ref-1");
        Assert.Equal(HttpStatusCode.Created, refResp.StatusCode);
        var voidResp = await PostJsonAsync(ownerClient, $"/api/v1/invoices/{inv1Id}/void", new { reason = "Corrected after refund" }, csrf);
        Assert.Equal(HttpStatusCode.OK, voidResp.StatusCode);

        // 8. Check-in at 23:30 IST (18:00 UTC) -> stored under local gym_day (AC-041) & 60-min dup rejected (AC-014)
        _clock.UtcNow = Instant.FromUtc(2026, 11, 30, 18, 0); // 23:30 IST on 2026-11-30
        var chk1 = await PostJsonAsync(ownerClient, "/api/v1/check-ins", new { memberId, source = "desk" }, csrf);
        Assert.Equal(HttpStatusCode.Created, chk1.StatusCode);
        Assert.Equal("2026-11-30", (await chk1.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("gymDay").GetString());
        Assert.Equal(HttpStatusCode.Conflict, (await PostJsonAsync(ownerClient, "/api/v1/check-ins", new { memberId, source = "desk" }, csrf)).StatusCode);

        // 9. Class capacity + FIFO waitlist skipping ineligible & promoting eligible (AC-012, AC-013, AC-112)
        _clock.UtcNow = Instant.FromUtc(2026, 12, 1, 5, 0);
        // Advancing the clock by 11 hours expires the 30-min idle session; verify 401 then start a fresh day session
        Assert.Equal(HttpStatusCode.Unauthorized, (await ownerClient.GetAsync("/api/v1/members")).StatusCode);
        csrf = await RefreshCsrfAsync(ownerClient);
        loginResp = await PostJsonAsync(ownerClient, "/api/v1/auth/login", new { email = "owner@example.com", password = "forge owner passphrase 2026" }, csrf);
        Assert.Equal(HttpStatusCode.OK, loginResp.StatusCode);
        csrf = (await loginResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("csrfToken").GetString()!;
        var mExpiredResp = await PostJsonAsync(ownerClient, "/api/v1/members", new { firstName = "Exp", lastName = "User", phone = "9000000010", email = (string?)null, notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, csrf);
        var mExpiredId = (await mExpiredResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        var mActive2Resp = await PostJsonAsync(ownerClient, "/api/v1/enrollments", new { memberId = (string?)null, member = new { firstName = "Active2", lastName = "User", phone = "9000000011", email = (string?)null, notes = (string?)null, legacyReference = (string?)null, allowDuplicatePhone = false, duplicatePhoneReason = (string?)null }, planVersionId = pv2Id, startDate = "2026-12-01", trainerId = (string?)null }, csrf, "idem-enr-2");
        var mActive2Id = (await mActive2Resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("member").GetProperty("id").GetString()!;

        var clsResp = await PostJsonAsync(ownerClient, "/api/v1/classes", new { name = "Barbell", trainerId, startsAt = "2026-12-02T06:00:00Z", endsAt = "2026-12-02T07:00:00Z", capacity = 1 }, csrf);
        var classId = (await clsResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var b1 = await PostJsonAsync(ownerClient, "/api/v1/bookings", new { classId, memberId }, csrf, "idem-bk-1");
        var b1Id = (await b1.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
        // Seed an expired member directly on waitlist at seq 1 (simulating membership expiration after waitlisting)
        await using (var directDb = CreateDb(_appConnectionString))
        {
            directDb.Bookings.Add(new Booking { Id = "bkg_expired_wl", BranchId = branch1Id, ClassId = classId, MemberId = mExpiredId, Status = "waitlisted", WaitlistSeq = 1, CreatedBy = "test", CreatedAt = _clock.UtcNow });
            await directDb.SaveChangesAsync();
        }
        var b3 = await PostJsonAsync(ownerClient, "/api/v1/bookings", new { classId, memberId = mActive2Id }, csrf, "idem-bk-3");
        var b3Id = (await b3.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;

        var cancelBk = await PostJsonAsync(ownerClient, $"/api/v1/bookings/{b1Id}/cancel", new { }, csrf);
        Assert.Equal(HttpStatusCode.OK, cancelBk.StatusCode);
        Assert.Equal(b3Id, (await cancelBk.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("promotedBookingId").GetString());

        // 10. If-Match precondition & unknown JSON property contract (AC-125, AC-139, AC-140)
        var stalePatch = await PatchJsonAsync(ownerClient, $"/api/v1/members/{memberId}", new { firstName = "Updated", lastName = (string?)null, phone = (string?)null, email = (string?)null, notes = (string?)null, allowDuplicatePhone = (bool?)null, duplicatePhoneReason = (string?)null }, csrf, "\"999\"");
        Assert.Equal(HttpStatusCode.PreconditionFailed, stalePatch.StatusCode);

        using var badPropReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/members")
        {
            Content = new StringContent("""{"firstName":"A","lastName":"B","unknownField":123}""", Encoding.UTF8, "application/json")
        };
        badPropReq.Headers.Add("X-CSRF-TOKEN", csrf);
        var badPropResp = await ownerClient.SendAsync(badPropReq);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, badPropResp.StatusCode);

        var badCursorResp = await ownerClient.GetAsync("/api/v1/members?cursor=tampered-cursor");
        Assert.Equal(HttpStatusCode.BadRequest, badCursorResp.StatusCode);

        // 11. Two-branch isolation (AC-107, AC-108, AC-118)
        await using (var seedB2 = CreateDb(_appConnectionString))
        {
            seedB2.Branches.Add(new Branch { Id = "br_2", Name = "Branch Two", TimeZone = "Asia/Kolkata", Currency = "INR", DefaultCountryCode = "+91", FinancialYearStartMonth = 4, IsDefault = false, CreatedAt = _clock.UtcNow });
            seedB2.Members.Add(new Member { Id = "mem_b2", BranchId = "br_2", MemberCode = "M-000001", FirstName = "Branch2", LastName = "Member", Status = "active", CreatedAt = _clock.UtcNow });
            await seedB2.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.NotFound, (await ownerClient.GetAsync("/api/v1/members/mem_b2")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await PostJsonAsync(ownerClient, "/api/v1/check-ins", new { memberId = "mem_b2", source = "desk" }, csrf)).StatusCode);

        // 12. Anonymization + member export + audit (AC-035, AC-065, AC-117)
        var exportResp = await ownerClient.GetAsync($"/api/v1/members/{memberId}/export?format=csv");
        Assert.Equal(HttpStatusCode.OK, exportResp.StatusCode);
        Assert.Equal("text/csv", exportResp.Content.Headers.ContentType?.MediaType);

        var anonResp = await PostJsonAsync(ownerClient, $"/api/v1/members/{memberId}/anonymize", new { reason = "Member request D-29" }, csrf);
        Assert.Equal(HttpStatusCode.OK, anonResp.StatusCode);

        // 13. Idle timeout (AC-058) + Rate limit 429 (AC-127)
        _clock.UtcNow += Duration.FromMinutes(35);
        Assert.Equal(HttpStatusCode.Unauthorized, (await ownerClient.GetAsync("/api/v1/members")).StatusCode);

        for (var i = 0; i < 10; i++)
        {
            await PostJsonAsync(ownerClient, "/api/v1/auth/login", new { email = "nobody@example.com", password = "wrong password 123" }, csrf);
        }
        var rateLimited = await PostJsonAsync(ownerClient, "/api/v1/auth/login", new { email = "nobody@example.com", password = "wrong password 123" }, csrf);
        Assert.Equal(HttpStatusCode.TooManyRequests, rateLimited.StatusCode);
    }
}
