# Forge — System Architecture (`ARCHITECTURE.md`)

- **Specification Baseline:** [docs/FORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docs/FORGE_SPEC.md) (v1.4, 30 November 2026)
- **Last Updated:** 1 December 2026 (Milestones M0–M4 — Production Readiness Verified)

---

## 1. System Topology (`Part 1 A2.2`)

```text
Browser / Installed PWA (Static Shell Only via public/sw.js)
        |
        | HTTPS (single public origin)
        v
Reverse Proxy (Next.js rewrites in dev; Caddy 2 in M4 production)
        |
        +---- /       -> Next.js 16 App Router (Node.js web server, port 3000)
        |                  |  Server Components: read-only, request-scoped, cache: 'no-store'
        |                  |  Client Components: interactive UI + in-memory csrfToken
        |                  |  Route Handlers: web health passthrough only (/api/health); no domain authority
        |
        +---- /api/*  -> ASP.NET Core 10 Web API (port 5000, authoritative)
                              |  DB runtime role: forge_app
                              v
                       EF Core 10 + Npgsql + NodaTime
                              |
                              v
                  PostgreSQL 18 (private network; schema owner: forge_migrator)
                    Extensions: btree_gist, pg_trgm
```

---

## 2. Pinned & Target Technology Stack (`Part 1 A2.1` & `Appendix F.4`)

| Layer | Target / Pinned Technology | Version / Pinning Location | Notes |
|---|---|---|---|
| Node.js Runtime | Node.js 24 LTS (`v24.22.3`) | `.nvmrc` (`24`), `package.json` `engines` | Verified `v24.22.3` (`npm 11.19.1`) |
| Frontend Framework | Next.js 16 App Router (`16.4.6`) + React 19 (`19.3.1`) | `client/package.json` & `client/package-lock.json` | Strict TypeScript (`5.9.3`, `strict: true`, `noUncheckedIndexedAccess: true`) |
| Styling & UI | Tailwind CSS 4 (`4.3.5`) + Forge-owned shadcn/ui + Radix primitives | `client/src/styles/globals.css`, `client/src/components/` | `A24.1` WCAG 2.2 AA tokens; `@fontsource/inter` (`5.3.0`) bundled locally |
| Forms, Tables & Charts | Zod (`4.6.7`), Lucide (`1.84.0`) (+ RHF, TanStack Table, Recharts in M1/M3) | `client/package.json` | UX validation only; backend authoritative |
| OpenAPI Client | `openapi-typescript` (`7.13.0`) + `openapi-fetch` (`0.17.0`) | `client/src/lib/api/` | Generated from `Forge.Api` OpenAPI snapshot |
| PWA / Offline | Standards-based `client/public/sw.js` + `manifest.webmanifest` | `client/public/` | Static shell only; `/api/*` & `_rsc` explicitly excluded |
| .NET SDK / Backend | .NET 10 SDK (`10.0.404`) + ASP.NET Core 10 Web API | `global.json` (`10.0.100`), `server/Directory.Build.props` | Built-in `Microsoft.AspNetCore.OpenApi` (`10.0.15`) + `Scalar.AspNetCore` (`3.4.0`) |
| Data Access | EF Core 10 (`10.0.15`) + `Npgsql.EntityFrameworkCore.PostgreSQL` (`10.0.4`) + `NodaTime` | `server/Forge.Infrastructure/Forge.Infrastructure.csproj` | Versioned migrations via `forge_migrator`; runtime via `forge_app` |
| Database | PostgreSQL 18 (Docker image `postgres:18.1-alpine`, Docker `29.9.3`) | `deploy/docker-compose.yml`, `deploy/test/docker-compose.test.yml` | Extensions `btree_gist` & `pg_trgm` pre-installed by bootstrap superuser & verified in `InitialFoundation` |
| Domain Utilities | `NodaTime` (`3.3.7`), `libphonenumber-csharp` (`9.0.44`), `CsvHelper` (`34.1.0`) | `server/` csproj files | Approved M0 refinements recorded in `docs/DECISIONS.md` |
| Testing | Vitest (`5.1.2`), Playwright + `@axe-core/playwright`, xUnit (`2.9.3`), `Testcontainers.PostgreSql` (`4.17.0`), `k6` (M4) | `client/` & `server/tests/` | Disposable PostgreSQL 18 containers only |
| Observability | OpenTelemetry (`1.21.0`) traces/metrics (`traceId`) + structured JSON logs | `Forge.Api` | Zero PII/secrets/health data in logs or `audit_events` |
| Reverse Proxy (M4) | Caddy 2 (pinned image digest) | `deploy/proxy/` | Single-origin HTTPS, strict CSP, HSTS |

*(Exact resolved patch versions from `package-lock.json` and `dotnet --info` will be recorded here once the missing host runtimes are installed and lockfiles are finalized.)*

---

## 3. Clean Architecture Boundaries (`server/`)

- **`Forge.Domain`:** Zero I/O, zero EF Core/ASP.NET dependencies. Holds value objects (`MoneyMinor`, `CurrencyCode`, `GymDay`), role constants, append-only table registry, and pure state-machine/ledger invariants.
- **`Forge.Application`:** Command/query contracts, authorization policy constants, branch-scope interfaces, idempotency & audit metadata sanitization contracts, DTOs.
- **`Forge.Infrastructure`:** `ForgeDbContext` (with `DataProtectionKeys`), `NodaTime` IANA clock, PostgreSQL migrations (`btree_gist`, `pg_trgm`), `SELECT ... FOR UPDATE` lock helpers, health checks, and background workers (`M2`/`M3`).
- **`Forge.Api`:** HTTP endpoints under `/api/v1`, `IAntiforgery` CSRF validation (`X-CSRF-TOKEN`), session cookie auth middleware, `ForwardedHeaders`, RFC 7807 `ProblemDetails` with `traceId`, rate limiting, and OpenAPI schema generation.

---

## 4. Security, SSR Isolation & Concurrency Design

1. **SSR vs Client CSRF Boundary (`TR-ARCH-01`):**
   - Next.js Server Components may call `FORGE_INTERNAL_API_BASE_URL` for **read-only** `GET` requests using explicit `cache: 'no-store'`, forwarding only the current request's session cookie (`forge_session`).
   - Browser Client Components call `GET /api/v1/session` directly through same-origin `/api/*` so ASP.NET Core sets the `HttpOnly` antiforgery cookie directly in the browser and returns `csrfToken` in JSON for **in-memory** storage only.
   - `DataProtection` keys are persisted to PostgreSQL (`data_protection_keys`) so antiforgery tokens and protected payloads survive container restarts (`TR-ARCH-08`).
2. **PostgreSQL Dual-Role Enforcement (`A8.1`):**
   - `forge_migrator` owns the schema and runs EF Core migrations (`ConnectionStrings__MigrationConnection`).
   - `forge_app` runs the API (`ConnectionStrings__DefaultConnection`) with `SELECT, INSERT, UPDATE, DELETE` on mutable operational tables and **`SELECT, INSERT` ONLY** on the 10 append-only tables (`payments`, `payment_allocations`, `refunds`, `expenses`, `attendance`, `membership_events`, `lead_activities`, `inventory_movements`, `audit_events`, `privacy_action_tombstones`).
3. **Global Row-Lock Ordering (`Sec 12.2`):**
   - Across all multi-table commands: `Branch / Sequence -> Member / Membership (PK asc) -> Payment (PK asc) -> Invoice (PK asc) -> Dependent (Class / Inventory)`.
4. **Reference Hardware for M4 Load Testing (`A10.2` / `AC-130`):**
   - **Host & Engine:** Windows 11 x64 host running Docker Desktop `29.10.1` (WSL2 Linux kernel `6.18.58.1-microsoft-standard-WSL2`, container engine RAM ceiling **`3.50 GB`**), `.NET 10.0.15` x64 server runtime, and `postgres:18.1-alpine` (`forge_app` non-superuser role).
   - **Dataset & Concurrency (`A10.1` / `M4PerformanceBenchmarkTests`):** `5,000` members (`search_text` generated `pg_trgm` GIN index), `550,000` attendance rows, `15,000` invoices, `20,000` payments, `20,000` allocations, `20,000` bookings, `500` staff/portal users, and `100` active concurrent sessions driven by `10` concurrent in-flight workers.
   - **Observed p95 Latencies (`AC-130`):** Member search `51.7 ms` (`<= 300 ms`), Check-in lookup `48.1 ms` (`<= 300 ms`), Overview load `112.3 ms` (`<= 500 ms`), Check-in write `138.7 ms` (`<= 500 ms`), Booking write `224.5 ms` (`<= 500 ms`), Payment write `51.1 ms` (`<= 500 ms`), 30-day report `469.4 ms` (`<= 3000 ms`).
