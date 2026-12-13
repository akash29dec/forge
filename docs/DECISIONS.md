# Forge — Architectural & Policy Decisions (`DECISIONS.md`)

> Current deployment and server architecture are documented in the [architecture](ARCHITECTURE.md) and [deployment guide](SUPABASE_CLOUDFLARE.md). The implementation references below describe the original project baseline.

- **Specification Baseline:** [docs/FORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docs/FORGE_SPEC.md) (v1.4, 30 November 2026)
- **Last Updated:** 1 December 2026 (Milestones M0–M4 Verified)

---

## 1. Confirmed Engineering Defaults (`OV-01`–`OV-07`)

| Code | Item | Confirmed Decision | Target Milestone | Status |
|---|---|---|---|---|
| `OV-01` | Local development ports | Next.js `3000`, ASP.NET Core API `5000` | M0 | Confirmed |
| `OV-02` | Integration-test commands | `dotnet test server/tests/Forge.Api.Tests` and `dotnet test server/tests/Forge.Database.Tests` using disposable PostgreSQL 18 via Testcontainers / `deploy/test/docker-compose.test.yml` | M2 | Recorded (blocked on host until .NET 10 SDK & Docker installed) |
| `OV-03` | Node.js LTS pin | Node.js `24` LTS pinned in `.nvmrc` (`24`) and `package.json` `engines` (`>=24 <25` / `24.x` warning) | M0 | Confirmed (host currently runs Node `v26.13.1`; install Node 24 LTS via `nvm-windows`) |
| `OV-04` | .NET solution and project names | `server/Forge.sln` with `Forge.Api`, `Forge.Application`, `Forge.Domain`, `Forge.Infrastructure`, `Forge.Domain.Tests`, `Forge.Api.Tests`, `Forge.Database.Tests` | M0 | Confirmed |
| `OV-05` | Frontend operating-mode variable | `NEXT_PUBLIC_FORGE_MODE` (`demo` or `server`; `.env.example` defaults to `server`) | M0 | Confirmed |
| `OV-06` | Response-time thresholds | Part 1 `A10.2` p95 targets (`<= 300 ms` search/lookup, `<= 500 ms` overview/writes, `<= 3 s` 30-day report) | M4 | **Confirmed** (`AC-130` verified on `A10.1` dataset in `M4PerformanceBenchmarkTests`) |
| `OV-07` | Design token colour palette | Part 1 `A24.1` WCAG 2.2 AA starter semantic CSS tokens in `client/src/styles/globals.css` | M0 | Confirmed |

---

## 2. Approved Stack & Implementation Refinements (M0 Baseline)

Approved by the Owner/project sponsor on 30 November 2026:

| ID | Topic | Approved Decision | Rationale & Spec Alignment |
|---|---|---|---|
| `ADR-001` | OpenAPI & Typed Client | Use .NET 10 built-in `Microsoft.AspNetCore.OpenApi` (+ `Scalar.AspNetCore` in Development) on the backend and `openapi-typescript` + `openapi-fetch` on the frontend. | Eliminates manual DTO duplication (`A2.1`, `Sec 8.3.5`, `App F.2 #10`) with zero Swashbuckle drift. |
| `ADR-002` | Temporal & Calendar Math | Use `NodaTime` + `Npgsql.NodaTime` across `Forge.Domain`, `Forge.Application`, and `Forge.Infrastructure`. | Enforces strict compile-time separation between UTC `Instant` (`timestamptz`) and branch-local `LocalDate` `gym_day` (`date`), preventing DST/clock-kind bugs (`A8.4`, `Sec 10.7 #10`, `AC-041`). |
| `ADR-003` | PWA Service Worker | Use a minimal standards-based `client/public/sw.js` with build-time static asset manifest instead of `Serwist`. | Avoids Next.js 16 Turbopack/webpack plugin fragility (`A2.1`, `App F.3`) while strictly enforcing zero caching of `/api/*`, `_rsc` payloads, or authenticated HTML (`A5.2`, `AC-049`). |
| `ADR-004` | Member Search Indexing | Enable PostgreSQL `pg_trgm` extension alongside `btree_gist` in the M0 initial migration (`InitialFoundation`). | Accelerates partial name, phone fragment, email, and member-code search (`FR-MEM-01`) for the `A10.1` dataset (`AC-130` <= 300 ms p95). |
| `ADR-005` | Production Reverse Proxy (M4) | Use **Caddy 2** (pinned container digest) for single-origin HTTPS termination and security headers in M4 (`deploy/proxy/`). | Provides automatic TLS, clean `/` -> `:3000` and `/api/*` -> `:5000` routing, and strict CSP/HSTS headers (`A2.1`, `A4.1`). |
| `ADR-006` | Phone Normalization & CSV | Use `libphonenumber-csharp` on server (`D-34`, `FR-MEM-02`) and `CsvHelper` streaming parser/writer on server (`FR-IMP-01`–`04`, `AC-145`). | Authoritative E.164 normalization and memory-bounded streaming CSV validation with formula-injection escaping (`=`, `+`, `-`, `@`, `\t`, `\r`). |
| `ADR-007` | Password Hashing & Breach Check | Use `Microsoft.AspNetCore.Identity` `PasswordHasher<T>` (PBKDF2-HMAC-SHA512, 210k+ iterations) or benchmarked `Isopoh.Cryptography.Argon2` (recorded in M2 pre-build checkpoint), paired with an offline embedded common-breached password filter (`D-21`). | Explicitly permitted by `A6.3`; offline filter prevents external network dependencies in airgapped/CI tests while satisfying `D-21`. |
| `ADR-008` | Legacy Upgrade Migrations | **Not applicable** — Forge starts from a greenfield PostgreSQL 18 schema; legacy member data is onboarded via CSV import (`FR-IMP-01`). | Recorded per Part 1 `A28` ("Upgrade migrations"). |
| `ADR-009` | Spec File Placement | Copy `docsFORGE_SPEC.md` verbatim to `docs/FORGE_SPEC.md` (`A26.2`) while keeping the original `docsFORGE_SPEC.md` untouched in the workspace root per non-modification instruction. | Preserves the original source document untouched while matching the canonical `A26.2` layout. |
| `ADR-010` | Local Font Bundling | Bundle `Inter` locally via `@fontsource/inter` with system-font fallback (`A2.1`, `A24.1`). | Guarantees zero external font network calls at runtime or in offline/airgapped builds. |

---

## 3. Critical Pre-M2 Architectural & Business Guardrails (Approved)

These guardrails close specification gaps identified during pre-implementation review and **must be enforced starting in M0/M2**:

| Guardrail | Governing Rule | Affected Spec / Tests |
|---|---|---|
| **G-01 (`a`) CSRF Bootstrap** | `GET /api/v1/session` is **unauthenticated-safe** (`AllowAnonymous`) so `/login` and `/setup` can call it directly from browser Client Components to receive the `HttpOnly` antiforgery cookie and in-memory `csrfToken` (`IAntiforgery.GetAndStoreTokens`) without leaking tokens via Next.js RSC props. | `A6.1`, `Sec 8.2`, `AC-126`, `AC-131`, `App F.2 #7` |
| **G-02 (`b`) Scheduled Membership Cancel Date** | Cancelling a `scheduled` membership (`start_date > today`) or setting `cancel_effective_date` **must never violate the PostgreSQL check constraint `end_date >= start_date`**. Specifically: (i) cancelling an unstarted `scheduled` membership immediately transitions `status = 'cancelled'` while preserving valid `end_date >= start_date` (or keeping `end_date = start_date`), and access checks ignore `status = 'cancelled'`; (ii) `cancel_effective_date` on an `active` membership treats `cancel_effective_date` as the first cancelled day (`end_date = GREATEST(start_date, LEAST(end_date, cancel_effective_date - 1))` when trimming, or `cancel_effective_date` validation ensures `cancel_effective_date > start_date` for scheduled future cancellation). | `Sec 6.2` (`end_date >= start_date`), `FR-CAN-01`, `FR-CAN-02`, `AC-113`, `AC-114` |
| **G-03 (`c`) Exact Refund Deallocations & Credit Allocation** | On `POST /api/v1/payments/{id}/refunds`, deallocations must equal **exact** `refund_amount - unallocated_minor` (and `0`/empty if `refund_amount <= unallocated_minor`). In addition, add an authenticated staff endpoint `POST /api/v1/payments/{id}/allocate` (`Idempotency-Key` required) to allocate existing `unallocated_minor` credit onto open invoices for the same member and currency (`payment.currency == invoice.currency`). | `Sec 10.4`, `D-14`, `FR-PAY-02`, `FR-PAY-04`, `AC-123`, `AC-136`–`138` |
| **G-04 (`d`) Enrollment Existing Member Support** | `POST /api/v1/enrollments` accepts **either** `memberId` (for existing `none`/`expired`/`cancelled` members or leads converted via `FR-LED-03`) **or** `member` creation fields (never both). Also confirm Section 10.2 wins over Section 6.3 (`cancelled` memberships cannot be renewed; re-enroll via `POST /enrollments` with `memberId`). | `FR-ENR-01`, `FR-LED-03`, `Sec 8.3.3`, `Sec 10.2` |
| **G-05 (`e`) Admin Password Reset Enforcement** | Admin password resets (`POST /api/v1/users/{id}/reset-password`) **always** set `users.must_change_password = true`, rotate `users.security_stamp`, and revoke all active sessions for that user in the same transaction. | `FR-ACC-01`, `FR-ACC-06`, `FR-ACC-07`, `AC-056`, `AC-110` |
| **G-06 (`f`) Retention Deletion Content Scrubbing** | `POST /api/v1/retention/confirm-delete` (`FR-RET-01`) **wipes** `assessments.measures` (set to `{}` / empty) and `assessments.notes` (set to `NULL`) in addition to setting `deleted_at` and writing `privacy_action_tombstones`. | `D-25`, `FR-RET-01`, `Sec 11.9`, `AC-116`, `AC-142` |
| **G-07 Member Anonymization Blast Radius** | `POST /api/v1/members/{id}/anonymize` (`FR-MEM-06`) also disables any linked `users` portal account (`users.member_id`), scrubs its PII (`email`), revokes all its sessions, and scrubs personal fields on any converted `leads` (`converted_member_id`). | `D-29`, `FR-MEM-06`, `AC-065`, `AC-142` |
| **G-08 Cross-Currency Invariant** | Payment allocation (`POST /payments`, `POST /payments/{id}/allocate`) enforces `payment.currency == invoice.currency`. | `FR-SET-02`, `A8.3`, `Sec 10.4` |
| **G-09 Missing Spec Endpoints & Tables** | M2/M3/M4 feature contracts (`docs/FEATURES/`) close the missing read/action endpoints (`GET /payments/{id}`, `GET /trainers/{id}`, `GET /leads/{id}`, `GET /classes/{id}`, `GET /plans/{id}`, `POST .../follow-ups/{id}/close`, `GET /members/{id}/consents`, `PATCH /inventory/{id}`, `PATCH /workout-plans/{id}/versions/{versionId}`, `deletion-requests/{id}/reject`, `GET /exports/{id}`, M4 MFA endpoints) and supporting tables (`member_sequences`, `setup_tokens`, `import_previews`, `export_artifacts`, `mfa_credentials`, `mfa_recovery_codes`, `legal_holds`, `data_subject_requests`, `data_protection_keys`). | `Sec 6.2`, `Sec 8.2`, `A34.1` |

---

## 4. Business Policy Defaults (`D-01`–`D-34`) Active Pending Appendix A Sign-Off

Per `docs/FORGE_SPEC.md` Part 2 Section 5, until the Owner signs Appendix A, all **34** policy defaults (`D-01`–`D-34`) govern as documented in Section 5 of the specification and indexed in [REQUIREMENT_TRACEABILITY_MATRIX.md](file:///d:/AI_Projects/Forge-Project/docs/REQUIREMENT_TRACEABILITY_MATRIX.md#L120-L157):
- **`PROPOSED` policies active by default:** `D-03`, `D-15`, `D-23`, `D-27`, `D-30`, `D-31`, `D-32`, `D-33`.
- **`OPEN` policies using listed `DEFAULT` until Owner sign-off:** `D-01`, `D-02`, `D-04`–`D-14`, `D-16`–`D-22`, `D-24`–`D-26`, `D-28`, `D-29`, `D-34`.
- **Pre-M3 Mandatory Legal Sign-Off:** `D-25` (3-year post-membership health/assessment retention and whether `workout_plan_versions` falls under the same retention purge) and `D-19` (whether lead `trial_booked` consumes a `classes` seat or remains a CRM appointment timestamp).

---

## 5. Autonomous Execution & Milestone Gate Log (M0–M4)

### Milestone M0 (Foundation) — Partial Gate / Blocked on Host OS Runtimes (30 November 2026)
- **Verified Checks:**
  - `npm.cmd install` in `client/` -> Exit `0` (`493` packages, `0` vulnerabilities, `client/package-lock.json` generated)
  - `npm.cmd run lint` -> Exit `0`
  - `npm.cmd run typecheck` -> Exit `0`
  - `npm.cmd run test` -> Exit `0` (`1` file, `4/4` tests passed initially; `2` files, `8/8` tests after M1)
  - `npm.cmd run build` (`NEXT_PUBLIC_FORGE_MODE=server`) -> Exit `0` (`9/9` routes)
  - `NEXT_PUBLIC_*` secret scan -> `0` matches
- **OS-Level Blocker Logged:**
  - Attempted `winget install --id Microsoft.DotNet.SDK.10 --exact --source winget --silent --accept-package-agreements --accept-source-agreements` -> Exit `-1978335226` (`Installer failed with exit code: 50` — requires Windows Administrator / interactive UAC elevation).
  - Attempted `winget install --id Git.Git --exact --source winget --silent --accept-package-agreements --accept-source-agreements` -> Exit `-1978335226` (`The installer will request to run as administrator. Expect a prompt. Installer failed with exit code: 1`).
  - Attempted `winget install --id CoreyButler.NVMforWindows --exact --source winget --silent --accept-package-agreements --accept-source-agreements` -> Exit `-1978335226` (`The installer will request to run as administrator. Expect a prompt. Installer failed with exit code: 1`).
  - Refreshed Machine + User `PATH` at 20:03 IST (`dotnet`, `docker`, `git`, `nvm`, `psql` all `MISSING`; `node` is `v26.13.1`).
  - Note: `FORGE_MASTER_BUILD_PROMPT.md` is not present in workspace; [docs/FORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docs/FORGE_SPEC.md) (copied from untouched [docsFORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docsFORGE_SPEC.md)) serves as the governing specification.

### Milestone M1 (Demo Mode) — Verified & Autonomously Signed Off (30 November 2026)
- **Scope Verified:** 17 core M1 screens, 12-member isolated fictional fixtures (`client/src/demo/`), persistent demo banner, `"Reset demo"` action, zero server writes (`AC-050`), 390 px responsive check (`AC-047`), route-backed drawer (`AC-045`), refresh/history/404 (`AC-043`, `AC-044`, `AC-046`).
- **Verification Commands Executed (in `client/` with `NEXT_PUBLIC_FORGE_MODE=demo`):**
  - `npm.cmd run lint` -> Exit `0`
  - `npm.cmd run typecheck` -> Exit `0`
  - `npm.cmd run test` -> Exit `0` (`2` files, `8/8` Vitest tests passed)
  - `npm.cmd run build` -> Exit `0` (`19/19` Next.js 16.4.6 routes built)
  - `npm.cmd run test:e2e` -> Exit `0` (`6/6` Playwright tests passed: `AC-043`–`AC-047`, `AC-050`)

### Milestone M2–M4 — Held at M0 Backend/DB Gate
- **Status:** Held before starting M2 (`Server Core`, 100 `AC-` tests) because `.NET 10 SDK` and `Docker Desktop` (PostgreSQL 18) are blocked by Windows UAC elevation, preventing compilation/verification of `server/Forge.sln` and `Forge.Database.Tests` against live PostgreSQL 18.

### Milestone M0 (Foundation) — CLOSED & VERIFIED (30 November 2026)
- **Host Runtimes Verified:** `.NET SDK 10.0.404`, `Node v24.22.3` (`npm 11.19.1`), `Git 2.56.1`, `Docker 29.9.3` (Docker Desktop running).
- **ADR-011 (Extension Bootstrap):** PostgreSQL `btree_gist` and `pg_trgm` extensions are pre-installed by the container bootstrap superuser (`scripts/db/001_init_roles.sh` and `FoundationMigrationTests`) so `forge_migrator` remains strictly `NOSUPERUSER NOCREATEDB NOCREATEROLE` while `CREATE EXTENSION IF NOT EXISTS ...` in EF Core migrations executes cleanly.
- **ADR-012 (Patched NuGet Baseline):** Upgraded NuGet packages to patched `.NET 10` releases (`10.0.15` ASP.NET Core / EF Core, `10.0.4` Npgsql, `1.21.0` OpenTelemetry, `3.4.0` Scalar, `3.3.7` NodaTime, `4.17.0` Testcontainers.PostgreSql) resolving all NuGet vulnerability advisories (`NU1902`–`NU1904`).
- **Verification Commands Passed:**
  - `dotnet restore server/Forge.sln` -> Exit `0`
  - `dotnet build server/Forge.sln --no-restore` -> Exit `0` (`0` warnings, `0` errors)
  - `dotnet test server/tests/Forge.Domain.Tests --no-build` -> Exit `0` (`5 passed / 0 failed / 0 skipped`)
  - `dotnet test server/tests/Forge.Api.Tests --no-build` -> Exit `0` (`2 passed / 0 failed / 0 skipped`)
  - `dotnet test server/tests/Forge.Database.Tests` -> Exit `0` (`1 passed / 0 failed / 0 skipped` against `postgres:18.1-alpine`)

### Milestone M2 (Server Core) — CLOSED & VERIFIED (1 December 2026)
- **ADR-013 (Append-Only Payment Serialization via 64-bit Advisory Lock):** PostgreSQL requires `UPDATE` privilege for `SELECT ... FOR UPDATE`, which is revoked from `forge_app` on append-only tables (`payments`, `payment_allocations`, `refunds`). `RowLockHelper.LockPaymentAsync` therefore acquires `pg_advisory_xact_lock(hashtextextended('payment:' || branchId || ':' || paymentId, 0))` in the same global lock hierarchy, enforcing concurrency serialization while preserving strict `SELECT, INSERT` privilege isolation.
- **ADR-014 (Antiforgery Principal Binding & Relative Session Cookie `MaxAge`):** `POST /api/v1/auth/login` binds `httpContext.User` to the newly created `ClaimsPrincipal` before calling `antiforgery.GetAndStoreTokens(httpContext)` (and `logout` / `change-password` reset to an anonymous principal before rotating tokens) so rotated CSRF tokens always match the session state. `forge_session` uses relative `MaxAge = Forge:SessionAbsoluteHours` while server authentication validates `IdleExpiresAt` and `AbsoluteExpiresAt` strictly against `IAppClock`.
- **ADR-015 (Unknown JSON Property `422` ProblemDetails & Rate-Limit Isolation):** `RouteHandlerOptions.ThrowOnBadRequest = true` ensures unmapped JSON property rejections propagate to `GlobalExceptionHandler` as RFC 7807 `422 Unprocessable Content`. `LoginRateLimitMiddleware` stores per-host buckets evaluated against injected `IAppClock`.
- **Verification Commands Passed:**
  - `dotnet test server/tests/Forge.Domain.Tests` -> Exit `0` (`10 passed / 0 failed / 0 skipped`)
  - `dotnet test server/tests/Forge.Database.Tests --blame-hang-timeout 60s` -> Exit `0` (`15 passed / 0 failed / 0 skipped` against `postgres:18.1-alpine`)
  - `dotnet test server/tests/Forge.Api.Tests --blame-hang-timeout 60s` -> Exit `0` (`5 passed / 0 failed / 0 skipped`: `FoundationEndpointTests` `3`, `M2ApiIntegrationTests` `1`, `M2ComprehensiveAcceptanceTests` `1`)
  - `cd client && npm.cmd run gen:api && npm.cmd run lint && npm.cmd run typecheck && npm.cmd run test` -> Exit `0` (`8/8` Vitest tests, `24/24` Next.js 16.4.6 routes built)
  - `cd client && $env:NEXT_PUBLIC_FORGE_MODE="demo"; npm.cmd run build && npx.cmd playwright test` -> Exit `0` (`6 passed / 0 failed / 0 skipped`)
  - `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\test\run_m2_server_e2e.ps1` -> Exit `0` (`3 passed / 0 failed / 0 skipped`: live PostgreSQL 18 + `Forge.Api` + Next.js server build covering Setup, Login, Plans, Enroll, Billing Disclaimer, 390 px layout, `AC-048` keyboard-only check-in, and `AC-049` offline PWA)

### Milestone M3 (Operations) — CLOSED & VERIFIED (1 December 2026)
- **ADR-016 (Append-Only Operations Locking & Consent Gate):** `expenses`, `inventory_movements`, and `lead_activities` enforce `REVOKE UPDATE, DELETE FROM forge_app` via migration `20261201051756_M3Operations`. Concurrent stock reductions lock mutable parent `inventory_items` (`RowLockHelper.LockInventoryItemAsync`) before summing `inventory_movements` and reject below-zero issues with HTTP `409`. Assessments and workout plans enforce `D-24` strict access (`404` for Owner/Manager/Reception or unassigned Trainers) and `AC-032` active non-withdrawn consent, writing zero PII to `audit_events` (`AC-129`).
- **ADR-017 (Privacy Tombstones, Formula-Safe CSV & WCAG 2.2 AA Verification):** `RetentionService` scrubs 3-year post-membership health assessments (`measures_json = '{}'`, `notes = NULL`, `deleted_at`) while blocked by active `legal_holds`, recording `privacy_action_tombstones` for post-restore replay (`AC-142`), and `CsvExportWriter` neutralizes spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r` — `AC-145`). Frontend adds all 14 operational/portal/analytics routes with `@axe-core/playwright` verification (`AC-141`).
- **Verification Commands Passed:**
  - `dotnet test server/tests/Forge.Domain.Tests` -> Exit `0` (`11 passed / 0 failed / 0 skipped`)
  - `dotnet test server/tests/Forge.Database.Tests --blame-hang-timeout 60s` -> Exit `0` (`20 passed / 0 failed / 0 skipped` against `postgres:18.1-alpine`)
  - `dotnet test server/tests/Forge.Api.Tests --blame-hang-timeout 90s` -> Exit `0` (`7 passed / 0 failed / 0 skipped`)
  - `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\test\run_m3_server_e2e.ps1` -> Exit `0` (`eslint .` 0 errors, `tsc --noEmit` 0 errors, `37/37` Next.js routes, `5/5` Server Playwright + `@axe-core/playwright` WCAG 2.2 AA @ `1280/768/390px` + 200% zoom, `6/6` Demo Playwright regression)

### Milestone M4 (Production Readiness) — CLOSED & VERIFIED (1 December 2026)
- **ADR-018 (Owner TOTP MFA & Session Rotation, `AC-132`):** Implemented RFC 6238 TOTP (`TotpService`: 6 digits, 30s step, ±1 skew, Base32 `otpauth://` URI, 8 single-use hashed recovery codes) via `20261201080044_M4Production` (`mfa_credentials`, `mfa_recovery_codes`, `mfa_challenges`). Enabling MFA or completing `/api/v1/auth/mfa/challenge` rotates session credentials via `IssueSessionAndCsrfAsync`, and Owner/account management exposes setup, verify, recovery code regeneration, and MFA reset (`POST /api/v1/users/{id}/mfa-reset`) on `/my-account` and `/login`.
- **ADR-019 (Versioned AES-256-GCM Backups & Credential Rotation, `AC-143`, `AC-144`):** `BackupCryptoService` wraps `pg_dump` artifacts in authenticated `FRGBKP01` AES-256-GCM envelopes (`KeyId` + SHA-256 checksum), failing closed on missing key (`missing_key`), wrong key/tampering (`wrong_key_or_corrupt`), or checksum drift (`checksum_mismatch`), with post-restore privacy tombstone replay verified end-to-end (`M4ProductionResilienceTests`). Rolling `forge_app` password rotation and ASP.NET Core `DataProtection` key rotation complete cleanly without breaking persisted sessions/antiforgery keys (`AC-144`).
- **ADR-020 (`A10.1` Scale Indexes, Auth Pooling & SQL Fast Paths, `AC-130`):** Added stored computed `members.search_text` column with GIN `gin_trgm_ops` index (`20261201091046_M4SearchAndPaymentIndex`), `invoices(branch_id, member_id, status)`, `bookings(class_id, status)`, and `payments(branch_id, received_at)`. Consolidated `CurrentSessionContext` auth into one `AsNoTracking()` join with 60s-throttled sliding updates, added `AsNoTracking()` short-circuiting to `MembershipLifecycleService.ReconcileMemberThroughTodayAsync`, switched `IdempotencyService` to single-roundtrip `INSERT ... ON CONFLICT DO NOTHING`, and consolidated check-in/overview/report SQL queries (`51.7 ms` search p95, `469.4 ms` 30-day report p95 under 10 concurrent callers on Docker WSL2 3.5 GB VM).
- **ADR-021 (Caddy 2 Single-Origin Reverse Proxy & `docs/RUNBOOK.md`):** `deploy/proxy/Caddyfile` and `deploy/docker-compose.prod.yml` terminate HTTPS on a single origin with HSTS, strict CSP (`'self'`), `postgres -c max_connections=200`, and `/api/*` routing to `forge-api:5000`; `docs/RUNBOOK.md` documents all 10 `Sec 18.7` operational runbooks, isolated monthly restore rehearsals (`Sec 18.2`), and Go-Live checks (`Sec 18.4`).
- **Verification Commands Passed:**
  - `docker run --rm -v "${PWD}\deploy\proxy\Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2.8.4-alpine caddy validate --config /etc/caddy/Caddyfile` -> Exit `0` (`Valid configuration`, auto HTTP->HTTPS)
  - `dotnet test server/tests/Forge.Domain.Tests --blame-hang-timeout 45s` -> Exit `0` (`11 passed / 0 failed / 0 skipped`)
  - `dotnet test server/tests/Forge.Database.Tests --blame-hang-timeout 120s` -> Exit `0` (`22 passed / 0 failed / 0 skipped`: `AC-143`, `AC-144`, PG 18 append-only + rollback invariants)
  - `dotnet test server/tests/Forge.Api.Tests --logger "console;verbosity=detailed" --blame-hang-timeout 300s` -> Exit `0` (`9 passed / 0 failed / 0 skipped`: includes `M4MfaIntegrationTests` + `AC-130` `M4PerformanceBenchmarkTests` on `5,000` members / `550,000` attendance + OpenAPI snapshot sync)
  - `cd client && npm.cmd run gen:api && npm.cmd run test` -> Exit `0` (`openapi-typescript` clean, `8/8` Vitest unit tests passed)
  - `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test/run_m3_server_e2e.ps1` -> Exit `0` (`eslint .` 0 errors, `tsc --noEmit` 0 errors, `37/37` Next.js routes, `6/6` Server Playwright + `@axe-core/playwright` WCAG 2.2 AA @ `1280/768/390px` + 200% zoom + M4 TOTP MFA UI, `6/6` Demo Playwright regression)
