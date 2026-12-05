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
using Testcontainers.PostgreSql;
using Xunit;

namespace Forge.Api.Tests;

public sealed class M4MfaIntegrationTests : IAsyncLifetime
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
    private const string RawSetupToken = "m4-mfa-setup-token-2026";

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
                Id = "st_m4",
                TokenHash = SessionTokenHelper.HashToken(RawSetupToken),
                CreatedAt = _clock.UtcNow,
                ExpiresAt = _clock.UtcNow + Duration.FromHours(2),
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

    private static async Task<HttpResponseMessage> PostJsonAsync(HttpClient client, string path, object body, string csrf)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(body) };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return await client.SendAsync(req);
    }

    [Fact]
    public async Task OwnerTotpMfa_RotatesSession_EnforcesChallenge_RecoveryCodeSingleUse_AndReset()
    {
        // RFC 6238 sanity check & invalid skew check
        var baseSecret = TotpService.GenerateSecretBase32();
        var validNow = TotpService.ComputeCode(baseSecret, _clock.UtcNow, 0);
        Assert.True(TotpService.VerifyCode(baseSecret, validNow, _clock.UtcNow));
        Assert.True(TotpService.VerifyCode(baseSecret, TotpService.ComputeCode(baseSecret, _clock.UtcNow, -1), _clock.UtcNow));
        Assert.False(TotpService.VerifyCode(baseSecret, TotpService.ComputeCode(baseSecret, _clock.UtcNow, 2), _clock.UtcNow));

        var cookies = new CookieContainer();
        using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        // Manage cookies manually so we can assert pre-MFA session revocation (AC-132)!
        async Task<HttpResponseMessage> SendWithCookiesAsync(HttpMethod method, string path, object? body = null, string? csrf = null, string? overrideCookie = null)
        {
            using var req = new HttpRequestMessage(method, path);
            if (body is not null) req.Content = JsonContent.Create(body);
            if (!string.IsNullOrEmpty(csrf)) req.Headers.Add("X-CSRF-TOKEN", csrf);
            var hdr = overrideCookie ?? cookies.GetCookieHeader(new Uri("http://localhost"));
            if (!string.IsNullOrEmpty(hdr)) req.Headers.Add("Cookie", hdr);
            var resp = await client.SendAsync(req);
            if (overrideCookie is null && resp.Headers.TryGetValues("Set-Cookie", out var setCookies))
            {
                foreach (var sc in setCookies) cookies.SetCookies(new Uri("http://localhost"), sc);
            }
            return resp;
        }

        // Complete setup
        var boot = await (await SendWithCookiesAsync(HttpMethod.Get, "/api/v1/session")).Content.ReadFromJsonAsync<JsonElement>();
        var csrf = boot.GetProperty("csrfToken").GetString()!;

        var setupResp = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/setup", new
        {
            setupToken = RawSetupToken,
            branch = new
            {
                name = "M4 Flagship",
                timeZone = "Asia/Kolkata",
                currency = "INR",
                defaultCountryCode = "IN",
                financialYearStartMonth = (short)4,
            },
            owner = new
            {
                displayName = "M4 Owner",
                email = "owner.m4@example.com",
                password = "m4 owner secure passphrase",
            },
        }, csrf);
        Assert.Equal(HttpStatusCode.Created, setupResp.StatusCode);

        // Login as Owner -> capture pre-MFA session cookie
        var login1 = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/login", new { email = "owner.m4@example.com", password = "m4 owner secure passphrase" }, csrf);
        Assert.Equal(HttpStatusCode.OK, login1.StatusCode);
        var login1Json = await login1.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(login1Json.GetProperty("mfaRequired").GetBoolean());
        csrf = login1Json.GetProperty("csrfToken").GetString()!;
        var preMfaCookieHeader = cookies.GetCookieHeader(new Uri("http://localhost"));

        // Enroll TOTP MFA
        var mfaSetup = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/mfa/setup", new { }, csrf);
        Assert.Equal(HttpStatusCode.OK, mfaSetup.StatusCode);
        var mfaSetupJson = await mfaSetup.Content.ReadFromJsonAsync<JsonElement>();
        var secret = mfaSetupJson.GetProperty("secretBase32").GetString()!;
        Assert.Contains("otpauth://totp/Forge:", mfaSetupJson.GetProperty("otpauthUri").GetString()!);

        // Wrong TOTP fails with 422
        var badVerify = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/mfa/verify", new { code = "000000" }, csrf);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, badVerify.StatusCode);

        // Valid TOTP activates MFA, returns 8 recovery codes, and rotates session cookie (AC-132)
        var codeNow = TotpService.ComputeCode(secret, _clock.UtcNow);
        var okVerify = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/mfa/verify", new { code = codeNow }, csrf);
        Assert.Equal(HttpStatusCode.OK, okVerify.StatusCode);
        var verifyJson = await okVerify.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(verifyJson.GetProperty("enabled").GetBoolean());
        var recoveryCodes = verifyJson.GetProperty("recoveryCodes").EnumerateArray().Select(x => x.GetString()!).ToList();
        Assert.Equal(8, recoveryCodes.Count);

        // Pre-MFA session cookie MUST now be rejected (AC-132)!
        var staleCheck = await SendWithCookiesAsync(HttpMethod.Get, "/api/v1/accounts", overrideCookie: preMfaCookieHeader);
        Assert.NotEqual(HttpStatusCode.OK, staleCheck.StatusCode);

        // Logout and attempt new login -> requires MFA challenge without granting active session yet
        csrf = verifyJson.GetProperty("csrfToken").GetString()!;
        await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/logout", new { }, csrf);
        var freshSess = await (await SendWithCookiesAsync(HttpMethod.Get, "/api/v1/session")).Content.ReadFromJsonAsync<JsonElement>();
        csrf = freshSess.GetProperty("csrfToken").GetString()!;

        var challengeLogin = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/login", new { email = "owner.m4@example.com", password = "m4 owner secure passphrase" }, csrf);
        var challengeJson = await challengeLogin.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(challengeJson.GetProperty("mfaRequired").GetBoolean());
        var chToken = challengeJson.GetProperty("mfaChallengeToken").GetString()!;
        csrf = challengeJson.GetProperty("csrfToken").GetString()!;

        // Protected overview MUST still return 401 before MFA challenge completion
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendWithCookiesAsync(HttpMethod.Get, "/api/v1/overview")).StatusCode);

        // Complete MFA challenge using single-use recovery code #0
        var rcResp = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/mfa/challenge", new { challengeToken = chToken, code = (string?)null, recoveryCode = recoveryCodes[0] }, csrf);
        Assert.Equal(HttpStatusCode.OK, rcResp.StatusCode);
        var rcJson = await rcResp.Content.ReadFromJsonAsync<JsonElement>();
        csrf = rcJson.GetProperty("csrfToken").GetString()!;
        Assert.Equal(HttpStatusCode.OK, (await SendWithCookiesAsync(HttpMethod.Get, "/api/v1/overview")).StatusCode);

        // Reusing recovery code #0 MUST fail
        await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/logout", new { }, csrf);
        freshSess = await (await SendWithCookiesAsync(HttpMethod.Get, "/api/v1/session")).Content.ReadFromJsonAsync<JsonElement>();
        csrf = freshSess.GetProperty("csrfToken").GetString()!;
        var ch2 = await (await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/login", new { email = "owner.m4@example.com", password = "m4 owner secure passphrase" }, csrf)).Content.ReadFromJsonAsync<JsonElement>();
        var ch2Token = ch2.GetProperty("mfaChallengeToken").GetString()!;
        csrf = ch2.GetProperty("csrfToken").GetString()!;
        var reuseFail = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/mfa/challenge", new { challengeToken = ch2Token, code = (string?)null, recoveryCode = recoveryCodes[0] }, csrf);
        Assert.Equal(HttpStatusCode.Unauthorized, reuseFail.StatusCode);

        // Valid TOTP completes challenge cleanly
        var ch2Ok = await SendWithCookiesAsync(HttpMethod.Post, "/api/v1/auth/mfa/challenge", new { challengeToken = ch2Token, code = TotpService.ComputeCode(secret, _clock.UtcNow), recoveryCode = (string?)null }, csrf);
        Assert.Equal(HttpStatusCode.OK, ch2Ok.StatusCode);
        var ch2OkJson = await ch2Ok.Content.ReadFromJsonAsync<JsonElement>();
        var ownerId = ch2OkJson.GetProperty("user").GetProperty("id").GetString()!;
        csrf = ch2OkJson.GetProperty("csrfToken").GetString()!;

        // Runbook Procedure #7: MFA reset revokes active sessions and clears MFA flag
        var resetResp = await SendWithCookiesAsync(HttpMethod.Post, $"/api/v1/users/{ownerId}/mfa-reset", new { }, csrf);
        Assert.Equal(HttpStatusCode.OK, resetResp.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendWithCookiesAsync(HttpMethod.Get, "/api/v1/overview")).StatusCode);
    }
}
