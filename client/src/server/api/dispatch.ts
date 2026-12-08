import "server-only";
import { randomUUID } from "node:crypto";
import { STATUS_CODES } from "node:http";
import type { NextRequest } from "next/server";
import { authenticate, csrf } from "../features/identity/session";
import { withDatabase } from "../platform/postgres";
import { identify, makeContext, type Context, type Route } from "./context";
import { apiPrefix } from "./paths";
import { forbidden, Problem } from "./problem";
import { routes } from "./registry";
import { createRouteMatcher } from "./router";

const matchRoute = createRouteMatcher(routes);
const passwordChangeRoutes = new Set(["/session", "/auth/logout", "/auth/change-password", "/health"]);
const problemType = "https://forge.invalid/problems/";

async function authorize(context: Context, route: Route): Promise<void> {
  csrf(context);
  await authenticate(context);
  if (context.session?.mustChangePassword && !passwordChangeRoutes.has(route.path)) {
    throw new Problem(403, "password-change-required", "You must change your temporary password before using Forge.");
  }
  if (route.access !== "public") {
    const actor = identify(context);
    if (route.access !== "session" && !route.access.includes(actor.role)) forbidden();
  }
}

function sqlState(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : undefined;
}

function problemFor(error: unknown, health: boolean): Problem {
  if (error instanceof Problem) return error;
  if (health) return new Problem(503, "service-unavailable", "Database connectivity check failed.");
  const code = sqlState(error);
  if (code === "23505") return new Problem(409, "conflict", "A matching record already exists.");
  if (code === "23P01") return new Problem(409, "conflict", "This change overlaps an existing record.");
  if (code === "23514" || code === "22001" || code === "22007") {
    return new Problem(422, "validation-error", "The supplied data violates a validation constraint.");
  }
  return new Problem(500, "internal-error", "An unexpected error occurred.");
}

function problemBody(error: Problem, instance: string, traceId: string) {
  return {
    type: `${problemType}${error.code}`, title: STATUS_CODES[error.status],
    status: error.status, detail: error.message, instance, traceId,
  };
}

export async function dispatch(request: NextRequest): Promise<Response> {
  const pathname = request.nextUrl.pathname;
  const path = pathname.slice(apiPrefix.length + 1);
  let segments: string[];
  try {
    segments = path.split("/").map(decodeURIComponent);
  } catch {
    return Response.json({ status: 400, title: "Invalid path" }, { status: 400 });
  }
  const match = matchRoute(request.method, segments);
  if (!match) {
    return Response.json({
      type: `${problemType}not-found`, status: 404, title: "Not Found",
      detail: "API operation could not be found.",
    }, { status: 404, headers: { "Content-Type": "application/problem+json", "Cache-Control": "private, no-store" } });
  }

  const { route, params } = match;
  const health = route.path === "/health";
  try {
    return await withDatabase(async db => {
      const context = makeContext(request, db, params);
      try {
        if (!health) await authorize(context, route);
        const response = await route.handler(context);
        return context.finalize(response instanceof Response ? response : context.respond(response));
      } catch (error) {
        const problem = problemFor(error, health);
        if (problem.status >= 500 && !(error instanceof Problem)) {
          console.error("Forge API request failed", { traceId: context.traceId, route: route.path, sqlState: sqlState(error) });
        }
        context.headers.set("Content-Type", "application/problem+json; charset=utf-8");
        return context.finalize(context.respond(problemBody(problem, pathname, context.traceId), problem.status));
      }
    });
  } catch (error) {
    const traceId = randomUUID();
    console.error("Forge database connection failed", { traceId, route: route.path, sqlState: sqlState(error) });
    const problem = new Problem(503, "service-unavailable", health ? "Database connectivity check failed." : "Forge is temporarily unavailable.");
    return Response.json(problemBody(problem, pathname, traceId), {
      status: problem.status,
      headers: { "Content-Type": "application/problem+json", "Cache-Control": "private, no-store", "X-Correlation-ID": traceId },
    });
  }
}
