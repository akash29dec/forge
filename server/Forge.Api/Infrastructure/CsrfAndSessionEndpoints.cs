using Forge.Application.Abstractions;
using Forge.Application.Contracts;
using Microsoft.AspNetCore.Antiforgery;

namespace Forge.Api.Infrastructure;

public static class CsrfAndSessionEndpoints
{
    public static IEndpointRouteBuilder MapSessionEndpoints(this IEndpointRouteBuilder endpoints)
    {
        // Guardrail G-01: GET /api/v1/session is unauthenticated-safe so /login and /setup
        // can bootstrap the HttpOnly antiforgery cookie and in-memory request csrfToken.
        endpoints.MapGet("/api/v1/session", (
            HttpContext httpContext,
            IAntiforgery antiforgery,
            ICurrentSessionContext sessionContext) =>
        {
            var tokens = antiforgery.GetAndStoreTokens(httpContext);
            var csrfToken = tokens.RequestToken ?? string.Empty;

            if (!sessionContext.IsAuthenticated)
            {
                return Results.Ok(new SessionResponseDto(
                    Authenticated: false,
                    User: null,
                    CsrfToken: csrfToken,
                    ExpiresAt: null));
            }

            return Results.Ok(new SessionResponseDto(
                Authenticated: true,
                User: new SessionUserDto(
                    Id: sessionContext.UserId!,
                    DisplayName: string.Empty,
                    Role: sessionContext.Role!,
                    Permissions: []),
                CsrfToken: csrfToken,
                ExpiresAt: null));
        })
        .AllowAnonymous()
        .WithName("GetSession")
        .WithSummary("Bootstrap antiforgery CSRF token and inspect current session state")
        .Produces<SessionResponseDto>(StatusCodes.Status200OK);

        return endpoints;
    }
}
