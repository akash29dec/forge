using System.Diagnostics;
using Forge.Application.Problems;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;

namespace Forge.Api.Infrastructure;

/// <summary>
/// Enforces ASP.NET Core IAntiforgery validation on every state-changing API request (Part 1 A6.1, AC-126, AC-131).
/// </summary>
public sealed class CsrfValidationMiddleware
{
    private readonly RequestDelegate _next;

    public CsrfValidationMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context, IAntiforgery antiforgery)
    {
        if (context.Request.Path.StartsWithSegments("/api") &&
            !HttpMethods.IsGet(context.Request.Method) &&
            !HttpMethods.IsHead(context.Request.Method) &&
            !HttpMethods.IsOptions(context.Request.Method))
        {
            try
            {
                await antiforgery.ValidateRequestAsync(context);
            }
            catch (AntiforgeryValidationException)
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                context.Response.ContentType = "application/problem+json";
                await context.Response.WriteAsJsonAsync(new ProblemDetails
                {
                    Type = ProblemTypes.CsrfValidationFailed,
                    Title = "CSRF validation failed",
                    Status = StatusCodes.Status403Forbidden,
                    Detail = "Missing or invalid X-CSRF-TOKEN.",
                    Instance = context.Request.Path,
                    Extensions = { ["traceId"] = Activity.Current?.Id ?? context.TraceIdentifier }
                });
                return;
            }
        }

        await _next(context);
    }
}
