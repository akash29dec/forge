using System.Collections.Concurrent;
using System.Diagnostics;
using Forge.Application.Abstractions;
using Forge.Application.Problems;
using Microsoft.AspNetCore.Mvc;
using NodaTime;

namespace Forge.Api.Infrastructure;

/// <summary>
/// Enforces max 10 login attempts per IP per minute on POST /api/v1/auth/login (Part 2 Sec 11.2, AC-127).
/// </summary>
public sealed class LoginRateLimitMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ConcurrentDictionary<string, Queue<Instant>> _buckets = new();

    public LoginRateLimitMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context, IAppClock clock)
    {
        var path = context.Request.Path.Value;
        var isRateLimitedAuthRoute = HttpMethods.IsPost(context.Request.Method) &&
            (string.Equals(path, "/api/v1/auth/login", StringComparison.OrdinalIgnoreCase) ||
             string.Equals(path, "/api/v1/auth/mfa/challenge", StringComparison.OrdinalIgnoreCase));

        if (isRateLimitedAuthRoute)
        {
            var ip = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            var now = clock.UtcNow;
            var cutoff = now - Duration.FromMinutes(1);

            if (_buckets.Count > 2048)
            {
                foreach (var key in _buckets.Keys)
                {
                    if (_buckets.TryGetValue(key, out var existing))
                    {
                        lock (existing)
                        {
                            while (existing.Count > 0 && existing.Peek() <= cutoff)
                            {
                                existing.Dequeue();
                            }
                            if (existing.Count == 0)
                            {
                                _buckets.TryRemove(key, out _);
                            }
                        }
                    }
                }
            }

            var queue = _buckets.GetOrAdd(ip, _ => new Queue<Instant>());

            var limited = false;
            lock (queue)
            {
                while (queue.Count > 0 && queue.Peek() <= cutoff)
                {
                    queue.Dequeue();
                }

                if (queue.Count >= 10)
                {
                    limited = true;
                }
                else
                {
                    queue.Enqueue(now);
                }
            }

            if (limited)
            {
                context.Response.StatusCode = StatusCodes.Status429TooManyRequests;
                context.Response.Headers.RetryAfter = "60";
                context.Response.ContentType = "application/problem+json";
                await context.Response.WriteAsJsonAsync(new ProblemDetails
                {
                    Type = ProblemTypes.RateLimitExceeded,
                    Title = "Too many login attempts",
                    Status = StatusCodes.Status429TooManyRequests,
                    Detail = "Maximum login attempts per minute exceeded. Try again shortly.",
                    Instance = context.Request.Path,
                    Extensions = { ["traceId"] = Activity.Current?.Id ?? context.TraceIdentifier }
                });
                return;
            }
        }

        await _next(context);
    }

    public static void ResetForTests() { }
}
