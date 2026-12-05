using Forge.Application.Abstractions;
using Forge.Application.Contracts;
using Forge.Application.Problems;
using Forge.Infrastructure.Persistence;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Forge.Api.Infrastructure;

public static class HealthEndpoints
{
    public static IEndpointRouteBuilder MapHealthEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/health", async (
            ForgeDbContext db,
            IAppClock clock,
            HttpContext httpContext,
            CancellationToken cancellationToken) =>
        {
            var timestamp = clock.UtcNow.ToString();
            try
            {
                var canConnect = await db.Database.CanConnectAsync(cancellationToken);
                if (!canConnect)
                {
                    return Results.Problem(
                        type: ProblemTypes.ServiceUnavailable,
                        title: "Service unavailable",
                        detail: "Database connectivity check failed.",
                        statusCode: StatusCodes.Status503ServiceUnavailable,
                        instance: httpContext.Request.Path);
                }

                return Results.Ok(new HealthStatusDto("ok", "connected", timestamp));
            }
            catch
            {
                // Never leak internal connection strings or exception stack traces (Part 1 A11).
                return Results.Problem(
                    type: ProblemTypes.ServiceUnavailable,
                    title: "Service unavailable",
                    detail: "Database connectivity check failed.",
                    statusCode: StatusCodes.Status503ServiceUnavailable,
                    instance: httpContext.Request.Path);
            }
        })
        .AllowAnonymous()
        .WithName("GetHealth")
        .WithSummary("Liveness and database connectivity check")
        .Produces<HealthStatusDto>(StatusCodes.Status200OK)
        .Produces<ProblemDetails>(StatusCodes.Status503ServiceUnavailable);

        return endpoints;
    }
}
