using System.Diagnostics;
using Forge.Application.Abstractions;
using Forge.Application.Problems;
using Microsoft.AspNetCore.Mvc;

namespace Forge.Api.Infrastructure;

public sealed class MustChangePasswordMiddleware
{
    private static readonly HashSet<string> AllowedPaths = new(StringComparer.OrdinalIgnoreCase)
    {
        "/api/v1/session",
        "/api/v1/auth/logout",
        "/api/v1/auth/change-password",
        "/api/v1/health"
    };

    private readonly RequestDelegate _next;

    public MustChangePasswordMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context, ICurrentSessionContext sessionContext)
    {
        if (sessionContext.IsAuthenticated &&
            sessionContext.MustChangePassword &&
            !AllowedPaths.Contains(context.Request.Path.Value ?? string.Empty))
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            context.Response.ContentType = "application/problem+json";
            await context.Response.WriteAsJsonAsync(new ProblemDetails
            {
                Type = ProblemTypes.PasswordChangeRequired,
                Title = "Password change required",
                Status = StatusCodes.Status403Forbidden,
                Detail = "You must change your temporary password before calling business endpoints.",
                Instance = context.Request.Path,
                Extensions = { ["traceId"] = Activity.Current?.Id ?? context.TraceIdentifier }
            });
            return;
        }

        await _next(context);
    }
}
