using System.Diagnostics;
using System.Text.Json;
using Forge.Application.Problems;
using Forge.Domain.Exceptions;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Forge.Api.Infrastructure;

public sealed class GlobalExceptionHandler : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext,
        Exception exception,
        CancellationToken cancellationToken)
    {
        var traceId = Activity.Current?.Id ?? httpContext.TraceIdentifier;

        ProblemDetails problem = exception switch
        {
            AntiforgeryValidationException => new ProblemDetails
            {
                Type = ProblemTypes.CsrfValidationFailed,
                Title = "CSRF validation failed",
                Status = StatusCodes.Status403Forbidden,
                Detail = "Missing or invalid X-CSRF-TOKEN.",
            },
            DomainException dex => new ProblemDetails
            {
                Type = dex.ProblemType,
                Title = "Request rejected",
                Status = dex.StatusCode,
                Detail = dex.Message,
            },
            BadHttpRequestException or JsonException => new ProblemDetails
            {
                Type = ProblemTypes.ValidationError,
                Title = "Invalid request payload",
                Status = (exception.InnerException?.Message ?? exception.Message).Contains("could not be mapped", StringComparison.OrdinalIgnoreCase)
                    ? StatusCodes.Status422UnprocessableEntity
                    : StatusCodes.Status400BadRequest,
                Detail = "Malformed JSON or invalid request body.",
            },
            DbUpdateConcurrencyException => new ProblemDetails
            {
                Type = ProblemTypes.PreconditionFailed,
                Title = "Precondition failed",
                Status = StatusCodes.Status412PreconditionFailed,
                Detail = "Resource version mismatch.",
            },
            DbUpdateException dbEx when dbEx.InnerException is PostgresException { SqlState: "23505" or "23P01" } => new ProblemDetails
            {
                Type = "https://forge.invalid/problems/conflict",
                Title = "Conflict",
                Status = StatusCodes.Status409Conflict,
                Detail = "Operation conflicts with an existing record or schedule constraint.",
            },
            _ => new ProblemDetails
            {
                Type = "https://forge.invalid/problems/internal-error",
                Title = "Internal server error",
                Status = StatusCodes.Status500InternalServerError,
                Detail = "An unexpected error occurred.",
            }
        };

        problem.Instance = httpContext.Request.Path;
        problem.Extensions["traceId"] = traceId;

        httpContext.Response.StatusCode = problem.Status ?? StatusCodes.Status500InternalServerError;
        httpContext.Response.ContentType = "application/problem+json";
        await httpContext.Response.WriteAsJsonAsync(problem, cancellationToken);
        return true;
    }
}
