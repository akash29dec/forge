using System.Net;
using System.Net.Http.Json;
using Forge.Application.Contracts;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Forge.Api.Tests;

public sealed class FoundationEndpointTests : IClassFixture<FoundationEndpointTests.ApiFactory>
{
    private readonly ApiFactory _factory;

    public FoundationEndpointTests(ApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task GetSession_Anonymous_BootstrapsCsrfTokenAndHttpOnlyCookie()
    {
        using var client = _factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            HandleCookies = false
        });

        var response = await client.GetAsync("/api/v1/session");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var body = await response.Content.ReadFromJsonAsync<SessionResponseDto>();
        Assert.NotNull(body);
        Assert.False(body.Authenticated);
        Assert.Null(body.User);
        Assert.False(string.IsNullOrWhiteSpace(body.CsrfToken));

        Assert.True(response.Headers.TryGetValues("Set-Cookie", out var cookies));
        var antiforgeryCookie = Assert.Single(cookies, c => c.StartsWith("forge.antiforgery=", StringComparison.Ordinal));
        Assert.Contains("httponly", antiforgeryCookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=lax", antiforgeryCookie, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void AllRegisteredEndpoints_DeclareExplicitAuthorizationOrAllowAnonymous()
    {
        using var scope = _factory.Services.CreateScope();
        var dataSource = scope.ServiceProvider.GetRequiredService<EndpointDataSource>();

        foreach (var endpoint in dataSource.Endpoints.OfType<RouteEndpoint>())
        {
            var hasAuth = endpoint.Metadata.GetMetadata<IAuthorizeData>() is not null;
            var hasAllowAnon = endpoint.Metadata.GetMetadata<IAllowAnonymous>() is not null;

            Assert.True(
                hasAuth || hasAllowAnon,
                $"Endpoint '{endpoint.RoutePattern.RawText}' is missing explicit authorization policy or AllowAnonymous metadata (AC-034).");
        }
    }

    [Fact]
    public async Task OpenApiSnapshot_GeneratesValidSchemaAndWritesDocsOpenApiJson()
    {
        using var client = _factory.CreateClient();
        var response = await client.GetAsync("/openapi/v1.json");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        Assert.Contains("/api/v1/members", json);
        Assert.Contains("/api/v1/payments", json);

        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "server", "Forge.sln")))
        {
            dir = dir.Parent;
        }
        Assert.NotNull(dir);
        var outPath = Path.Combine(dir!.FullName, "docs", "openapi.json");
        await File.WriteAllTextAsync(outPath, json);
    }

    public sealed class ApiFactory : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Forge:UseEphemeralDataProtectionInTests", "true");
        }
    }
}
