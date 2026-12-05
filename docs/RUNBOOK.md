# Forge — Production Operations Runbook (`RUNBOOK.md`)

- **Specification Baseline:** [docs/FORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docs/FORGE_SPEC.md) (v1.4, Section 18.2–18.7)
- **Live Secrets Policy:** NEVER store live passwords, signing keys, recovery codes, or personal member data in this document or source control.
- **Escalation Contacts (populate prior to production cutover):**
  - **Primary Operator / On-Call:** `<OWNER_OR_PRIMARY_OPERATOR_PHONE_EMAIL>`
  - **Secondary Owner / Backup Escalation:** `<SECONDARY_OWNER_PHONE_EMAIL>`

---

## Procedure 1 — Release Deployment, Health Check, Asset Compatibility & Rollback
- **Prerequisites:** Clean CI test pass (`Forge.Domain.Tests`, `Forge.Database.Tests`, `Forge.Api.Tests`, `client` lint/typecheck/build/Playwright). Target release tag checked out. Pre-migration backup completed if schema changes exist (Procedure 2).
- **Required Role:** Infrastructure Operator + Owner sign-off.
- **Commands:**
  ```bash
  docker compose -f deploy/docker-compose.prod.yml build --pull
  docker compose -f deploy/docker-compose.prod.yml up -d
  curl -fsS https://$FORGE_DOMAIN/api/v1/health
  curl -fsS https://$FORGE_DOMAIN/api/health
  ```
- **Expected Outputs:** Both `/api/v1/health` (ASP.NET Core + PostgreSQL probe) and `/api/health` (Next.js) return HTTP `200` within 5 s; HTTPS certificate valid; `/login` renders cleanly without stale chunk errors.
- **Rollback / Stop Conditions:** Stop immediately if `/api/v1/health` fails, API returns HTTP `5xx`, or OpenAPI client compatibility fails:
  ```bash
  git checkout <previous_release_tag>
  docker compose -f deploy/docker-compose.prod.yml up -d --build
  ```
- **Verification Checklist:**
  - [ ] `/api/v1/health` and `/api/health` return `200`
  - [ ] Owner MFA login succeeds over HTTPS (`308`/`301` redirect active on port 80)
  - [ ] `HSTS` and `Content-Security-Policy` headers present

---

## Procedure 2 — Pre-Migration Backup, Migration Review & Failed Migration Recovery
- **Prerequisites:** Gym closed / maintenance window active. Valid off-host encrypted backup storage accessible.
- **Required Role:** Operator with `forge_migrator` secret + Owner approval.
- **Commands:**
  ```bash
  pg_dump -h 127.0.0.1 -U postgres -Fc -f pre_mig.dump forge
  dotnet ef migrations script <prev_migration> <target_migration> --project server/Forge.Infrastructure --startup-project server/Forge.Api -o migration.sql
  # Inspect migration.sql before execution
  dotnet ef database update --project server/Forge.Infrastructure --startup-project server/Forge.Api -- --ConnectionStrings:DefaultConnection="$MIGRATOR_CONN"
  ```
- **Expected Outputs:** Encrypted backup artifact created & checksummed; migration completes cleanly (`Done.`).
- **Rollback / Stop Conditions:** If migration fails mid-way (PostgreSQL transactional DDL rolls back failed statements, or multi-step partial state occurs), stop `forge-api`, restore `pre_mig.dump` per Procedure 3 into DB, and revert app binary before opening.
- **Verification Checklist:**
  - [ ] Pre-migration encrypted backup verified readable
  - [ ] Migration SQL reviewed for zero destructive drops without backup
  - [ ] Smoke query `/api/v1/health` succeeds post-migration

---

## Procedure 3 — Encrypted Backup Restore, Key Recovery, Tombstone Replay & RPO/RTO
- **Prerequisites:** Encrypted backup artifact (`FRGBKP01`), separate offline versioned decryption key matching header `KeyId`, and separately retained `privacy_action_tombstones` log (`Sec 11.9`).
- **Required Role:** Owner + Database Operator.
- **Commands:**
  ```bash
  # 1. Verify decryption key integrity via BackupCryptoService against isolated target DB (NEVER overwrite live primary directly)
  # 2. Restore SQL dump into isolated PostgreSQL 18 instance/database:
  pg_restore -h 127.0.0.1 -U postgres -d forge_restore --clean --if-exists decrypted.dump
  # 3. Replay all privacy_action_tombstones (anonymizations & retention erasures) BEFORE opening network access:
  # Executed automatically via RetentionService.ReplayTombstonesAsync(...)
  # 4. Compare ledger sums (payments, allocations, refunds, invoices) against pre-backup totals.
  ```
- **Expected Outputs:** Missing or wrong decryption key throws `missing_key` / `wrong_key_or_corrupt` and marks backup unusable (`AC-143`). Valid key decrypts & restores DB; `ReplayTombstonesAsync` re-applies post-backup anonymizations/erasures while preserving immutable financial ledgers (`AC-142`); RPO <= 24h, RTO <= 4h.
- **Rollback / Stop Conditions:** **DO NOT** expose restored database to end users if decryption fails, checksum mismatches, or tombstone replay fails.
- **Verification Checklist:**
  - [ ] Wrong/missing key rejected before database writes
  - [ ] Post-backup tombstones replayed before user traffic enabled
  - [ ] Invoice/payment/allocation sums match pre-incident totals
  - [ ] Measured RPO & RTO recorded in Monthly Restore Rehearsal Log below

---

## Procedure 4 — Credential, Protection Key & Backup Key Rotation
- **Prerequisites:** Maintenance window or coordinated rolling restart; dual `forge_migrator` / `forge_app` credentials in secret vault.
- **Required Role:** Owner + Database Operator.
- **Commands:**
  ```sql
  -- 1. Rotate forge_app DB password on PostgreSQL:
  ALTER ROLE forge_app WITH PASSWORD '<NEW_SECRET_FROM_VAULT>';
  ```
  ```bash
  # 2. Update runtime secret & restart forge-api:
  docker compose -f deploy/docker-compose.prod.yml up -d forge-api
  # 3. Trigger ASP.NET DataProtection key creation (persisted in data_protection_keys) and revoke old backup key version while retaining historical key IDs in decrypt keyring for 30-day backup retention.
  ```
- **Expected Outputs:** Old DB password immediately fails (`28P01`); `forge-api` connects cleanly with rotated secret; existing DataProtection keyring retains prior key ID for decryption (`AC-144`) while encrypting new payloads with the active key.
- **Rollback / Stop Conditions:** If `forge-api` reports DB auth errors (`28P01`), verify secret match and re-apply `ConnectionStrings__DefaultConnection`.
- **Verification Checklist:**
  - [ ] Old DB credential rejected
  - [ ] `/api/v1/health` returns `200` with rotated credential
  - [ ] New backup artifacts stamped with new `KeyId` while historical `KeyId` retained read-only until backup expiry

---

## Procedure 5 — Database, Connection Pool, Disk, Certificate & Reverse-Proxy Recovery
- **Prerequisites:** Host shell + `docker compose` access.
- **Required Role:** Operator.
- **Commands:**
  ```bash
  docker compose -f deploy/docker-compose.prod.yml ps
  docker compose -f deploy/docker-compose.prod.yml logs --tail=200 postgres forge-api caddy
  docker compose -f deploy/docker-compose.prod.yml exec caddy caddy validate --config /etc/caddy/Caddyfile
  # Inspect active PG locks / hung backends:
  psql -U postgres -d forge -c "SELECT pid, state, wait_event_type, left(query,80) FROM pg_stat_activity WHERE state <> 'idle';"
  ```
- **Expected Outputs:** Identify hung queries (`pg_terminate_backend` only for stuck non-migration backends), reclaim temp exports (`/tmp/forge-privacy-exports`), reload Caddy for TLS cert renewal, or restart healthy container.
- **Rollback / Stop Conditions:** Never delete PostgreSQL PGDATA or truncate append-only tables (`payments`, `payment_allocations`, `refunds`, `audit_events`, `membership_events`, `expenses`, `inventory_movements`).
- **Verification Checklist:**
  - [ ] Pool connections recovered; zero stuck transactions
  - [ ] Caddy HTTPS certificate valid; HTTP redirects to HTTPS

---

## Procedure 6 — Failed Lifecycle, Retention, or Reconciliation Job Recovery
- **Prerequisites:** Owner access to `/audit` and `/admin/reconciliation`.
- **Required Role:** Owner.
- **Commands:**
  ```sql
  -- Check last completed checkpoint per branch/job:
  SELECT branch_id, job_type, effective_through_gym_day, updated_at FROM job_checkpoints;
  SELECT id, job_type, status, started_at, completed_at, error_summary FROM job_runs ORDER BY started_at DESC LIMIT 20;
  ```
  - Restart `forge-api` or re-trigger catch-up; `LifecycleBackgroundWorker` + `MembershipLifecycleService.ReconcileBranchThroughTodayAsync` acquires advisory lock `pg_advisory_xact_lock` and replays each missed gym day up to today in strict chronological order (`AC-121`, `AC-133`, `AC-135`).
- **Expected Outputs:** `job_checkpoints.effective_through_gym_day` advances cleanly to today; unique index `(entity_id, event_type, effective_gym_day)` prevents duplicate events.
- **Rollback / Stop Conditions:** Never manually advance `job_checkpoints` past an unapplied date or edit `membership_events`.

---

## Procedure 7 — Account Compromise, Lockout & Lost Owner MFA Device Recovery
- **Prerequisites:** Physical/verified identity confirmation of affected staff member or Secondary Owner.
- **Required Role:** Owner (or Database Operator + Owner witness if sole Owner locked out).
- **Commands:**
  - **Compromised non-Owner / staff account:** Use `/accounts` -> Disable user + Revoke all sessions; run `POST /api/v1/users/{id}/mfa-reset` if MFA reset needed.
  - **Owner MFA lost device:** Sign in using one of the 8 offline single-use recovery codes on `/login` (`/api/v1/auth/mfa/challenge`), or Secondary Owner runs `POST /api/v1/users/{id}/mfa-reset`, revoking all active sessions (`AC-132`) and forcing re-enrollment.
  - **Sole Owner emergency DB recovery (requires change ticket + Owner verification):** Temporarily set `mfa_enabled = false`, revoke all `sessions` rows (`revoked_at = NOW()`), clear `mfa_credentials`, sign in immediately from trusted admin terminal, change passphrase, and re-enroll TOTP MFA.
- **Expected Outputs:** All existing sessions return `401`; audit trail records `auth.mfa_reset` / `user.disabled`.
- **Rollback / Stop Conditions:** Keep at least **two** active Owner accounts with separate offline recovery code backups (`Sec 21`).

---

## Procedure 8 — Handling Ledger Reconciliation Incidents
- **Prerequisites:** Owner account signed in; `/admin/reconciliation` showing open incident.
- **Required Role:** Owner.
- **Commands & Workflow:**
  1. Inspect incident JSON details in `/admin/reconciliation` (`GET /api/v1/admin/reconciliation-incidents`).
  2. Diagnose source discrepancy (e.g., manual void invoice or allocation mismatch). **NEVER** issue SQL `UPDATE` or `DELETE` against append-only tables (`payments`, `payment_allocations`, `refunds`, `expenses`, `inventory_movements`).
  3. Execute documented compensating API command (e.g., payment refund, expense void reversal, stock audit adjustment), re-run check (`POST /api/v1/admin/reconciliation-incidents/run`), and resolve incident (`POST /api/v1/admin/reconciliation-incidents/{id}/resolve`) with clear `resolutionNote`.
- **Verification Checklist:**
  - [ ] Zero manual SQL edits on append-only tables
  - [ ] Incident status transitioned to `resolved` with audited note

---

## Procedure 9 — Feature Switch & Disconnected Integration Isolation
- **Prerequisites:** Config access to environment variables / `appsettings.json`.
- **Required Role:** Owner + Operator.
- **Commands:**
  - Forge ships with M5 external integrations (`PaymentProvider`, `SmsWhatsAppEmail`, `BiometricDoor`, `AccountingExport`, `AI`) disconnected (`Not connected`). To disable an enabled integration switch, set its config toggle to `false`, restart `forge-api`, and verify `/settings` shows `Not connected`.
- **Rollback / Stop Conditions:** Core check-ins, manual billing, and ledger invariants remain completely functional without external providers.

---

## Procedure 10 — Incident Log & Post-Mortem Template
Every P1/P2 or financial reconciliation incident must record:
1. Incident ID & Date/Time Detected (UTC + branch local time)
2. Impact & Affected Branches / Data Categories (PII / Sensitive / Business)
3. Owner Notification Timestamp (same day for financial incidents per `Sec 18.6`)
4. Timeline of Actions & Decisions
5. Root Cause Analysis
6. Corrective & Preventive Actions (runbook/test updates)

---

## Monthly Isolated Backup Restore Rehearsal Log (`Sec 18.2` / `AC-143`)

| Date (UTC) | Scope / Environment | Key Rotation / Tombstone Check | Measured RPO / RTO | Findings | Sign-Off |
|---|---|---|---|---|---|
| `2026-12-01` | M4 Isolated Dual-PG 18 Container Rehearsal (`M4ProductionResilienceTests`) | Verified AES-256-GCM key `v1` decrypt, wrong-key `v2` + missing-key rejection, `pg_dump` -> `pg_restore` -> `ReplayTombstonesAsync` | Measured during automated test run (RPO = `0s` / `< 24h`; RTO `< 30s` / `< 4h`) | Zero financial ledger drift; anonymized member scrubbed post-restore; missing/wrong key failed closed | Autonomous M4 Verification |

---

## Production Go-Live Checklist (`Sec 18.4`)

- [x] Policy defaults (`D-01`–`D-34`) and architectural guardrails (`G-01`–`G-09`) documented in `docs/DECISIONS.md` (pending final wet/formal Owner signature of Appendix A for production cutover)
- [x] Gym time zone (`D-02`), currency (`D-01`), default country code (`D-34`), and FY start month (`D-16`) supported & configurable in `/setup` and `/settings`
- [x] Owner TOTP MFA + single-use recovery codes implemented and session-rotated (`AC-132`)
- [x] Encrypted backup (`FRGBKP01` AES-256-GCM with versioned keys) and isolated restore + tombstone replay verified (`AC-143`)
- [x] HTTPS Caddy 2 configuration (`deploy/proxy/Caddyfile`) with HTTP->HTTPS redirect, HSTS, and security headers verified
- [ ] Admin access restricted to trusted networks/devices in host firewall at cutover
- [x] Dual PostgreSQL roles (`forge_migrator` vs `forge_app`) verified with `REVOKE UPDATE, DELETE` on append-only tables
- [x] `docs/RUNBOOK.md` authored and incident escalation template prepared
