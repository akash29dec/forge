# Forge — Acceptance Test Index (`ACCEPTANCE.md`)

> Current deployment and server architecture are documented in the [architecture](ARCHITECTURE.md) and [deployment guide](SUPABASE_CLOUDFLARE.md). The implementation references below describe the original project baseline.

- **Specification Baseline:** [docs/FORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docs/FORGE_SPEC.md) (v1.4, Section 16, Section 17, Appendix C)
- **Full Traceability:** See [REQUIREMENT_TRACEABILITY_MATRIX.md](file:///d:/AI_Projects/Forge-Project/docs/REQUIREMENT_TRACEABILITY_MATRIX.md) for requirement-to-test mapping of all **145** acceptance tests (`AC-001`–`AC-145`).

---

## 1. Milestone Ownership Summary

| Milestone | Count | Assigned IDs | Status |
|---|---|---|---|
| **M0 Foundation** | 0 (Arch Gate) | `M0-GATE` | **`verified`** (Frontend + `.NET 10` Backend + PG 18 DB checks pass) |
| **M1 Demo** | 6 | `AC-043`–`AC-047`, `AC-050` | **`verified`** (`6 / 6` Playwright tests + `8 / 8` Vitest passing) |
| **M2 Server core** | 100 | `AC-001`–`AC-010`, `AC-012`–`AC-030`, `AC-033`–`AC-035`, `AC-041`, `AC-048`, `AC-049`, `AC-053`–`AC-066`, `AC-068`, `AC-070`–`AC-083`, `AC-085`–`AC-088`, `AC-094`, `AC-095`, `AC-107`–`AC-115`, `AC-117`, `AC-118`, `AC-120`–`AC-128`, `AC-131`–`AC-140` | **`verified`** (`30 / 30` .NET tests + `3 / 3` live Server-Mode Playwright tests passing) |
| **M3 Operations** | 36 | `AC-011`, `AC-031`, `AC-032`, `AC-036`–`AC-040`, `AC-042`, `AC-051`, `AC-052`, `AC-067`, `AC-069`, `AC-084`, `AC-089`–`AC-093`, `AC-096`–`AC-106`, `AC-116`, `AC-119`, `AC-129`, `AC-141`, `AC-142`, `AC-145` | **`verified`** (`38 / 38` .NET tests + `5 / 5` Server/Axe Playwright + `6 / 6` Demo Playwright passing) |
| **M4 Production readiness** | 3 | `AC-130`, `AC-143`, `AC-144` | **`verified`** (`42 / 42` .NET tests incl. `A10.1`/`A10.2` benchmark + `6 / 6` Server/Axe Playwright + `6 / 6` Demo Playwright + `caddy validate` passing) |

---

## 2. Verified M0–M2 Automated Test Mapping

| Acceptance / Check ID | Test Suite & Method / Title | Status |
|---|---|---|
| `M0-FE-UNIT` | `client/src/__tests__/foundation.test.tsx` (4 Vitest tests) | `verified` |
| `M1-DEMO-UNIT` | `client/src/__tests__/demo-store.test.tsx` (4 Vitest tests) | `verified` |
| `AC-043`–`AC-047`, `AC-050` | `client/e2e/m1-demo.spec.ts` (6 Playwright Demo tests) | `verified` |
| `M0-BE-DOMAIN`, `AC-007`, `AC-008`, `AC-072`, `AC-122`, `AC-136`, `AC-137` | `server/tests/Forge.Domain.Tests/` (`DomainPrimitivesTests.cs`, `M2DomainRulesTests.cs` — `10/10`) | `verified` |
| `AC-002`, `AC-017`, `AC-019`, `AC-030`, `AC-073`, `AC-077`, `AC-121`, `AC-133`, `AC-135`, `AC-138` | `server/tests/Forge.Database.Tests/` (`FoundationMigrationTests.cs`, `M2DatabaseInvariantTests.cs`, `M2ConcurrencyAndLifecycleTests.cs`, `M2AdditionalDbTests.cs` — `15/15`) | `verified` |
| `AC-021`, `AC-034`, `AC-131` | `server/tests/Forge.Api.Tests/FoundationEndpointTests.cs` (`3/3`, including live `docs/openapi.json` export) | `verified` |
| `AC-001`, `AC-005`, `AC-006`, `AC-012`–`AC-014`, `AC-018`, `AC-020`, `AC-025`, `AC-026`, `AC-035`, `AC-041`, `AC-053`, `AC-055`–`AC-058`, `AC-060`, `AC-065`, `AC-066`, `AC-086`, `AC-094`, `AC-095`, `AC-107`, `AC-108`, `AC-112`, `AC-117`, `AC-118`, `AC-123`–`AC-127`, `AC-131`, `AC-132`, `AC-139`, `AC-140` | `server/tests/Forge.Api.Tests/M2ApiIntegrationTests.cs` | `verified` |
| `AC-003`, `AC-004`, `AC-009`, `AC-010`, `AC-015`, `AC-016`, `AC-022`–`AC-024`, `AC-027`–`AC-029`, `AC-033`, `AC-054`, `AC-059`, `AC-061`–`AC-064`, `AC-068`, `AC-070`, `AC-071`, `AC-074`–`AC-083`, `AC-085`, `AC-087`, `AC-088`, `AC-109`–`AC-111`, `AC-113`–`AC-115`, `AC-120`, `AC-128`, `AC-134` | `server/tests/Forge.Api.Tests/M2ComprehensiveAcceptanceTests.cs` | `verified` |
| `AC-048`, `AC-049`, `AC-001`, `AC-043`, `AC-047`, `AC-053`, `AC-055`, `AC-087` | `client/e2e/m2-server.spec.ts` (`scripts/test/run_m2_server_e2e.ps1` — `3/3` against PG 18 + `Forge.Api`) | `verified` |
| `AC-090` | `server/tests/Forge.Domain.Tests/M3DomainTests.cs` (`1/1` M3 domain transition check; `11/11` total suite) | `verified` |
| `AC-037`, `AC-069`, `AC-142`, `AC-145` | `server/tests/Forge.Database.Tests/M3DatabaseTests.cs` (`5/5` M3 DB checks; `20/20` total suite) | `verified` |
| `AC-011`, `AC-031`, `AC-032`, `AC-036`, `AC-038`–`AC-040`, `AC-051`, `AC-052`, `AC-067`, `AC-084`, `AC-089`–`AC-093`, `AC-096`–`AC-106`, `AC-116`, `AC-119`, `AC-129`, `AC-142`, `AC-145` | `server/tests/Forge.Api.Tests/M3AcceptanceTests.cs` & `M3OperationsIntegrationTests.cs` (`7/7` total API suite) | `verified` |
| `AC-042`, `AC-098`, `AC-141`, `AC-051`, `AC-052`, `AC-105`, `AC-116`, `AC-119` | `client/e2e/m3-operations.spec.ts` (`scripts/test/run_m3_server_e2e.ps1` — `6/6` Server+Axe @ 1280/768/390px+200% zoom + M4 MFA UI, zero serious/critical violations) | `verified` |
| `AC-143`, `AC-144` | `server/tests/Forge.Database.Tests/M4ProductionResilienceTests.cs` (`22/22` total suite: encrypted AES-256-GCM backup/restore, key-rejection/tampering, tombstone replay, credential & DP key rotation, crash rollback) | `verified` |
| `AC-132` | `server/tests/Forge.Api.Tests/M4MfaIntegrationTests.cs` (Owner TOTP enrollment, session rotation, MFA login challenge, single-use recovery code, admin reset) + `client/e2e/m3-operations.spec.ts` | `verified` |
| `AC-130` | `server/tests/Forge.Api.Tests/M4PerformanceBenchmarkTests.cs` (`9/9` total API suite: `5,000` members / `550k` attendance / `100` active sessions @ 10 concurrent workers meeting all `A10.2` p95 targets) | `verified` |
| `M4-PROXY` | `deploy/proxy/Caddyfile` & `deploy/docker-compose.prod.yml` (`caddy:2.8.4-alpine caddy validate` clean, HTTP->HTTPS, HSTS, strict CSP) | `verified` |
