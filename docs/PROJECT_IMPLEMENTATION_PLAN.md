# Forge — Project Implementation Plan

> Current deployment and server architecture are documented in the [architecture](ARCHITECTURE.md) and [deployment guide](SUPABASE_CLOUDFLARE.md). The implementation references below describe the original project baseline.

- **Source Specification:** [docsFORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docsFORGE_SPEC.md) (v1.4, 30 November 2026)
- **Companion Deliverables:**
  - [REQUIREMENT_TRACEABILITY_MATRIX.md](file:///d:/AI_Projects/Forge-Project/REQUIREMENT_TRACEABILITY_MATRIX.md)
  - [TECHNICAL_RISK_REGISTER.md](file:///d:/AI_Projects/Forge-Project/TECHNICAL_RISK_REGISTER.md)
- **Prepared:** 30 November 2026
- **Status:** Planning complete — **awaiting explicit user approval before writing any application code or scaffolding files.**

---

## 1. Executive Summary & Workspace Baseline

### 1.1 Document & Repository Inspection
- **Specification Read Completely:** All **2,809 lines** (239,306 bytes) of [docsFORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docsFORGE_SPEC.md) were read in full.
- **Unified Two-Part Structure:** Although the initial prompt referenced two separate documents, the workspace currently contains only [docsFORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docsFORGE_SPEC.md) at the root (`D:\AI_Projects\Forge-Project\`). Inside, it explicitly unifies both governing documents into a single source of truth (`L11–L15`):
  - **Part 1 (`A1`–`A34`):** Architecture and implementation contract (*how* Forge is built).
  - **Part 2 (`0`–`22`, Appendices `A`–`F`):** Product specification (*what* Forge does).
- **Specification Scope Verified:**
  - **83** Functional Requirements (`FR-ACC-01` .. `FR-WRK-01`)
  - **34** Business Policy Decisions (`D-01` .. `D-34`)
  - **7** Engineering Defaults (`OV-01` .. `OV-07`)
  - **145** Acceptance Tests (`AC-001` .. `AC-145`: M1=6, M2=100, M3=36, M4=3)
  - **39** Canonical UI Routes (`Section 9.1`), **106** documented API endpoints (`Section 8.2`), and **43** documented database entities (`Section 6.2`).

### 1.2 Observed Host Environment Audit

| Prerequisite (`A26.1` / `OV-*`) | Required by Spec | Observed on Current Host | Status |
|---|---|---|---|
| Node.js LTS (`OV-03`) | Node.js 24 LTS (`.nvmrc` & `package.json` `engines`) | `v26.13.1` (`C:\Program Files\nodejs\node.exe`) | **Version Mismatch** |
| npm | Matching Node 24 LTS | `11.20.0` via `npm.cmd` (`npm.ps1` blocked by PS ExecutionPolicy) | **Restricted in PS** |
| .NET 10 SDK (`OV-04`) | .NET 10 SDK (`global.json`) | Not found in PATH or `C:\Program Files\dotnet\` | **Missing (Blocker)** |
| Docker + Compose | Docker Engine / Desktop | Not found in PATH or `C:\Program Files\Docker\` (`wsl.exe` present) | **Missing (Blocker)** |
| PostgreSQL 18 | PostgreSQL 18 + `btree_gist` | Not found in PATH or `C:\Program Files\PostgreSQL` | **Missing (Blocker)** |
| Git | Git CLI | Not found in PATH or `C:\Program Files\Git\` | **Missing (Blocker)** |

---

## 2. Architecture Verification Against Complete Specification

### 2.1 Does the Part 1 Architecture Support the Complete Part 2 Specification?

**Yes — with targeted schema/API contract closures prior to M2/M3/M4 coding.**
The Part 1 architecture (**Next.js 16 App Router + TypeScript + Tailwind 4/shadcn** behind a **single-origin HTTPS reverse proxy**, calling an authoritative **ASP.NET Core 10 Clean Architecture Web API** backed by **PostgreSQL 18** with dual DB roles) is structurally sound for 100% of Part 2's functional and non-functional requirements:

| Architectural Capability | Specification Requirement | Assessment | Required Guardrail |
|---|---|---|---|
| **Single Authority & SSR Safety** | `A2.3`, `A3.1`, `A3.6`, `F.2 #4–#8` | **Supported** | Next.js Server Components perform **read-only**, `no-store` fetches forwarding only the session cookie to `FORGE_INTERNAL_API_BASE_URL`; zero Server Actions for business writes; all mutations go from Client Components -> `/api/v1/*`. |
| **CSRF & Session Security** | `A6.1`–`A6.2`, `AC-126`, `AC-131`, `AC-132` | **Supported** | Browser Client Components call `GET /api/v1/session` directly through `/api/*` so `HttpOnly` antiforgery cookie reaches the browser and `csrfToken` stays in JS memory (never passed through RSC props). DataProtection keys persisted in PostgreSQL. |
| **Financial & Ledger Immutability** | `A8.1`–`A8.3`, `Sec 10.4`, `AC-019`, `AC-123`, `AC-136`–`138` | **Supported** | PostgreSQL `forge_app` role restricted to `SELECT, INSERT` on all 10 append-only tables; `bigint` minor units everywhere; deterministic `SELECT ... FOR UPDATE` ordering (`Branch/Seq -> Member/Membership -> Payment -> Invoice -> Dependent`); enforce `payment.currency == invoice.currency`. |
| **Temporal & Lifecycle Integrity** | `A8.4`, `Sec 10.6`–`10.7`, `AC-041`, `AC-121`, `AC-133`–`135` | **Supported** | IANA `branches.time_zone` -> `gym_day` (`date`) vs UTC `timestamptz`; `btree_gist` exclusion constraints; PostgreSQL advisory locks + `job_checkpoints`/`job_runs` + bounded per-member command-side catch-up. |
| **RBAC, Branch Scope & Health Privacy** | `A7`, `Sec 3.2`, `D-24`, `AC-031`, `AC-034`, `AC-107`–`109`, `AC-129` | **Supported** | Fail-closed endpoint policy metadata check (`AC-034`), mandatory `branch_id` data-access filter returning `404` on out-of-scope IDs, consent check + metadata-only `AuditMetadataSanitizer`. |
| **Offline PWA & Demo Isolation** | `A5`, `Sec 14`, `AC-049`, `AC-050` | **Supported** | Build-time static-shell `public/sw.js` (zero API/RSC caching) + `NEXT_PUBLIC_FORGE_MODE=demo` isolated adapter under `client/src/demo/`. |
| **Planning Scale Performance** | `A10.1`–`A10.2`, `AC-130` | **Supported** | 5k members / 550k attendance rows well within single-node PostgreSQL 18 capacity using `pg_trgm` GIN + composite indexes, keyset cursor pagination (`<= 100`), and SQL aggregates. |

### 2.2 Required Pre-Coding Gap Closures (Schema, API, Business Rules)
Before writing implementation code in M2–M4, the following gaps identified in [REQUIREMENT_TRACEABILITY_MATRIX.md](file:///d:/AI_Projects/Forge-Project/REQUIREMENT_TRACEABILITY_MATRIX.md#L223-L250) and [TECHNICAL_RISK_REGISTER.md](file:///d:/AI_Projects/Forge-Project/TECHNICAL_RISK_REGISTER.md#L15-L27) must be closed in `docs/DECISIONS.md` and `docs/FEATURES/<feature>.md` (`A34.1`):

1. **7 Additional Database Entities:** `member_sequences`, `setup_tokens`, `import_previews`, `export_artifacts`, `mfa_credentials` + `mfa_recovery_codes` (M4), `legal_holds` + `data_subject_requests` (Sec 11.9), and `data_protection_keys`.
2. **12+ Missing API Endpoints & 6 Incomplete DTOs:** Add detail `GET` endpoints (`/payments/{id}`, `/trainers/{id}`, `/leads/{id}`, `/classes/{id}`, `/plans/{id}`), `POST .../follow-ups/{id}/close` (`AC-069`), `GET /members/{id}/consents`, `PATCH /inventory/{id}`, `PATCH /workout-plans/{id}/versions/{versionId}`, standalone `/workout-plans` & `/assessments` list endpoints, `deletion-requests/{id}/reject`, `GET /exports/{id}` (15-min download), M4 MFA endpoints, `memberId` option on `POST /enrollments`, and explicit DTOs for `POST /invoices`, `POST /invoices/{id}/void`, `POST /auth/change-password`, `POST/PATCH /users`, `PATCH /settings`, and per-report filter allowlists.
3. **5 Rule Resolutions:**
   - Confirm Section 10.2 wins over Section 6.3 (`cancelled` memberships cannot be renewed; re-enroll via `POST /enrollments` with `memberId`).
   - Scrub linked `users` (disable + clear/anonymize email + revoke sessions) and converted `leads` (`converted_member_id`) during `POST /members/{id}/anonymize` (`TR-SPEC-03`).
   - Clarify `cancel_effective_date` off-by-one boundary (`TR-SPEC-05`) and cancel-vs-existing-freeze behavior (`TR-SPEC-06`).
   - Clarify `D-19` trial-class booking semantics (`leads.trial_at` CRM appointment vs `bookings` seat reservation) before M3 (`TR-SPEC-02`).
   - Confirm whether `D-25` retention covers `workout_plan_versions` in addition to `assessments` (scrubbing `measures`/`notes` on delete) before M3 (`TR-SPEC-04`).

---

## 3. Target Repository Layout & Module Dependencies

### 3.1 Canonical Layout (`Part 1 section A26.2`)

```text
forge/
├── package.json / package-lock.json / .nvmrc (Node 24 LTS) / global.json (.NET 10 SDK)
├── .env.example (placeholders only) / README.md
├── client/                         # Next.js 16 App Router + React 19 + TS strict
│   ├── src/
│   │   ├── app/                    # Routes (39 canonical routes), layouts, loading/error/not-found, BFF health passthrough
│   │   ├── features/               # Feature UI + feature-level query/mutation hooks (members, attendance, classes, billing, etc.)
│   │   ├── components/             # Forge-owned shadcn/ui + Radix primitives, AppShell, DataTable, StatCard, StatusBadge, ConfirmDialog
│   │   ├── lib/
│   │   │   ├── api/                # OpenAPI-generated types + typed fetch wrapper (CSRF header, Idempotency-Key, ETag If-Match, RFC 7807)
│   │   │   ├── data/               # Mode switch (demo vs server), server-only RSC read helpers (`no-store`)
│   │   │   ├── auth/               # Client session context (in-memory csrfToken), permission display helpers
│   │   │   └── validation/         # Zod UX-validation schemas
│   │   ├── demo/                   # Isolated in-browser demo fixtures & state store (NEXT_PUBLIC_FORGE_MODE=demo)
│   │   └── styles/                 # Tailwind CSS 4 entry + A24.1 WCAG AA design tokens
│   ├── public/                     # Web app manifest, icons (192, 512, maskable, apple-touch), sw.js
│   └── e2e/                        # Playwright E2E + @axe-core/playwright accessibility suite
├── server/
│   ├── Forge.sln
│   ├── Forge.Domain/               # Pure entities, value objects (MoneyMinor, GymDay, E164Phone), state machines, domain invariants (NO I/O)
│   ├── Forge.Application/          # Command/Query handlers, transaction interfaces, RBAC/branch policies, DTOs, validators, OpenAPI metadata
│   ├── Forge.Infrastructure/       # EF Core 10 + Npgsql, PostgreSQL migrations, FOR UPDATE lock helpers, NodaTime IANA clock, Argon2/PBKDF2, CsvHelper, background workers
│   ├── Forge.Api/                  # Minimal APIs / Controllers, IAntiforgery, Session Auth middleware, Rate limiting, RFC 7807 ProblemDetails, OpenTelemetry, Health
│   └── tests/
│       ├── Forge.Domain.Tests/     # xUnit pure domain/math/state machine tests
│       ├── Forge.Api.Tests/        # WebApplicationFactory + Testcontainers API, RBAC, CSRF, branch, DTO contract tests
│       └── Forge.Database.Tests/   # Raw PG18 migrations, forge_app privilege checks, btree_gist, concurrent race tests
├── deploy/                         # docker-compose.yml, proxy/ (Caddy/nginx), test/docker-compose.test.yml
├── scripts/                        # DB dual-role init, synthetic planning-volume seeder, encrypted backup/restore + tombstone replay
└── docs/                           # FORGE_SPEC.md, ARCHITECTURE.md, DECISIONS.md, ACCEPTANCE.md, STATUS.md, RUNBOOK.md, FEATURES/
```

### 3.2 Module Dependency Graph

```mermaid
flowchart TB
  subgraph Client["client/ (Next.js 16 App Router)"]
    App["app/ (39 Routes + Layouts)"]
    Features["features/ (Domain UI Modules)"]
    Components["components/ (shadcn/Radix + Shared UI)"]
    LibData["lib/data/ (Server/Demo Adapter)"]
    LibApi["lib/api/ (OpenAPI Types + Fetch Transport)"]
    LibAuth["lib/auth/ (Session & In-Memory CSRF)"]
    LibVal["lib/validation/ (Zod Schemas)"]
    Demo["demo/ (Isolated Fixtures)"]
    App --> Features
    App --> Components
    Features --> Components
    Features --> LibData
    Features --> LibVal
    LibData --> LibApi
    LibData --> Demo
    LibApi --> LibAuth
  end

  subgraph Proxy["deploy/proxy/ (Single Origin HTTPS)"]
    RevProxy["Caddy / nginx (/ -> :3000, /api/* -> :5000)"]
  end

  subgraph Server["server/ (ASP.NET Core 10)"]
    Api["Forge.Api (Endpoints, Auth, CSRF, Rate Limit, OTel)"]
    Application["Forge.Application (Use Cases, Policies, DTOs, Tx)"]
    Domain["Forge.Domain (State Machines, Ledger Math, Invariants)"]
    Infra["Forge.Infrastructure (EF Core 10, Npgsql, Jobs, Locks)"]
    Api --> Application
    Api --> Infra
    Application --> Domain
    Infra --> Application
    Infra --> Domain
  end

  PG["PostgreSQL 18 (forge_migrator / forge_app + btree_gist + pg_trgm)"]

  Client -->|HTTPS| RevProxy
  RevProxy -->|RSC Read-Only no-store| Api
  RevProxy -->|/api/* Commands & Reads| Api
  Infra --> PG
```

### 3.3 Core Module Dependency Matrix

| Module | Depends On | Milestone Introduced | Key Responsibilities |
|---|---|---|---|
| `Forge.Domain` | None (pure C# + optional NodaTime value types) | M0 / M2 | Money minor-unit math, `GymDay` rules, Membership/Freeze/Lead/Invoice state machines, Refund de-allocation arithmetic, E.164 normalization contract |
| `Forge.Application` | `Forge.Domain` | M0 / M2 | Command/query handlers, `IBranchContext`, authorization policy definitions, `IIdempotencyStore`, `IAuditSanitizer`, OpenAPI DTOs |
| `Forge.Infrastructure` | `Forge.Application`, `Forge.Domain` | M0 / M2 | EF Core 10 `DbContext`, migrations + raw `btree_gist`/index SQL, `SELECT ... FOR UPDATE` lock repository, `libphonenumber-csharp`, `CsvHelper`, background lifecycle/retention/reconciliation jobs |
| `Forge.Api` | `Forge.Application`, `Forge.Infrastructure` | M0 / M2 | Session cookie auth middleware, `IAntiforgery` `/session` endpoint, `must_change_password` gate, IP rate limiter, `If-Match`/`Idempotency-Key` filters, RFC 7807 ProblemDetails, OpenAPI + OTel |
| `client/src/lib/*` | Backend OpenAPI snapshot | M0 | Typed fetch client (`X-CSRF-TOKEN`, `Idempotency-Key`, `If-Match`), `no-store` server fetch wrapper, mode switcher (`demo` vs `server`), Zod form schemas |
| `client/src/components` | `styles/` (Tailwind 4 + A24.1 tokens) | M0 / M1 | AppShell (desktop sidebar + 390px mobile bottom bar/drawer), DataTable (TanStack Table), StatCard (period/unit/source/limitations), StatusBadge (icon+text), ConfirmDialog (exact amount/count) |
| `client/src/demo` | `lib/data` contracts | M1 | Self-contained 12-member / 2-trainer / 3-plan / 1-week class fixture store + Reset Demo + zero-network write guard |
| `client/src/features/*` | `components/`, `lib/*` | M1 (UI), M2/M3 (Server) | Per-feature screens matching the 39 canonical routes |
| `deploy/` & `scripts/` | Built `client/` & `server/` | M0 (test), M4 (prod) | Testcontainers / disposable Compose (`OV-02`), Caddy/nginx HTTPS config, planning-volume seeder, encrypted backup + WAL/PITR tombstone replay |

---

## 4. Recommended Modern, Stable Technology Refinements

Aligned strictly with **Part 1 `A3.7`** and **Appendix `F.3`** (no premature microservices, Redis, Kafka, or Kubernetes):

| Area | Spec Baseline (`A2.1` / `F.3`) | Recommended Stable Choice | Justification |
|---|---|---|---|
| **OpenAPI Generation & TS Client** | OpenAPI-generated TS types/client (`A2.1`, `8.3.5`) | **`Microsoft.AspNetCore.OpenApi` (.NET 10 built-in)** + **`Scalar.AspNetCore`** (dev UI) + **`openapi-typescript`** + **`openapi-fetch`** | Uses native .NET 10 OpenAPI support without Swashbuckle maintenance lag; `openapi-fetch` provides zero-runtime-bloat type-safe requests and easy custom header injection (`X-CSRF-TOKEN`, `If-Match`, `Idempotency-Key`). |
| **Time Zones & Calendar Math** | IANA `branches.time_zone`, UTC `timestamptz`, `date` `gym_day` (`A8.4`, `10.7 #10`) | **`NodaTime`** + **`Npgsql.NodaTime`** | Eliminates accidental `DateTime.Kind` / local-server-clock bugs by separating `Instant` (UTC) from `LocalDate` (`gym_day`) and `DateTimeZone` (IANA) at the C# type system and EF Core level. |
| **Service Worker (PWA)** | Serwist only after compatibility spike, else minimal standards-based SW (`A2.1`, `F.3`) | **Minimal standards-based `public/sw.js`** with build-generated precache manifest | Avoids Next.js 16 Turbopack/webpack plugin conflicts and guarantees absolute exclusion of `/api/*`, RSC (`_rsc`), and authenticated HTML routes (`A5.2`, `AC-049`). |
| **Reverse Proxy (M4)** | Caddy or nginx (`A2.1`, `A4.1`) | **Caddy 2** (pinned digest) | Automatic TLS/HTTPS renewal, clean single-origin routing (`/` -> Next.js, `/api/*` -> ASP.NET Core), native security headers (`CSP`, `HSTS`, `X-Frame-Options`), minimal config drift. |
| **Password Hashing & Breach Check** | Argon2id or Identity PBKDF2 recorded in `DECISIONS.md` (`A6.3`, `D-21`) | Benchmark **`Isopoh.Cryptography.Argon2`** vs **`Microsoft.AspNetCore.Identity.PasswordHasher` (PBKDF2-SHA512)** + **embedded offline top-100k breached list** | Avoids native library/runtime surprises and external HIBP network failures in isolated tests while meeting `D-21` and 100-concurrent-session performance targets (`A10.1`). |
| **Phone Normalization & CSV** | E.164 (`D-34`, `FR-MEM-02`), 5 MiB CSV streaming (`11.4`, `AC-145`) | **`libphonenumber-csharp`** (server) + **`libphonenumber-js/min`** (UX preview); **`CsvHelper`** (server streaming) | Authoritative Google libphonenumber rules handle international and default-country normalization consistently; `CsvHelper` supports streaming row-numbered validation (`AC-105`, `AC-145`). |
| **Search Indexing & Testing** | ≤ 300 ms search on 5k members (`A10.2`, `AC-130`); Testcontainers (`A9.2`) | PostgreSQL **`pg_trgm` GIN indexes** + **`Testcontainers.PostgreSql`** + **`Bogus`** (synthetic planning dataset) + **`@axe-core/playwright`** + **`k6`** | `pg_trgm` accelerates `ILIKE` partial name/email/phone queries to sub-10ms at 5k–50k rows; `axe-core` automates WCAG 2.2 AA (`AC-141`); `k6` cleanly tests `AC-130` p95 targets. |
| **Observability** | OpenTelemetry-compatible traces/metrics + structured JSON logs (`A11`, `F.2 #12`) | **`OpenTelemetry.Extensions.Hosting` + `Serilog` (or structured `ILogger` JSON)** with PII-redacting destructuring policy | Propagates W3C `traceparent` / `traceId` from Next.js SSR/fetch -> ASP.NET Core -> Npgsql diagnostics and RFC 7807 `traceId` without ever logging PII. |

---

## 5. Detailed Milestone-by-Milestone Roadmap (M0 → M5)

Every milestone obeys the **Part 1 `A28` Exit Rule** and **Part 2 `Section 17` Order**: **no next milestone starts until all assigned `AC-` tests and `A28` gates pass with fresh evidence in `docs/STATUS.md`.**

### Phase 0: Pre-M0 Environment & Owner Decision Preparation
- **Actions:**
  1. Install `.NET 10 SDK`, `Node.js 24 LTS`, `Docker Desktop`, `PostgreSQL 18` (client/server), and `Git` (`TR-ENV-01`, `TR-ENV-02`).
  2. Obtain Owner review of Section 5 `D-01`..`D-34` defaults (or confirm default usage for `DECISIONS.md`) and close critical Pre-M2 spec ambiguities (`TR-SPEC-01`, `TR-SPEC-03`, `TR-SPEC-05`, `TR-SPEC-06`).
  3. Confirm `OV-01`, `OV-03`, `OV-04`, `OV-05`, `OV-07`.

---

### Milestone M0 — Foundation (`0` Assigned `AC-` Tests; Architecture Gate Mandatory)
- **Objective:** Establish the verified skeleton, CI pipeline, dual-role PostgreSQL baseline, CSRF/auth skeleton, and Next.js 16 App Router shell.
- **Deliverables:**
  1. Exact `A26.2` folder hierarchy (`client/`, `server/`, `deploy/`, `scripts/`, `docs/`), pinned `.nvmrc`, `global.json`, `package-lock.json`, `.env.example`, `README.md`, `docs/FORGE_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/STATUS.md`, `docs/ACCEPTANCE.md`.
  2. `deploy/test/docker-compose.test.yml` + role-provisioning SQL (`forge_migrator` vs `forge_app`) + initial EF Core migration enabling `btree_gist` & `pg_trgm`.
  3. `Forge.Api` skeleton: `/api/v1/health`, `/api/v1/session` (`IAntiforgery` bootstrap), RFC 7807 ProblemDetails, OpenTelemetry `traceId`, OpenAPI generation snapshot check.
  4. `client/` skeleton: Tailwind CSS 4 + `A24.1` tokens, local Inter font, Forge-owned `shadcn/ui` base components, AppShell, `/offline`, `/403`, `/404`, typed OpenAPI client + demo/server data switch (`OV-05`).
  5. CI workflow: lint, TypeScript `strict` check, `dotnet build`, unit tests, Next.js production build, `NEXT_PUBLIC_*` secret scan, OpenAPI drift check.
- **Exit Gate (`A28`):** Clean clone builds; CI passes; `/api/v1/health` succeeds with `forge_app`; `OV-01`/`03`/`04`/`05`/`07` recorded in `docs/DECISIONS.md`.

---

### Milestone M1 — Demo Mode (`6` Assigned `AC-` Tests: `AC-043`–`AC-047`, `AC-050`)
- **Objective:** Deliver all core staff workflows running cleanly in browser-only Demo mode (`NEXT_PUBLIC_FORGE_MODE=demo`) with zero server writes.
- **Deliverables:**
  1. Isolated fixture store (`client/src/demo/`): ~12 members across all derived states (`active`, `frozen`, `scheduled`, `expired`, `none`), 2 trainers, 3 plans, 1-week classes with waitlist, open/partial/paid/overdue invoices, manual payments, check-ins, and `Reset demo` action.
  2. Persistent banner: `"Demo — fictional data. Nothing here is saved to a real system."` + simulated payment disclaimer (`"Demo payment — not a real transaction"`).
  3. Core UI routes wired to demo adapter: `/overview`, `/members`, `/members/new`, `/members/:id`, `/members/:id/history`, `/enroll`, `/attendance`, `/classes`, `/classes/new`, `/classes/:id`, `/renewals` (preview), `/billing`, `/billing/invoices/:id`, `/billing/payments/:id`, `/plans`, `/trainers`, `/trainers/:id`, plus responsive mobile bottom nav (`390 px`) and route-backed drawers (`AC-045`).
  4. Explicit loading, empty, error-with-retry, and permission-denied UI states.
- **Exit Gate (`A28`):** All 6 M1 Playwright/Vitest tests (`AC-043`–`AC-047`, `AC-050`) pass; zero network writes to `/api/*` in demo; zero secrets in Next.js client bundle (`F.2 #1–#3`).

---

### Milestone M2 — Server Core (`100` Assigned `AC-` Tests)
Built strictly in six internal tracks with `A34.1` feature contracts and `A34.2` schema/financial/lifecycle/API review gates before each track:

- **Track 2A — Auth, First-Run Setup, Accounts, Sessions & Cross-Cutting Security:**
  - Entities: `branches`, `users`, `user_branches`, `sessions`, `setup_tokens`, `audit_events`, `idempotency_records`, `settings`, `data_protection_keys`.
  - Features: `FR-SET-01`–`03`, `FR-ACC-01`–`08`, `FR-BRN-01`, `IAntiforgery` rotation (`AC-131`), session fixation & privilege rotation (`AC-132`), IP login rate limiting (`AC-127`), lockout (`D-22`), `must_change_password` gate (`AC-056`), automated endpoint auth-policy audit (`AC-034`), `If-Match` & `Idempotency-Key` middleware (`AC-124`, `AC-125`).
- **Track 2B — Members, Trainers & Plans:**
  - Entities: `members`, `member_sequences`, `deletion_requests`, `privacy_action_tombstones`, `trainers`, `trainer_availability`, `trainer_assignments`, `plans`, `plan_versions`.
  - Features: `FR-MEM-01`–`06` (E.164 normalization `D-34`, duplicate phone override, anonymization scrubbing `members` + linked `users`/`leads`, Owner JSON/CSV export with formula escaping + audit), `FR-TRN-01`–`02` (`btree_gist` availability overlap), `FR-PLN-01`–`02` (immutable `plan_versions`).
- **Track 2C — Enrollment, Membership Lifecycle, Freeze/Cancel/Renewal & Recovery Worker:**
  - Entities: `memberships`, `membership_events` (append-only), `freezes`, `job_checkpoints`, `job_runs`.
  - Features: `FR-ENR-01`–`03`, `FR-REN-02`, `FR-REN-04`, `FR-REN-05`, `FR-FRZ-01`–`03`, `FR-CAN-01`–`02`, `btree_gist` membership non-overlap, daily `00:05` advisory-locked worker + deterministic catch-up (`10.7`) + bounded command-side per-member reconciliation (`AC-121`, `AC-133`–`135`).
- **Track 2D — Invoices, Sequential Numbering, Manual Payments, Signed Allocations & Owner Refunds:**
  - Entities: `invoice_sequences`, `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `refunds` (last 3 append-only).
  - Features: `FR-INV-01`–`03`, `FR-PAY-01`–`06`, deterministic `FOR UPDATE` lock ordering, exact excess deallocation math (`Sec 10.4`), repeated partial refunds (`AC-136`–`138`), invoice voids (`AC-123`), `forge_app` DB immutability tests (`AC-019`).
- **Track 2E — Check-in, Classes, Bookings & FIFO Waitlist:**
  - Entities: `attendance` (append-only), `classes`, `bookings`.
  - Features: `FR-CHK-01`–`05` (`gym_day` boundary `AC-041`, 60-min `FOR UPDATE` dedup `AC-014`, Owner/Manager override `AC-015`), `FR-CLS-01`–`02` (`btree_gist` trainer overlap `AC-077`), `FR-BKG-01`–`06` (14-day window, 2h `late_cancel`, FIFO waitlist with eligibility skip tracking `AC-112`).
- **Track 2F — Overview Server Integration, OpenAPI Contract Suite & Static-Shell PWA:**
  - Server-side `/overview`, `/accounts`, `/settings`, `/audit` UI wiring; OpenAPI committed snapshot + `AC-139` DTO fuzz/contract suite + `AC-140` cursor pagination tests; standards-based `sw.js` + `AC-048` keyboard E2E + `AC-049` offline test + SSR no-store isolation tests (`F.2 #4–#9`).
- **Exit Gate (`A28`):** Clean migration applies as `forge_migrator`; runtime executes strictly as `forge_app`; **all 100 M2 `AC-` tests pass** against disposable PG 18 (`OV-02`); regression `AC-043`, `AC-047` pass on all M2 routes.

---

### Milestone M3 — Operations & Growth (`36` Assigned `AC-` Tests)
*(Prerequisite: Obtain legal/Owner sign-off on `D-25` health-data retention policy before closing M3.)*

- **Track 3A — Leads & Renewal Follow-ups:**
  - Entities: `leads`, `lead_activities` (append-only), `renewal_follow_ups`.
  - Features: `FR-LED-01`–`04`, `FR-REN-01`, `FR-REN-03` (including follow-up close endpoint `AC-069`), atomic lead conversion (`AC-011`, `AC-091`), funnel reconciliation (`AC-092`).
- **Track 3B — Workouts, Consent-Gated Assessments & Retention:**
  - Entities: `workout_plans`, `workout_plan_versions`, `consents`, `assessments`, `legal_holds`, `data_subject_requests`.
  - Features: `FR-WRK-01` (immutable published versions), `FR-ASM-01`–`03` (strict `D-24` assigned-trainer/member `404` isolation, immediate consent withdrawal hiding `AC-129`, non-medical disclaimer `AC-098`), `FR-RET-01` (retention job + `/retention` Owner confirmation `AC-116`, `AC-142` tombstone replay unit/snapshot test).
- **Track 3C — Expenses, Inventory, Assets, Maintenance & Announcements:**
  - Entities: `expenses` (append-only reversals `reverses_expense_id`), `inventory_items`, `inventory_movements` (append-only), `assets`, `maintenance_tasks`, `announcements`.
  - Features: `FR-EXP-01` (`AC-093`), `FR-STK-01` (`FOR UPDATE` non-negative stock `AC-036`, `AC-037`, `AC-084`), `FR-AST-01`, `FR-MNT-01`, `FR-ANN-01`.
- **Track 3D — Insights, Reports, Exports, CSV Import, Reconciliation & Portals:**
  - Entities: `reconciliation_incidents`, `import_previews`, `export_artifacts`.
  - Features: `FR-INS-01`–`02` (Recharts dashboards + rule-based attention list `AC-042`, `AC-102`), `FR-RPT-01`–`03` (7 reconcilable reports, short-lived export links, CSV formula escaping, audited exports `AC-039`, `AC-040`, `AC-119`), `FR-IMP-01`–`04` (`AC-051`, `AC-052`, `AC-105`, `AC-106`, `AC-145`), nightly reconciliation worker + `/admin/reconciliation`, `FR-PRT-01`–`03` (`/portal` Member/Trainer views `AC-103`, `AC-104`).
- **Full-Screen UI & Accessibility Sweep:** Complete `AC-141` (`390/768/1280 px`, 200% zoom, keyboard-only, axe-core WCAG 2.2 AA, exact destructive confirmations, URL state).
- **Exit Gate (`A28`):** **All 36 M3 `AC-` tests pass**; reports match raw SQL (`AC-039`); zero PII in `audit_events` (`AC-129`); `D-25` approved.

---

### Milestone M4 — Production Readiness (`3` Assigned `AC-` Tests: `AC-130`, `AC-143`, `AC-144`)
- **Objective:** Harden Forge for real-member production deployment and pass operational resilience rehearsals.
- **Deliverables:**
  1. **Owner MFA (`mfa_credentials`, `mfa_recovery_codes`):** TOTP enrollment, step-up challenge on `/login`, single-use recovery codes, session rotation (`AC-132` re-verified).
  2. **Production Container & HTTPS Reverse Proxy (`deploy/`):** Multi-stage pinned container images (by immutable digest), Caddy 2 HTTPS reverse proxy with verified strict CSP (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`) + HSTS, `ForwardedHeaders` configured (`AC-127`), production Next.js build verified behind proxy (`F.2 #9`).
  3. **Observability & Alerting:** OpenTelemetry traces/metrics across Next.js -> `Forge.Api` -> PG 18 (`F.2 #12`), latency/error/pool/job-lag/backup-age/reconciliation alerts.
  4. **Planning-Dataset Load Test (`AC-130`):** Seed `A10.1` dataset (`5,000` members, `550,000` attendance rows, `15,000` invoices, `20,000` payments/allocations, `20,000` bookings, `500` users, `100` concurrent peak sessions) and verify approved `A10.2` (`OV-06`) p95 targets on documented reference hardware.
  5. **Backup, WAL/PITR & Failure Drills (`AC-142` full backup verification, `AC-143`, `AC-144`):** Automated off-host encrypted backup + versioned key recovery + post-backup `privacy_action_tombstones` replay before opening traffic; DB credential/protection-key rotation + mid-transaction DB interruption fault injection; migration rollback rehearsal.
  6. **Documentation & Sign-Off:** Complete `docs/RUNBOOK.md` (`Sec 18.7` #1–#10), close web security review, and obtain Owner signature on `Section 18.4` Go-Live Checklist and `Appendix A`.
- **Exit Gate (`A28`):** `AC-130`, `AC-143`, `AC-144` pass; restore rehearsal logged; security findings resolved/accepted; Go-Live Checklist signed.

---

### Milestone M5 — Optional Extensions (Disconnected & Out of Scope Through M4)
Each M5 item remains **`disconnected`** / **`future`** until separately approved with its own ADR, schema migrations, consent/webhook security model, disable switch, and tests:
- Payment gateway (`Not connected`), SMS/WhatsApp/email reminders (`Not connected`, `D-27`), email self-service password reset, biometric/door access devices (`Not connected`, `D-32`), accounting export (`Not connected`), member self-booking (`D-26`), credit-based PT plans (`D-30`), public booking/marketing pages, document storage, commissions/referrals, multi-branch consolidated operations, forecasting/AI (`D-33`), native mobile apps, public third-party API.

---

## 6. Decisions Required Before Starting Implementation

Per **Part 1 `A29`**, **Part 1 `A34`**, and **Part 2 `Section 5`**, please review and approve:

1. **Environment Readiness (`TR-ENV-01`, `TR-ENV-02`):** Confirm whether we will provision `.NET 10 SDK`, `Node.js 24 LTS`, `Docker`, `PostgreSQL 18`, and `Git` on this host (or target a devcontainer/WSL 2 workspace).
2. **File Layout Clarification (`TR-ENV-03`):** Confirm relocating/copying `docsFORGE_SPEC.md` into `docs/FORGE_SPEC.md` when scaffolding the `A26.2` repository layout in M0 (keeping the original untouched until you approve).
3. **Engineering Defaults (`OV-01`–`OV-07`) & Tech Refinements (Section 4):** Confirm local ports (`3000`/`5000`), `NodaTime`, `.NET 10 OpenAPI + Scalar + openapi-typescript`, standards-based `sw.js`, `pg_trgm`, `Caddy 2`, and `PBKDF2-SHA512` vs `Argon2id` choice for `docs/DECISIONS.md`.
4. **Business Policy Defaults (`D-01`–`D-34`):** Confirm whether to proceed using the listed `DEFAULT` values in `docs/DECISIONS.md` until you sign Appendix A, and confirm the **5 rule resolutions** in Section 2.2 (existing-member enrollment, anonymization of linked `users`/`leads`, `cancel_effective_date` boundary, `D-19` trial-class booking model, and `D-25` workout retention scope).

> [!IMPORTANT]
> **Implementation Hold:** No source code, migrations, scaffolding, or specification edits have been created. Please confirm your approval of this plan (starting with **Pre-M0 / M0 Foundation**) before implementation begins.
