# Forge — Requirement Traceability Matrix (RTM)

> Current deployment and server architecture are documented in the [architecture](ARCHITECTURE.md) and [deployment guide](SUPABASE_CLOUDFLARE.md). The implementation references below describe the original project baseline.

- **Source Specification:** [docsFORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docsFORGE_SPEC.md) (v1.4, 30 November 2026)
- **Prepared:** 30 November 2026
- **Coverage Summary:**
  - **Functional Requirements (`FR-*`):** **83 / 83** mapped (100%)
  - **Business Policy Decisions (`D-*`):** **34 / 34** mapped (100%)
  - **Engineering Defaults (`OV-*`):** **7 / 7** mapped (100%)
  - **Acceptance Tests (`AC-001`–`AC-145`):** **145 / 145** mapped (100% — M1: 6, M2: 100, M3: 36, M4: 3)
  - **UI Routes (Section 9.1):** **39 / 39** mapped (100%)
  - **API Endpoints (Section 8.2):** **106** canonical endpoints mapped + identified missing contract endpoints

> [!NOTE]
> Per [docsFORGE_SPEC.md](file:///d:/AI_Projects/Forge-Project/docsFORGE_SPEC.md#L9-L15), the project's specification and architecture contract are unified into a single file with **Part 1 (`A1`–`A34`)** governing technical architecture and **Part 2 (`0`–`22`, Appendices `A`–`F`)** governing product behaviour. No application code or spec edits have been performed.

---

## 1. Functional Requirements Traceability (`FR-*`, 83 Total)

Legend for **Milestone**: `M2` (Server core), `M3` (Operations & growth), `M2/M3` (backend/owner feature in M2, portal/report expansion in M3).
Legend for **Test Layers**: `Domain` (`Forge.Domain.Tests`), `API` (`Forge.Api.Tests`), `DB` (`Forge.Database.Tests`), `Vitest` (Frontend unit/component), `Playwright` (E2E browser).

### 1.1 Setup & Workspace (`FR-SET-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-SET-01` | First-run setup via one-time console `setupToken` (branch, time zone, currency, country code, FY month, first Owner); single-use | M2 | `D-01`, `D-02`, `D-03`, `D-16`, `D-34` | `AC-053` | `branches`, `users`, `user_branches`, `settings`, *(`setup_tokens` gap)* | `GET /api/v1/setup/status`, `POST /api/v1/setup` | `/setup` | Initial unauthenticated | `API`, `DB`, `Playwright` |
| `FR-SET-02` | Owner edits branch name, time zone, currency, and Section 5 policies; time zone change does not rewrite historical `gym_day`; audited | M2 | `D-01`, `D-02`, `D-16`, `D-34` | `AC-054` | `branches`, `settings`, `audit_events` | `GET /api/v1/settings`, `PATCH /api/v1/settings` | `/settings` | Owner (RW), Manager (R) | `API`, `DB`, `Playwright` |
| `FR-SET-03` | Settings displays honest state of all external integrations (`Not connected` by default) and missing config | M2 | `D-27`, `D-32` | `AC-055` | `settings` (integration status config) | `GET /api/v1/settings` | `/settings` | Owner, Manager | `API`, `Playwright` |

### 1.2 Accounts & Sessions (`FR-ACC-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-ACC-01` | Owner/Manager create accounts within role limits; one-time temp password; `must_change_password` blocks business routes (`403`) until changed | M2 | `D-21`, `D-23` | `AC-056` | `users`, `user_branches`, `audit_events` | `POST /api/v1/users`, `POST /api/v1/auth/change-password`, `GET /api/v1/session` | `/accounts` | Owner, Manager (Reception/Trainer/Member) | `API`, `Playwright` |
| `FR-ACC-02` | Owner changes any role except own; Manager creates/edits/disables/resets Reception, Trainer, Member only (never Owner/Manager) | M2 | `D-23` | `AC-057`, `AC-025`, `AC-026` | `users`, `sessions`, `audit_events` | `PATCH /api/v1/users/{id}`, `POST /api/v1/users/{id}/disable` | `/accounts` | Owner, Manager (limited) | `API`, `DB` |
| `FR-ACC-03` | Disabling an account immediately revokes all active sessions | M2 | `D-23` | `AC-027` | `users`, `sessions`, `audit_events` | `POST /api/v1/users/{id}/disable`, `POST /api/v1/users/{id}/enable` | `/accounts` | Owner, Manager (limited) | `API`, `DB` |
| `FR-ACC-04` | Sign-in, sign-out, 30-min idle expiry, 12-hour absolute expiry, login lockout & rate limit | M2 | `D-20`, `D-21`, `D-22` | `AC-058`, `AC-128` | `users`, `sessions`, `audit_events` | `GET /api/v1/session`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout` | `/login` | All | `Domain`, `API`, `DB`, `Playwright` |
| `FR-ACC-05` | Account creation, edits, role changes, disables, and password resets audited with actor and target | M2 | — | `AC-059` | `users`, `audit_events` | `POST/PATCH /api/v1/users*`, `POST /api/v1/users/{id}/reset-password` | `/accounts`, `/audit` | Owner, Manager (limited) | `API` |
| `FR-ACC-06` | Admin password reset by Owner (except self) or Manager (Reception/Trainer/Member only); email self-reset is M5 | M2 | `D-21` | `AC-060` | `users`, `sessions`, `audit_events` | `POST /api/v1/users/{id}/reset-password` | `/accounts` | Owner, Manager (limited) | `API` |
| `FR-ACC-07` | Role change, password change, or disable rotates `security_stamp` and revokes all active sessions (`401`) | M2 | `D-20` | `AC-110` | `users`, `sessions` | `PATCH /api/v1/users/{id}`, `POST /api/v1/auth/change-password`, `POST /api/v1/users/{id}/disable` | `/accounts` | Owner, Manager, Self (password) | `API`, `DB` |
| `FR-ACC-08` | Owner lists any user's active sessions (safe metadata only) and revokes any session individually; audited | M2 | `D-20` | `AC-111` | `sessions`, `audit_events` | `GET /api/v1/users/{id}/sessions`, `POST /api/v1/users/{id}/sessions/{sessionId}/revoke` | `/accounts` | Owner only | `API`, `Playwright` |

### 1.3 Members (`FR-MEM-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-MEM-01` | Search members by partial name, phone fragment, email, or member code; meets ≤ 300 ms p95 on planning dataset | M2 (M4 load) | — | `AC-061`, `AC-130` | `members` | `GET /api/v1/members?q=...` | `/members`, `/attendance` | Owner, Manager, Reception, Trainer (assigned) | `API`, `DB`, `Load` |
| `FR-MEM-02` | Create/edit members; E.164 normalization via `branches.default_country_code`; unique phone per branch unless Owner sets `allow_duplicate_phone` + reason | M2 | `D-34` | `AC-062`, `AC-115` | `members`, `branches`, `audit_events` | `POST /api/v1/members`, `PATCH /api/v1/members/{id}` | `/members/new`, `/members/:id` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-MEM-03` | Member profile shows derived status, current membership dates, trainer & history, balance, credit, last 10 check-ins, upcoming bookings, history | M2 | — | `AC-063` | `members`, `memberships`, `trainer_assignments`, `invoices`, `payments`, `attendance`, `bookings`, `membership_events` | `GET /api/v1/members/{id}`, `GET /api/v1/members/{id}/history` | `/members/:id`, `/members/:id/history` | Owner, Manager, Reception, Trainer (assigned R) | `API`, `Playwright` |
| `FR-MEM-04` | Filter members by derived status (`active`, `frozen`, `scheduled`, `expired`, `none`), trainer, and renewal due | M2 | `D-06` | `AC-064` | `members`, `memberships`, `trainer_assignments` | `GET /api/v1/members?status=&trainerId=&renewalDue=` | `/members` | Owner, Manager, Reception, Trainer (assigned) | `API`, `DB`, `Playwright` |
| `FR-MEM-05` | Member data export (JSON or CSV) for Owner (`M2`) or signed-in Member via `/portal` (`M3`); audited | M2 / M3 | `D-29` | `AC-035`, `AC-117` | `members`, `memberships`, `invoices`, `payments`, `attendance`, `bookings`, `audit_events` | `GET /api/v1/members/{id}/export`, `GET /api/v1/portal/member/export` | `/members/:id`, `/portal` | Owner, Member (own) | `API`, `Playwright` |
| `FR-MEM-06` | Owner-approved member anonymization (`"Anonymized Member"`, `phone`/`email`/`notes` set to `NULL`); keeps linked financial/attendance rows; blocks access | M2 | `D-29` | `AC-065` | `members`, `deletion_requests`, `privacy_action_tombstones`, `audit_events` | `GET /api/v1/members/deletion-requests`, `POST /api/v1/members/{id}/anonymize` | `/members/:id`, `/portal` | Owner (approve), Member (request) | `API`, `DB`, `Playwright` |

### 1.4 Plans & Enrollment (`FR-PLN-*`, `FR-ENR-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-PLN-01` | Owner creates/edits plans; price/duration/freeze changes create immutable `plan_version`; existing memberships keep snapshot | M2 | `D-01`, `D-18` | `AC-020` | `plans`, `plan_versions`, `audit_events` | `GET/POST /api/v1/plans`, `PATCH /api/v1/plans/{id}`, `POST /api/v1/plans/{id}/versions` | `/plans` | Owner (RW), Manager/Reception (R) | `API`, `DB`, `Playwright` |
| `FR-PLN-02` | Plans show name, duration, price, freeze allowance, `active`/`archived` status; archived plans cannot be enrolled (`422`) | M2 | `D-18` | `AC-066` | `plans`, `plan_versions` | `GET /api/v1/plans`, `POST /api/v1/plans/{id}/archive` | `/plans`, `/enroll` | Owner (RW), Manager/Reception (R) | `API`, `Playwright` |
| `FR-ENR-01` | Atomic enrollment: create member (if new), create membership, create invoice + line, write `membership_events` and `audit_events` | M2 | `D-01`, `D-16`, `D-17`, `D-18` | `AC-001`, `AC-002` | `members`, `memberships`, `invoices`, `invoice_lines`, `invoice_sequences`, `membership_events`, `audit_events` | `POST /api/v1/enrollments` | `/enroll` | Owner, Manager, Reception | `Domain`, `API`, `DB`, `Playwright` |
| `FR-ENR-02` | Enrollment requires `Idempotency-Key`; retries replay stored response with no duplicates | M2 | — | `AC-005` | `idempotency_records`, `memberships` | `POST /api/v1/enrollments` | `/enroll` | Owner, Manager, Reception | `API`, `DB` |
| `FR-ENR-03` | Enrollment rejects start dates overlapping any non-cancelled membership (`btree_gist`) and reports conflicting range | M2 | — | `AC-003` | `memberships` | `POST /api/v1/enrollments` | `/enroll` | Owner, Manager, Reception | `Domain`, `API`, `DB` |

### 1.5 Renewals (`FR-REN-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-REN-01` | Renewal list shows memberships ending within `D-06` or recently expired without renewal/scheduled cancel, with last follow-up | M3 | `D-06` | `AC-067` | `memberships`, `renewal_follow_ups`, `members` | `GET /api/v1/renewals?window=&cursor=` | `/renewals` | Owner, Manager, Reception | `API`, `DB`, `Playwright` |
| `FR-REN-02` | Renewal creates new membership (`end_date + 1` or `today` if expired) + 1 invoice; idempotent per `previous_membership_id` | M2 | `D-16`, `D-18` | `AC-004`, `AC-068` | `memberships`, `invoices`, `invoice_lines`, `invoice_sequences`, `membership_events`, `idempotency_records` | `POST /api/v1/memberships/{id}/renew` | `/members/:id`, `/renewals` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-REN-03` | Record renewal follow-up outcomes (`date`, `user`, `note`); at most 1 `open` follow-up per membership; `renewed` never creates a payment | M3 | — | `AC-069` | `renewal_follow_ups`, `audit_events` | `POST /api/v1/memberships/{id}/follow-ups` *(missing close endpoint flagged)* | `/renewals` | Owner, Manager, Reception | `API`, `DB`, `Playwright` |
| `FR-REN-04` | Renewal never marks invoice paid; payment status derives strictly from `payment_allocations` | M2 | `D-15` | `AC-070` | `invoices`, `payment_allocations` | `POST /api/v1/memberships/{id}/renew` | `/members/:id`, `/billing` | Owner, Manager, Reception | `API`, `DB` |
| `FR-REN-05` | Frozen or `scheduled` memberships cannot be renewed; rejected with clear message | M2 | `D-05` | `AC-071` | `memberships` | `POST /api/v1/memberships/{id}/renew` | `/members/:id`, `/renewals` | Owner, Manager, Reception | `Domain`, `API` |

### 1.6 Freeze, Resume & Cancellation (`FR-FRZ-*`, `FR-CAN-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-FRZ-01` | Freeze requires `start_date` (>= today), `planned_resume_date`, `reason`; enforces `freeze_allowed`, `max_freeze_days`, `D-04` (30d / 2 in 365d) | M2 | `D-04`, `D-05` | `AC-008`, `AC-120`, `AC-122` | `memberships`, `freezes`, `plan_versions`, `membership_events` | `POST /api/v1/memberships/{id}/freeze`, `POST /api/v1/memberships/{id}/freezes/{freezeId}/cancel` | `/members/:id` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-FRZ-02` | Manual resume (`R`) or daily auto-resume recalculates `end_date = R + remaining_days - 1` and logs old/new end dates | M2 | `D-05` | `AC-007` | `memberships`, `freezes`, `membership_events`, `job_checkpoints`, `job_runs` | `POST /api/v1/memberships/{id}/resume`, Background lifecycle job | `/members/:id` | Owner, Manager, Reception, System job | `Domain`, `API`, `DB` |
| `FR-FRZ-03` | Cannot freeze `scheduled` membership, membership with `cancel_effective_date`, or if any later non-cancelled membership exists; max 1 open/scheduled freeze | M2 | `D-05` | `AC-072`, `AC-073`, `AC-122` | `memberships`, `freezes` | `POST /api/v1/memberships/{id}/freeze` | `/members/:id` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-CAN-01` | Immediate or scheduled cancellation records effective date; never issues automatic refunds | M2 | `D-14`, `D-15` | `AC-074` | `memberships`, `membership_events`, `audit_events` | `POST /api/v1/memberships/{id}/cancel` | `/members/:id` | Owner, Manager | `Domain`, `API`, `DB` |
| `FR-CAN-02` | Scheduled cancellation stays `active` until `cancel_effective_date` (blocking renewal/freeze/post-cutoff bookings); daily job cancels, trims `end_date`, cancels future bookings | M2 | — | `AC-113`, `AC-114` | `memberships`, `freezes`, `bookings`, `membership_events`, `audit_events` | `POST /api/v1/memberships/{id}/cancel`, Background lifecycle job | `/members/:id` | Owner, Manager, System job | `Domain`, `API`, `DB` |

### 1.7 Check-in & Attendance (`FR-CHK-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-CHK-01` | Single front-desk search & check-in screen showing derived status and unpaid balance warning before confirm | M2 | `D-07`, `D-10` | `AC-075` | `members`, `memberships`, `invoices`, `payment_allocations` | `GET /api/v1/members?q=`, `POST /api/v1/check-ins` | `/attendance` | Owner, Manager, Reception | `API`, `Playwright` |
| `FR-CHK-02` | Check-in records member, UTC timestamp, branch `gym_day`, branch, source, and operator (append-only) | M2 | `D-02`, `D-31` | `AC-009` | `attendance`, `branches` | `POST /api/v1/check-ins` | `/attendance` | Owner, Manager, Reception | `API`, `DB` |
| `FR-CHK-03` | Duplicate check-in within `D-08` (60 min) rejected under member row lock, returning first check-in's timestamp | M2 | `D-08` | `AC-014` | `attendance`, `members` | `POST /api/v1/check-ins` | `/attendance` | Owner, Manager, Reception | `API`, `DB` |
| `FR-CHK-04` | Check-in without active membership covering today blocked; Owner/Manager override allowed with required reason (`source = 'manual_override'`) | M2 | `D-07`, `D-09` | `AC-015` | `attendance`, `memberships`, `audit_events` | `POST /api/v1/check-ins`, `POST /api/v1/check-ins/overrides` | `/attendance` | Reception (blocked), Owner/Manager (override) | `API`, `DB`, `Playwright` |
| `FR-CHK-05` | Attendance list filters by `gym_day` range and `source`, explicitly labelling incomplete/imported history | M2 | `D-31` | `AC-076` | `attendance` | `GET /api/v1/attendance?from=&to=&source=&memberId=&cursor=` | `/attendance` | Owner, Manager, Reception | `API`, `Playwright` |

### 1.8 Classes & Bookings (`FR-CLS-*`, `FR-BKG-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-CLS-01` | Create classes with name, optional trainer, local start/end (stored UTC), positive capacity; trainer overlap prevented by `btree_gist` | M2 | `D-02` | `AC-077` | `classes`, `trainers` | `POST /api/v1/classes`, `PATCH /api/v1/classes/{id}` | `/classes/new`, `/classes/:id` | Owner, Manager, Reception | `API`, `DB` |
| `FR-CLS-02` | Responsive weekly schedule shows trainer, capacity, booked count, waitlist count | M2 | — | `AC-078` | `classes`, `bookings`, `trainers` | `GET /api/v1/classes?from=&to=&trainerId=&cursor=` | `/classes` | Owner, Manager, Reception, Trainer (own), Member (R) | `API`, `Playwright` |
| `FR-BKG-01` | Booking requires active/scheduled membership covering class date (not cut off by scheduled cancel) within `D-11` (14d); staff-only through M4 | M2 | `D-11`, `D-26`, `D-30` | `AC-079` | `bookings`, `classes`, `memberships` | `POST /api/v1/bookings` | `/classes/:id` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-BKG-02` | Full class places member on waitlist with sequential `waitlist_seq` under `classes` row lock | M2 | `D-13` | `AC-012` | `bookings`, `classes` | `POST /api/v1/bookings` | `/classes/:id` | Owner, Manager, Reception | `API`, `DB` |
| `FR-BKG-03` | Repeating a booking for same member & class returns existing booking without duplicate | M2 | — | `AC-010` | `bookings` | `POST /api/v1/bookings` | `/classes/:id` | Owner, Manager, Reception | `API`, `DB` |
| `FR-BKG-04` | Booking cancellation within `D-12` (2 hours before class start) records `late_cancel = true` | M2 | `D-12`, `D-30` | `AC-080` | `bookings`, `classes` | `POST /api/v1/bookings/{id}/cancel` | `/classes/:id` | Owner, Manager, Reception | `Domain`, `API` |
| `FR-BKG-05` | On booked cancellation, walk waitlisted entries by `waitlist_seq ASC`, skip ineligible (`skipped` + `skip_reason`, audited), promote 1st eligible to `booked` (audited) | M2 | `D-13` | `AC-013`, `AC-112` | `bookings`, `classes`, `memberships`, `audit_events` | `POST /api/v1/bookings/{id}/cancel` | `/classes/:id` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-BKG-06` | Cancelling a class cancels all active/waitlisted bookings, audits each, and returns affected member list | M2 | — | `AC-081` | `classes`, `bookings`, `audit_events` | `POST /api/v1/classes/{id}/cancel` | `/classes/:id` | Owner, Manager, Reception | `API`, `DB` |

### 1.9 Invoices & Payments (`FR-INV-*`, `FR-PAY-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-INV-01` | Invoices created on enrollment, renewal, or manual entry; server-computed line totals; sequential per-branch per-FY number via `invoice_sequences` | M2 | `D-01`, `D-16`, `D-17` | `AC-082` | `invoices`, `invoice_lines`, `invoice_sequences` | `POST /api/v1/invoices`, `POST /api/v1/enrollments`, `POST /api/v1/memberships/{id}/renew` | `/billing`, `/billing/invoices/:id` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-INV-02` | Invoice list/detail show number, member, dates, total, net allocated, outstanding (`total - net_allocated`), status, with filters | M2 | `D-01` | `AC-083` | `invoices`, `invoice_lines`, `payment_allocations` | `GET /api/v1/invoices`, `GET /api/v1/invoices/{id}` | `/billing`, `/billing/invoices/:id` | Owner, Manager, Reception, Member (own) | `API`, `Playwright` |
| `FR-INV-03` | Invoice void allowed only when `net_allocated_minor == 0`; requires reason | M2 | `D-15` | `AC-018`, `AC-123` | `invoices`, `payment_allocations`, `audit_events` | `POST /api/v1/invoices/{id}/void` | `/billing/invoices/:id` | Owner, Manager | `Domain`, `API`, `DB` |
| `FR-PAY-01` | Record manual payments with member, amount, method, received timestamp, ref, and allocations (default: oldest due open invoice first) | M2 | `D-01` | `AC-085` | `payments`, `payment_allocations`, `invoices` | `POST /api/v1/payments`, `GET /api/v1/payments` | `/billing`, `/billing/payments/:id` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-PAY-02` | Overpayments remain as `unallocated_minor` credit visible on member profile | M2 | `D-01` | `AC-086` | `payments`, `payment_allocations` | `POST /api/v1/payments`, `GET /api/v1/members/{id}` | `/members/:id`, `/billing/payments/:id` | Owner, Manager, Reception | `API`, `DB` |
| `FR-PAY-03` | Payment recording requires `Idempotency-Key`; duplicate returns original payment | M2 | — | `AC-006` | `idempotency_records`, `payments` | `POST /api/v1/payments` | `/billing` | Owner, Manager, Reception | `API`, `DB` |
| `FR-PAY-04` | Owner-only refunds linked to payment, require reason, bounded by refundable amount, atomically insert exact negative `payment_allocations` to rebalance invoices | M2 | `D-14`, `D-15` | `AC-016`, `AC-017`, `AC-022`, `AC-123` | `refunds`, `payments`, `payment_allocations`, `invoices`, `audit_events` | `POST /api/v1/payments/{id}/refunds` | `/billing/payments/:id` | Owner only | `Domain`, `API`, `DB`, `Playwright` |
| `FR-PAY-05` | Payment/refund UI states: `"Recorded manually. Not verified by a bank or payment provider."` | M2 | — | `AC-087` | — | — | `/billing`, `/billing/payments/:id` | Owner, Manager, Reception | `Vitest`, `Playwright` |
| `FR-PAY-06` | Payments, allocations, and refunds are DB-enforced append-only (`forge_app` SELECT/INSERT only); fixes via refund + new payment | M2 | `D-14`, `D-15` | `AC-019`, `AC-088` | `payments`, `payment_allocations`, `refunds` | `POST /api/v1/payments/{id}/refunds`, `POST /api/v1/payments` | `/billing/payments/:id` | Owner (refund), Staff (new payment) | `API`, `DB` |

### 1.10 Leads (`FR-LED-*`, M3)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-LED-01` | Create/edit leads with E.164 phone, contact, source, owner, notes, follow-up date | M3 | `D-19`, `D-34` | `AC-089` | `leads` | `GET/POST /api/v1/leads`, `PATCH /api/v1/leads/{id}` | `/leads`, `/leads/:id` | Owner, Manager, Reception | `API`, `Playwright` |
| `FR-LED-02` | Enforce lead stage state machine (`new` -> `contacted` -> `trial_booked` -> `won`; any open -> `lost`; `lost` -> `contacted`) and append `lead_activities` | M3 | `D-19` | `AC-090` | `leads`, `lead_activities` | `POST /api/v1/leads/{id}/stage`, `POST /api/v1/leads/{id}/activities` | `/leads/:id` | Owner, Manager, Reception | `Domain`, `API`, `DB` |
| `FR-LED-03` | Atomic lead conversion creating member (or linking existing phone match only after explicit confirmation), setting `converted_member_id`, `won`; idempotent | M3 | — | `AC-011`, `AC-091` | `leads`, `members`, `lead_activities`, `idempotency_records`, `audit_events` | `POST /api/v1/leads/{id}/convert` | `/leads/:id` | Owner, Manager, Reception | `API`, `DB`, `Playwright` |
| `FR-LED-04` | Filter leads by stage, source, owner, follow-up due; funnel counts derive from `lead_activities` | M3 | — | `AC-092` | `leads`, `lead_activities` | `GET /api/v1/leads?stage=&source=&ownerId=&followUpDue=` | `/leads` | Owner, Manager, Reception | `API`, `DB` |

### 1.11 Trainers, Workouts & Assessments (`FR-TRN-*`, `FR-WRK-*`, `FR-ASM-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-TRN-01` | Trainer profiles (specialty, contact, `active`/`inactive`, availability windows, assigned members); inactive trainers cannot be assigned | M2 | — | `AC-095` | `trainers`, `trainer_availability`, `audit_events` | `GET/POST /api/v1/trainers`, `PATCH /api/v1/trainers/{id}`, `GET/POST/DELETE /api/v1/trainers/{id}/availability` | `/trainers`, `/trainers/:id` | Owner/Manager (RW), Reception (R), Trainer (Own R) | `API`, `DB`, `Playwright` |
| `FR-TRN-02` | Assigning a trainer creates `trainer_assignments` row and closes prior open row (`assigned_to`); history retained and shown | M2 | — | `AC-094` | `trainer_assignments`, `members`, `trainers` | `POST /api/v1/members/{id}/trainer` | `/members/:id`, `/trainers/:id` | Owner, Manager, Reception | `API`, `DB`, `Playwright` |
| `FR-WRK-01` | Versioned workout plans; publishing locks version permanently; editing creates a new draft version | M3 | `D-24` | `AC-096` | `workout_plans`, `workout_plan_versions` | `GET/POST /api/v1/members/{id}/workout-plans`, `POST /api/v1/workout-plans/{id}/versions`, `POST /api/v1/workout-plans/{id}/versions/{versionId}/publish` | `/workouts`, `/portal` | Trainer (assigned RW), Member (own R) | `Domain`, `API`, `DB`, `Playwright` |
| `FR-ASM-01` | Assessments require active consent (`withdrawn_at IS NULL`); withdrawal blocks new assessments and immediately hides existing from operational views | M3 | `D-24`, `D-25` | `AC-032`, `AC-129` | `consents`, `assessments`, `privacy_action_tombstones`, `audit_events` | `POST /api/v1/members/{id}/consents`, `POST /api/v1/consents/{id}/withdraw`, `GET/POST /api/v1/members/{id}/assessments` | `/assessments` | Trainer (assigned RW), Member (own R) | `API`, `DB`, `Playwright` |
| `FR-ASM-02` | Server-enforced visibility per `D-24` (assigned trainer & member only; `404` for unauthorized roles including non-assigned Owners/Managers) | M3 | `D-24` | `AC-031`, `AC-097`, `AC-129` | `assessments`, `workout_plans`, `trainer_assignments` | `GET/POST /api/v1/members/{id}/assessments`, `GET/POST /api/v1/members/{id}/workout-plans` | `/assessments`, `/workouts`, `/portal` | Trainer (assigned RW), Member (own R) | `API`, `DB` |
| `FR-ASM-03` | Workout and assessment pages display non-medical, non-nutrition disclaimer | M3 | — | `AC-098` | — | — | `/workouts`, `/assessments`, `/portal` | Trainer, Member | `Vitest`, `Playwright` |

### 1.12 Expenses, Inventory & Assets (`FR-EXP-*`, `FR-STK-*`, `FR-AST-*`, `FR-MNT-*`, M3)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-EXP-01` | Append-only expenses; voiding inserts negative reversal row via `reverses_expense_id` with `reversal_reason`; original untouched | M3 | `D-01` | `AC-093` | `expenses`, `audit_events` | `GET/POST /api/v1/expenses`, `POST /api/v1/expenses/{id}/void` | `/expenses` | Owner, Manager | `API`, `DB`, `Playwright` |
| `FR-STK-01` | Inventory derives on-hand from append-only `inventory_movements`; displays `in_stock`/`low`/`out` vs `reorder_threshold`; rejects `< 0` under row lock | M3 | `D-01` | `AC-036`, `AC-084` | `inventory_items`, `inventory_movements` | `GET/POST /api/v1/inventory`, `POST /api/v1/inventory/{id}/movements` | `/inventory` | Owner/Manager (RW), Reception (R) | `Domain`, `API`, `DB`, `Playwright` |
| `FR-AST-01` | Assets store unique per-branch `asset_tag`, serial, warranty, location, status (`in_service`, `out_of_service`, `retired`); highlights `out_of_service` | M3 | — | `AC-038`, `AC-099` | `assets` | `GET/POST /api/v1/assets`, `PATCH /api/v1/assets/{id}` | `/assets` | Owner/Manager (RW), Reception (R) | `API`, `DB`, `Playwright` |
| `FR-MNT-01` | Maintenance tasks track due date, assignee, status (`open`, `in_progress`, `done`); overdue tasks surface on overview; assigned trainers can update status | M3 | — | `AC-100` | `maintenance_tasks`, `assets` | `GET/POST /api/v1/maintenance`, `PATCH /api/v1/maintenance/{id}` | `/assets`, `/overview`, `/portal` | Owner/Manager (RW), Reception (R), Trainer (assigned update) | `API`, `Playwright` |

### 1.13 Announcements (`FR-ANN-*`, M3)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-ANN-01` | Create announcements with audience (`all_staff`, `trainers`, `members`), publish window, and expiry enforced server-side | M3 | — | `AC-101` | `announcements` | `GET/POST /api/v1/announcements`, `PATCH /api/v1/announcements/{id}` | `/announcements`, `/portal` | Owner/Manager (RW), Reception/Trainer/Member (R) | `API`, `DB`, `Playwright` |

### 1.14 Insights, Reports & Exports (`FR-INS-*`, `FR-RPT-*`, M3 + M2 Member Export)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-INS-01` | Insights page displays Section 4.1 metrics with period selectors (`today`, `7d`, `30d`, `custom`) | M3 | `D-02`, `D-06`, `D-33` | `AC-102` | Aggregated queries across `memberships`, `attendance`, `invoices`, `payments`, `refunds`, `classes`, `trainer_availability`, `leads` | `GET /api/v1/insights/summary?period=`, `GET /api/v1/insights/attention-list` | `/insights` | Owner, Manager | `API`, `DB`, `Playwright` |
| `FR-INS-02` | Every chart and metric card displays period, unit, source, and limitations | M3 | `D-33` | `AC-042` | — | `GET /api/v1/insights/summary`, `GET /api/v1/overview` | `/insights`, `/overview` | Owner, Manager, Reception (`/overview`) | `Vitest`, `Playwright` |
| `FR-RPT-01` | Reports for membership status, renewals, invoices & balances, payments & refunds, attendance, class bookings, and expenses; filterable and exportable | M3 | `D-01`, `D-02` | `AC-039` | `memberships`, `invoices`, `payments`, `refunds`, `attendance`, `bookings`, `expenses` | `GET /api/v1/reports/{name}?from=&to=&format=json\|csv` | `/reports` | Owner, Manager | `API`, `DB`, `Playwright` |
| `FR-RPT-02` | Exports strictly match caller permissions, branch scope, and active filters; filename and CSV header note filters; formula injection escaped | M2 / M3 | — | `AC-040`, `AC-035` | `audit_events` *(export temp storage gap)* | `GET /api/v1/reports/{name}`, `GET /api/v1/members/{id}/export`, `GET /api/v1/portal/member/export` | `/reports`, `/members/:id`, `/portal` | Owner, Manager (scope), Member (own) | `API`, `DB` |
| `FR-RPT-03` | Every export containing personal data writes an audit event with actor, filters, row count, and timestamp | M2 / M3 | — | `AC-117` | `audit_events` | `GET /api/v1/members/{id}/export`, `GET /api/v1/portal/member/export`, `GET /api/v1/reports/{name}` | `/reports`, `/members/:id`, `/portal` | Owner, Manager, Member | `API`, `DB` |

### 1.15 Member & Trainer Portals (`FR-PRT-*`, M3)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-PRT-01` | Member portal (`/portal`) shows only signed-in member's summary, membership, invoices, bookings, attendance, workouts, assessments, self-export, deletion request | M3 | `D-24`, `D-26`, `D-29` | `AC-103`, `AC-024` | `members`, `memberships`, `invoices`, `bookings`, `attendance`, `workout_plans`, `assessments`, `deletion_requests` | `GET /api/v1/portal/member`, `GET /api/v1/portal/member/export`, `POST /api/v1/portal/member/deletion-request` | `/portal`, `/classes` | Member | `API`, `Playwright` |
| `FR-PRT-02` | Trainer portal (`/portal`) shows signed-in trainer's schedule, assigned members, assigned maintenance tasks, workouts/assessments (`D-24`) | M3 | `D-24` | `AC-104`, `AC-023` | `trainers`, `classes`, `trainer_assignments`, `maintenance_tasks`, `workout_plans`, `assessments` | `GET /api/v1/portal/trainer` | `/portal`, `/classes`, `/workouts`, `/assessments`, `/assets` | Trainer | `API`, `Playwright` |
| `FR-PRT-03` | Portal URLs and `/api/v1/portal/*` endpoints never include mutable member/trainer IDs; identity derives strictly from server session | M2 (auth) / M3 (portal) | — | `AC-023`, `AC-024` | `users`, `sessions` | `GET /api/v1/portal/*` | `/portal` | Member, Trainer | `API`, `Playwright` |

### 1.16 CSV Import (`FR-IMP-*`, M3)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-IMP-01` | Three-step CSV member import: upload & column map (5 MiB max), dry-run validation preview, Owner-confirmed apply | M3 | `D-28`, `D-34` | `AC-051` | `members` *(`import_previews` gap)* | `POST /api/v1/imports/members/preview`, `POST /api/v1/imports/{id}/apply` | `/members/import` | Owner, Manager *(conflict noted in Risk Register)* | `API`, `Playwright` |
| `FR-IMP-02` | Row-level validation errors list exact row numbers and reasons; invalid rows never silently skipped | M3 | `D-28` | `AC-051`, `AC-105` | *(`import_previews` gap)* | `POST /api/v1/imports/members/preview`, `POST /api/v1/imports/{id}/apply` | `/members/import` | Owner, Manager | `Domain`, `API`, `Playwright` |
| `FR-IMP-03` | Imported members store source ID in `members.legacy_reference` (partial unique per branch) | M3 | `D-28` | `AC-106` | `members` | `POST /api/v1/imports/{id}/apply` | `/members/import` | Owner, Manager | `API`, `DB` |
| `FR-IMP-04` | Re-importing same CSV matches by `legacy_reference` / `Idempotency-Key` and creates zero duplicates | M3 | `D-28` | `AC-052` | `members`, `idempotency_records` | `POST /api/v1/imports/{id}/apply` | `/members/import` | Owner, Manager | `API`, `DB` |

### 1.17 Branch Scope & Retention (`FR-BRN-*`, `FR-RET-*`)

| ID | Requirement Summary | Milestone | Policies (`D-`) | Acceptance Tests (`AC-`) | Primary Entities | API Endpoints | UI Routes | Roles | Test Layers |
|---|---|---|---|---|---|---|---|---|---|
| `FR-BRN-01` | Every query, command, report, export, and background job scoped to authenticated user's `user_branches`; client-supplied branch IDs ignored/rejected (`404` out-of-scope) | M2 (M3 reports) | `D-03` | `AC-107`, `AC-108`, `AC-109`, `AC-118`, `AC-119` | `user_branches`, all `branch_id` tables | All protected `/api/v1/*` endpoints | All authorized routes | All | `API`, `DB` |
| `FR-RET-01` | Scheduled retention job flags health/assessments past `D-25` (3y post last membership) for Owner-confirmed deletion/anonymization; never deletes financial/attendance rows; audited | M3 | `D-25` | `AC-116` | `assessments`, `memberships`, `job_checkpoints`, `job_runs`, `privacy_action_tombstones`, `audit_events` | `GET /api/v1/retention/due`, `POST /api/v1/retention/confirm-delete`, Background retention job | `/retention` | Owner only | `Domain`, `API`, `DB`, `Playwright` |

---

## 2. Business Policy Decisions (`D-01`–`D-34`)

| ID | Topic | Default (Governs Until Owner Signs Appendix A) | Spec Status | Owner Sign-off Gate | Impacted FRs / ACs |
|---|---|---|---|---|---|
| `D-01` | Currency | INR (`bigint` paise), `en-IN` display; stored per record; no tax inferred | OPEN | Pre-M0 / Setup | `FR-SET-01`, `FR-SET-02`, `FR-PLN-01`, `FR-ENR-01`, `FR-INV-*`, `FR-PAY-*`, `FR-EXP-01`, `FR-RPT-01` |
| `D-02` | Gym time zone | Required at first-run setup; Demo uses `Asia/Kolkata` | OPEN | Pre-M0 / Setup | `FR-SET-01`, `FR-SET-02`, `FR-CHK-02`, `FR-CLS-01`, `FR-INS-01`, `FR-RPT-01`, `AC-041` |
| `D-03` | Branches | Single branch at setup; `branch_id` enforced on all core tables | PROPOSED | Pre-M0 | `FR-SET-01`, `FR-BRN-01`, `AC-107`–`AC-109`, `AC-118`, `AC-119` |
| `D-04` | Freeze length & frequency | Max 30 days per freeze (bounded by plan `max_freeze_days`); max 2 non-cancelled freezes per rolling 365 days | OPEN | Pre-M2 | `FR-FRZ-01`, `AC-008`, `AC-120`, `AC-122` |
| `D-05` | Freeze & expiry | Clock paused; auto-resume `end_date = R + remaining_days - 1`; no charge; blocks `scheduled`/later-membership/scheduled-cancel freeze & frozen renew | OPEN | Pre-M2 | `FR-FRZ-01`–`03`, `FR-REN-05`, `AC-007`, `AC-071`–`073`, `AC-122`, `AC-133`–`135` |
| `D-06` | Renewal window | Ending within 14 days or expired within last 14 days (without renewal/scheduled cancel) | OPEN | Pre-M2 (`FR-MEM-04`) / Pre-M3 (`FR-REN-01`) | `FR-MEM-04`, `FR-REN-01`, `FR-INS-01`, `AC-064`, `AC-067` |
| `D-07` | Grace period | 0 days; check-in blocked after `end_date` | OPEN | Pre-M2 | `FR-CHK-01`, `FR-CHK-04`, `AC-015`, `AC-121` |
| `D-08` | Duplicate check-in | Second check-in within 60 minutes rejected, returning 1st timestamp | OPEN | Pre-M2 | `FR-CHK-03`, `AC-014` |
| `D-09` | Check-in without active membership | Blocked; Owner/Manager override allowed with written reason; audited | OPEN | Pre-M2 | `FR-CHK-04`, `AC-015` |
| `D-10` | Unpaid balance at check-in | Warn only on desk screen; do not block check-in | OPEN | Pre-M2 | `FR-CHK-01`, `AC-075` |
| `D-11` | Class booking window | Staff book up to 14 days ahead; member self-booking deferred to M5 | OPEN | Pre-M2 | `FR-BKG-01`, `AC-079` |
| `D-12` | Class cancellation cutoff | Allowed up to 2h before start; later sets `late_cancel = true`; no credit restoration | OPEN | Pre-M2 | `FR-BKG-04`, `AC-080` |
| `D-13` | Waitlist policy | FIFO by `waitlist_seq`; auto-promote 1st eligible on cancel; ineligible marked `skipped` with `skip_reason`; audited | OPEN | Pre-M2 | `FR-BKG-02`, `FR-BKG-05`, `AC-012`, `AC-013`, `AC-112` |
| `D-14` | Refund authority | Owner only; up to `payment.amount_minor - total_refunded`; atomic negative allocation | OPEN | Pre-M2 | `FR-PAY-04`, `FR-PAY-06`, `FR-CAN-01`, `AC-016`, `AC-017`, `AC-022`, `AC-123`, `AC-136`–`138` |
| `D-15` | Corrections | Invoices immutable; correct via void (net alloc = 0) or refund de-allocation + reissue | PROPOSED | Pre-M2 | `FR-INV-03`, `FR-PAY-04`, `FR-PAY-06`, `FR-REN-04`, `AC-018`, `AC-088`, `AC-123` |
| `D-16` | Invoice numbering & FY | Sequential per branch & FY (`INV-2026-000001`), never reused; FY start month default `4` (April) | OPEN | Pre-M0 / Setup | `FR-SET-01`, `FR-SET-02`, `FR-ENR-01`, `FR-REN-02`, `FR-INV-01`, `AC-082` |
| `D-17` | Tax | Not calculated in MVP; entered prices final | OPEN | Pre-M2 | `FR-ENR-01`, `FR-INV-01` |
| `D-18` | Price changes | Editing price creates new immutable `plan_version` for new/renewals only | OPEN | Pre-M2 | `FR-PLN-01`, `FR-PLN-02`, `FR-ENR-01`, `FR-REN-02`, `AC-020` |
| `D-19` | Trial memberships | None in MVP; leads may book a trial class, not a membership *(conflict noted in Risk Register)* | OPEN | Pre-M3 | `FR-LED-01`, `FR-LED-02`, `AC-090` |
| `D-20` | Session timeouts | 30 min idle / 12 h absolute lifetime | OPEN | Pre-M0 | `FR-ACC-04`, `FR-ACC-07`, `FR-ACC-08`, `AC-058`, `AC-128` |
| `D-21` | Password policy | Min 12 chars, no forced character classes, breached-password check where available | OPEN | Pre-M2 | `FR-ACC-01`, `FR-ACC-04`, `FR-ACC-06`, `AC-056` |
| `D-22` | Login lockout | 5 failed attempts in 15 min -> 15 min lockout; audited | OPEN | Pre-M2 | `FR-ACC-04`, `AC-029` |
| `D-23` | Last-Owner protection | At least 1 active Owner always required, transactionally enforced | PROPOSED | Pre-M2 | `FR-ACC-01`–`03`, `AC-030` |
| `D-24` | Health data visibility | Assessments & workouts visible only to member and assigned trainer (`404` otherwise, even Owner) | OPEN | Pre-M3 | `FR-WRK-01`, `FR-ASM-01`, `FR-ASM-02`, `FR-PRT-01`, `FR-PRT-02`, `AC-031`, `AC-097`, `AC-129` |
| `D-25` | Health data retention | 3 years post last membership ends -> flagged for Owner deletion; requires legal review before M3 | OPEN | **Pre-M3 release** | `FR-RET-01`, `FR-ASM-01`, `AC-116`, `AC-142` |
| `D-26` | Member portal scope | Read-only in M3; member self-booking deferred to M5 | OPEN | Pre-M3 | `FR-BKG-01`, `FR-PRT-01`, `AC-103` |
| `D-27` | Reminders & messages | Disabled until M5 provider & consent model approved | PROPOSED | Pre-M0 / M5 | `FR-SET-03`, `AC-055` |
| `D-28` | Member CSV import | Preview + mapping + explicit error listing + Owner confirm *(role alignment needed with Section 9.1)* | OPEN | Pre-M3 | `FR-IMP-01`–`04`, `AC-051`, `AC-052`, `AC-105`, `AC-106`, `AC-145` |
| `D-29` | Member deletion | Member/Owner request -> Owner-approved anonymization (`NULL` contact fields); financial/attendance kept | OPEN | Pre-M2 | `FR-MEM-05`, `FR-MEM-06`, `FR-PRT-01`, `AC-065`, `AC-142` |
| `D-30` | Bookings & credits | Time-based plans only; bookings do not consume credits; credit plans M5 | PROPOSED | Pre-M2 | `FR-BKG-01`, `FR-BKG-04` |
| `D-31` | Attendance scope | Check-in only in MVP (no check-out / visit duration) | PROPOSED | Pre-M2 | `FR-CHK-02`, `FR-CHK-05` |
| `D-32` | Device hardware | Biometric/door access out of scope until M5 | PROPOSED | Pre-M0 / M5 | `FR-SET-03`, `AC-055` |
| `D-33` | AI features | None in MVP; rule-based lists explicitly labelled as rules | PROPOSED | Pre-M0 / M5 | `FR-INS-01`, `FR-INS-02`, `AC-042` |
| `D-34` | Default country code | Required at setup per branch (e.g., `+91`); used only to normalize numbers entered without code | OPEN | Pre-M0 / Setup | `FR-SET-01`, `FR-SET-02`, `FR-MEM-02`, `FR-LED-01`, `FR-IMP-01`, `AC-115` |

---

## 3. Initial Engineering Defaults (`OV-01`–`OV-07`)

| Code | Item | Governing Default | Confirm By | Notes / Current Host Status |
|---|---|---|---|---|
| `OV-01` | Local development ports | Next.js `3000`, ASP.NET Core API `5000` | M0 | Verify no port conflicts on target dev host |
| `OV-02` | Integration-test commands | `dotnet test server/tests/Forge.Api.Tests` & `dotnet test server/tests/Forge.Database.Tests` | M2 | Blocked until .NET 10 SDK & Docker installed |
| `OV-03` | Node.js LTS pin | Node.js 24 LTS pinned in `.nvmrc` & `package.json` `engines` | M0 | **Host Mismatch:** Local host has Node `v26.13.1`; pin/install 24 LTS |
| `OV-04` | .NET solution & project names | `server/Forge.sln` and projects in Part 1 A26.2 | M0 | Blocked until .NET 10 SDK installed |
| `OV-05` | Frontend operating-mode variable | `NEXT_PUBLIC_FORGE_MODE` (`demo` or `server`) | M0 | Public non-secret config |
| `OV-06` | Response-time thresholds | p95 targets in Part 1 A10.2 (300 ms search/lookup, 500 ms overview/writes, 3 s 30d report) | M4 | Requires Owner sign-off in Appendix A & `DECISIONS.md` |
| `OV-07` | Design token colour palette | Starter WCAG 2.2 AA CSS tokens in Part 1 A24.1 | M0 | Customizable at M0 in `DECISIONS.md` |

---

## 4. Complete Acceptance Test Traceability (`AC-001`–`AC-145`, 145 Total)

Every test `AC-001`–`AC-145` belongs to **exactly one owning milestone** (`6 + 100 + 36 + 3 = 145`), verified against Section 17.

### 4.1 M1 — Demo (`6` Tests)

| ID | Scenario Summary | Linked `FR-`/`D-` | Planned Test Layer | Notes |
|---|---|---|---|---|
| `AC-043` | Browser refresh reloads cleanly on every implemented route | Sec 9.1, A3.1 | `Playwright` | Re-run as regression on new routes in M2 & M3 |
| `AC-044` | Predictable browser Back/Forward across list and detail views | A15.3 | `Playwright` | — |
| `AC-045` | Closing route-backed drawer restores parent list URL | Sec 9.5 | `Playwright` | — |
| `AC-046` | Unknown route shows `/404` page with link to Overview/Portal | Sec 9.1, A3.1 | `Playwright` | — |
| `AC-047` | Zero horizontal page scroll on main pages at 390 px width | A24.3, Sec 9.3 | `Playwright` | Re-run on new pages in M2 & M3 |
| `AC-050` | Complete core workflows in demo mode with zero server write requests | A1.1, Sec 14.1 | `Vitest`, `Playwright` | Intercept `/api/*` network calls in Playwright |

### 4.2 M2 — Server Core (`100` Tests)

| ID | Scenario Summary | Linked `FR-`/`D-` | Planned Test Layer | Notes |
|---|---|---|---|---|
| `AC-001` | Enroll new member with valid plan -> atomic member + membership + open invoice | `FR-ENR-01` | `API`, `DB` | — |
| `AC-002` | Simulated DB failure mid-enrollment rolls back member, membership, and invoice | `FR-ENR-01` | `API`, `DB` | Fault-injection test |
| `AC-003` | Enroll overlapping existing non-cancelled membership -> rejected with range | `FR-ENR-03` | `Domain`, `API`, `DB` | `btree_gist` exclusion constraint + service check |
| `AC-004` | Renew active membership near end -> `scheduled` starting day after old `end_date` + invoice | `FR-REN-02` | `Domain`, `API`, `DB` | — |
| `AC-005` | Duplicate enrollment with same `Idempotency-Key` -> single set + identical response | `FR-ENR-02` | `API`, `DB` | — |
| `AC-006` | Duplicate payment with same `Idempotency-Key` -> single payment + original response | `FR-PAY-03` | `API`, `DB` | — |
| `AC-007` | Freeze June 1 (`planned_resume` June 11), resume June 11, orig end June 30 -> July 10 | `FR-FRZ-02`, `D-05` | `Domain`, `API`, `DB` | — |
| `AC-008` | Freeze exceeding plan `max_freeze_days` or `D-04` (30d) rejected with limit | `FR-FRZ-01`, `D-04` | `Domain`, `API` | — |
| `AC-009` | Check-in active member -> `attendance` row with UTC, `gym_day`, branch, source | `FR-CHK-02`, `D-02` | `API`, `DB` | — |
| `AC-010` | Book same class twice for same member -> returns existing booking without duplicate | `FR-BKG-03` | `API`, `DB` | Partial unique index |
| `AC-012` | Book full class -> `waitlisted` with sequential `waitlist_seq` | `FR-BKG-02`, `D-13` | `API`, `DB` | Under `classes` `FOR UPDATE` |
| `AC-013` | Cancel booked seat with eligible waitlist -> 1st eligible promoted atomically + audited | `FR-BKG-05`, `D-13` | `API`, `DB` | — |
| `AC-014` | Duplicate check-in within 60 min rejected with first timestamp | `FR-CHK-03`, `D-08` | `API`, `DB` | Under `members` `FOR UPDATE` |
| `AC-015` | Check-in without active membership blocked; Owner/Manager override requires reason | `FR-CHK-04`, `D-07`, `D-09` | `API`, `DB`, `Playwright` | — |
| `AC-016` | Refund > `payment.amount_minor - refunded_minor` rejected | `FR-PAY-04`, `D-14` | `Domain`, `API` | — |
| `AC-017` | Two concurrent refunds exceeding payment -> row lock prevents over-refund | `FR-PAY-04`, `D-14` | `DB`, `API` | Concurrency barrier test |
| `AC-018` | Void invoice with positive net allocations rejected | `FR-INV-03`, `D-15` | `Domain`, `API`, `DB` | — |
| `AC-019` | Edit payment via API fails (no route); `forge_app` SQL `UPDATE`/`DELETE` rejected by PostgreSQL | `FR-PAY-06` | `DB`, `API` | Verifies all 10 append-only tables |
| `AC-020` | Update plan price -> new `plan_version`; old memberships retain snapshot | `FR-PLN-01`, `D-18` | `API`, `DB` | — |
| `AC-021` | Unauthenticated request to any protected endpoint -> `401`, zero data | Sec 11.1, App C | `API` | Automated endpoint sweep |
| `AC-022` | Reception attempts refund -> `403` | `FR-PAY-04`, `D-14` | `API` | — |
| `AC-023` | Trainer requests unassigned member by URL/API ID -> `404` | `FR-PRT-02`, `FR-PRT-03`, `D-24` | `API` | Tested via `/api/v1/members/{id}` in M2; `/portal` in M3 |
| `AC-024` | Member requests another member's invoice by ID -> `404` | `FR-PRT-01`, `FR-PRT-03` | `API` | Tested via `/api/v1/invoices/{id}` in M2; `/portal` in M3 |
| `AC-025` | Manager attempts to disable Owner or another Manager -> `403` | `FR-ACC-02`, Sec 3.2 | `API` | — |
| `AC-026` | Manager attempts to create Owner or Manager -> `403` | `FR-ACC-02`, Sec 3.2 | `API` | — |
| `AC-027` | Disable account with active session -> next request `401` | `FR-ACC-03` | `API`, `DB` | — |
| `AC-028` | Change user password -> all existing sessions revoked (`401`) | Sec 16.2, App C | `API`, `DB` | — |
| `AC-029` | 5 failed logins in 15 min -> 15 min lock, audited, valid password rejected | `D-22`, App C | `API`, `DB` | — |
| `AC-030` | Two concurrent requests disabling/demoting last active Owner -> >= 1 remains | `D-23`, App C | `DB`, `API` | Concurrency barrier test |
| `AC-033` | Unknown role value in DB or session -> fails closed | App C, A6.4 | `API` | — |
| `AC-034` | Automated inspection of all registered endpoints -> fails if non-public omits auth policy | App C, A6.4 | `API` | Reflection/EndpointDataSource test |
| `AC-035` | Member export contains only that member's rows vs DB | `FR-MEM-05`, `FR-RPT-02` | `API`, `DB` | Tested via Owner `GET /members/{id}/export` in M2 |
| `AC-041` | Check-in at 23:30 local time (different UTC date) -> stored under local `gym_day` | App C, A8.4, `D-02` | `Domain`, `API`, `DB` | — |
| `AC-048` | Keyboard-only E2E: sign in, search member, check in without mouse | App C, A24.3 | `Playwright` | — |
| `AC-049` | Go offline on authenticated page -> static shell + offline notice, zero cached business data, writes disabled | App C, A5.2, Sec 14.3 | `Playwright` | — |
| `AC-053` | `POST /api/v1/setup` after setup complete -> rejected; branch/Owner unchanged | `FR-SET-01` | `API`, `DB` | — |
| `AC-054` | Change branch time zone -> historical `gym_day` unchanged; audited | `FR-SET-02`, `D-02` | `API`, `DB` | — |
| `AC-055` | Settings with no providers configured -> shows `Not connected` | `FR-SET-03`, `D-27`, `D-32` | `API`, `Playwright` | — |
| `AC-056` | Create staff account -> temp password shown once; business routes return `403` until changed | `FR-ACC-01` | `API`, `Playwright` | — |
| `AC-057` | User attempts to change own role -> `403` | `FR-ACC-02` | `API` | — |
| `AC-058` | Idle session past `D-20` (30 min) -> `401` | `FR-ACC-04`, `D-20` | `API` | Clock abstraction test |
| `AC-059` | Account create, role change, disable -> audit events with actor & target | `FR-ACC-05` | `API`, `DB` | — |
| `AC-060` | Manager resets Reception (succeeds) vs Owner/Manager (`403`) | `FR-ACC-06` | `API` | — |
| `AC-061` | Search members by partial name, phone fragment, email, member code | `FR-MEM-01` | `API`, `DB` | — |
| `AC-062` | Duplicate branch phone rejected (showing existing code) vs Owner override with reason | `FR-MEM-02`, `D-34` | `API`, `DB` | — |
| `AC-063` | Member profile shows derived status, dates, trainer/history, balance, credit, last 10 check-ins, bookings, history | `FR-MEM-03` | `API`, `Playwright` | — |
| `AC-064` | Filter members by derived status, trainer, and renewal due | `FR-MEM-04`, `D-06` | `API`, `DB` | — |
| `AC-065` | Manager anonymize rejected; Owner anonymizes 2 members (`NULL` contact, no index collision); blocks access | `FR-MEM-06`, `D-29` | `API`, `DB`, `Playwright` | — |
| `AC-066` | Enroll with archived plan version -> `422`; hidden from picker | `FR-PLN-02` | `API`, `Playwright` | — |
| `AC-068` | Two concurrent renewals on one membership -> single renewal + invoice | `FR-REN-02` | `DB`, `API` | Partial unique index on `previous_membership_id` |
| `AC-070` | Renew membership with unpaid invoice -> renewal invoice `open`, no payment created | `FR-REN-04` | `API`, `DB` | — |
| `AC-071` | Renew frozen membership blocked; succeeds after resume | `FR-REN-05`, `D-05` | `Domain`, `API` | — |
| `AC-072` | Freeze membership with existing renewal rejected stating renewal start date | `FR-FRZ-03`, `D-05` | `Domain`, `API` | — |
| `AC-073` | Two concurrent freezes on one membership -> at most 1 open/scheduled | `FR-FRZ-03` | `DB`, `API` | Partial unique index |
| `AC-074` | Cancel membership with paid invoice -> cancelled, no automatic refund | `FR-CAN-01` | `API`, `DB` | — |
| `AC-075` | Check-in lookup shows status and unpaid balance warning before confirm | `FR-CHK-01`, `D-10` | `API`, `Playwright` | — |
| `AC-076` | Filter attendance by `gym_day` range and source; incomplete history label shown | `FR-CHK-05` | `API`, `Playwright` | — |
| `AC-077` | Overlapping class for same trainer rejected (`btree_gist`); no-trainer class allowed | `FR-CLS-01` | `API`, `DB` | — |
| `AC-078` | Weekly schedule shows trainer, capacity, booked count, waitlist count | `FR-CLS-02` | `API`, `Playwright` | — |
| `AC-079` | Book 15 days ahead or without covering membership rejected with reason | `FR-BKG-01`, `D-11` | `Domain`, `API` | — |
| `AC-080` | Cancel booking before vs within 2h cutoff -> `late_cancel` false vs true | `FR-BKG-04`, `D-12` | `Domain`, `API` | — |
| `AC-081` | Cancel class with bookings/waitlist -> all cancelled, audited, affected list returned | `FR-BKG-06` | `API`, `DB` | — |
| `AC-082` | Invoice with client total != line sum rejected or server-computed | `FR-INV-01` | `API` | `AC-139` rejects unknown/invalid fields |
| `AC-083` | Invoice `outstanding_minor` matches `total_minor - SUM(allocations)` for all non-void invoices | `FR-INV-02` | `DB`, `API` | — |
| `AC-085` | Payment without explicit allocations applies to oldest due open invoice first | `FR-PAY-01` | `Domain`, `API`, `DB` | — |
| `AC-086` | Overpayment remains as `unallocated_minor` on member profile | `FR-PAY-02` | `API`, `DB` | — |
| `AC-087` | Payment/refund screens show manual-entry disclaimer | `FR-PAY-05` | `Vitest`, `Playwright` | — |
| `AC-088` | Owner refunds mistaken payment + records correct one -> both kept, ledger reconciles | `FR-PAY-06`, `D-14`, `D-15` | `API`, `DB` | — |
| `AC-094` | Reassign member's trainer -> old closed, both retained, profile shows current | `FR-TRN-02` | `API`, `DB`, `Playwright` | — |
| `AC-095` | Assign inactive trainer rejected; trainer edit audited | `FR-TRN-01` | `API`, `DB` | — |
| `AC-107` | Branch A user requests Branch B member by ID -> `404` | `FR-BRN-01`, `D-03` | `API`, `DB` | 2-branch seed fixture |
| `AC-108` | Branch A user checks in or pays for Branch B member -> rejected, zero rows | `FR-BRN-01`, `D-03` | `API`, `DB` | — |
| `AC-109` | Client injects Branch B ID in query/body -> ignored or rejected | `FR-BRN-01`, `D-03` | `API` | — |
| `AC-110` | Owner changes user's role with active session -> next request `401` | `FR-ACC-07` | `API`, `DB` | — |
| `AC-111` | Owner lists user's sessions and revokes one -> revoked returns `401`, audited | `FR-ACC-08` | `API`, `DB` | — |
| `AC-112` | Waitlist: 1st expired (`skipped` + reason), 2nd eligible promoted (`booked`) in 1 tx; audited | `FR-BKG-05`, `D-13` | `API`, `DB` | — |
| `AC-113` | Schedule cancel in 10d -> renewal, freeze, post-cutoff booking rejected | `FR-CAN-02` | `Domain`, `API` | — |
| `AC-114` | Daily job on `cancel_effective_date` -> `cancelled`, `end_date` trimmed, future bookings cancelled | `FR-CAN-02` | `API`, `DB` | — |
| `AC-115` | Phone without country code normalized via `default_country_code`; unnormalizable rejected | `FR-MEM-02`, `D-34` | `Domain`, `API` | — |
| `AC-117` | Export member data or personal-data report writes audit event (actor, filters, count, time) | `FR-RPT-03`, `FR-MEM-05` | `API`, `DB` | Owner member export in M2; reports/portal in M3 |
| `AC-118` | Branch A user books/edits Branch B class -> rejected, zero changes | `FR-BRN-01` | `API`, `DB` | — |
| `AC-120` | Freeze without reason or on `freeze_allowed = false` rejected | `FR-FRZ-01` | `Domain`, `API` | — |
| `AC-121` | Daily lifecycle job (expiry, activation, freeze start, auto-resume) under 2 concurrent instances via advisory lock | Sec 10.6, App C | `DB` | — |
| `AC-122` | 3rd freeze in 365d, freeze `scheduled` membership, freeze with future enrollment all rejected | `FR-FRZ-01`, `FR-FRZ-03`, `D-04`, `D-05` | `Domain`, `API` | — |
| `AC-123` | Refund allocated payment with explicit de-allocation -> invoice reopens -> void succeeds | `FR-INV-03`, `FR-PAY-04`, `D-14`, `D-15` | `API`, `DB` | — |
| `AC-124` | Reuse `Idempotency-Key` with different payload hash -> `409 Conflict` | Sec 8.1, App C | `API`, `DB` | — |
| `AC-125` | `PATCH` with stale `If-Match` ETag -> `412 Precondition Failed` | Sec 8.1, App C | `API` | — |
| `AC-126` | State-changing request without valid `X-CSRF-TOKEN` -> `403 Forbidden` | A6.1, App C | `API`, `Playwright` | — |
| `AC-127` | Exceed 10 login attempts/min from 1 IP -> `429 Too Many Requests` | Sec 11.2, App C | `API` | — |
| `AC-128` | Logout revokes session; exceeding 12h absolute timeout returns `401` | `FR-ACC-04`, `D-20`, App C | `API`, `DB` | — |
| `AC-131` | CSRF bootstrap (`GET /session` -> `csrfToken`, HttpOnly cookie) and rotation on login/logout | A6.1, App C | `API`, `Playwright` | v1.3 hardening |
| `AC-132` | Session fixation prevented; role/password/(M4 MFA) privilege changes rotate/revoke sessions | A6.2, App C | `API`, `DB` | Re-verified for MFA in M4 |
| `AC-133` | Missed lifecycle worker catch-up applies all due dates in ascending order without shifting effective dates | Sec 10.7, App C | `Domain`, `DB` | — |
| `AC-134` | Lifecycle command-side reconciliation before check-in/booking/renewal/freeze when global job delayed | Sec 10.7, App C | `API`, `DB` | — |
| `AC-135` | Freeze start & planned resume both missed -> activation + resume recorded once in order; end date uses `planned_resume_date` | Sec 10.7, App C | `Domain`, `DB` | — |
| `AC-136` | Partial refund across multiple invoices -> deallocation sum equals excess exactly; extra/insufficient rejected | Sec 10.4, `D-14`, App C | `Domain`, `API`, `DB` | — |
| `AC-137` | Sequential partial refunds recompute remaining refundable/unallocated from ledger | Sec 10.4, `D-14`, App C | `Domain`, `API`, `DB` | — |
| `AC-138` | Concurrent refund vs allocation race -> row locks & constraints protect invariants | Sec 10.4, 12.2, App C | `DB` | Concurrency barrier test |
| `AC-139` | All command DTOs reject missing required, unknown fields, bad enums/dates, overlong strings, malformed JSON, server-generated fields | Sec 8.3.1, App C | `API` | Parameterized contract suite |
| `AC-140` | Stable cursor pagination under concurrent inserts; tampered/mismatched cursor -> `400`; branch scope applied | Sec 8.3.1, App C | `API`, `DB` | — |

### 4.3 M3 — Operations & Growth (`36` Tests)

| ID | Scenario Summary | Linked `FR-`/`D-` | Planned Test Layer | Notes |
|---|---|---|---|---|
| `AC-011` | Convert same lead twice concurrently -> single member created; second returns existing | `FR-LED-03` | `API`, `DB` | `converted_member_id` unique + idempotency |
| `AC-031` | Non-assigned Owner requests member's assessments -> `404` | `FR-ASM-02`, `D-24` | `API` | — |
| `AC-032` | Create assessment without active consent -> rejected | `FR-ASM-01` | `API`, `DB` | — |
| `AC-036` | Issue more stock than on hand -> rejected, unchanged | `FR-STK-01` | `Domain`, `API`, `DB` | — |
| `AC-037` | Two concurrent issues of final inventory unit -> exactly 1 succeeds | App C, `FR-STK-01` | `DB` | `FOR UPDATE` on `inventory_items` |
| `AC-038` | Mark asset `out_of_service` -> updates; linked maintenance tasks remain visible | `FR-AST-01` | `API`, `Playwright` | — |
| `AC-039` | Overview/report cash & outstanding totals reconcile identically to raw SQL | `FR-RPT-01` | `DB`, `API` | — |
| `AC-040` | Filtered report export rows and totals match filtered UI view | `FR-RPT-02` | `API`, `Playwright` | — |
| `AC-042` | Metric cards & charts display period, unit, source, limitations | `FR-INS-02`, `D-33` | `Vitest`, `Playwright` | — |
| `AC-051` | CSV preview with duplicate phone & invalid email -> listed with row numbers & reasons; 0 writes | `FR-IMP-01`, `FR-IMP-02`, `D-28` | `API`, `Playwright` | — |
| `AC-052` | Apply same CSV twice -> zero duplicate members | `FR-IMP-04`, `D-28` | `API`, `DB` | — |
| `AC-067` | Renewal list shows `D-06` window without renewal/cancel, excludes renewed | `FR-REN-01`, `D-06` | `API`, `DB` | — |
| `AC-069` | Second open follow-up on 1 membership rejected; succeeds after closing 1st | `FR-REN-03` | `API`, `DB` | Requires close follow-up endpoint |
| `AC-084` | Stock issue hitting `reorder_threshold` transitions status to `low`/`out` | `FR-STK-01` | `Domain`, `API` | — |
| `AC-089` | Create/edit lead; invalid phone rejected | `FR-LED-01`, `D-34` | `API`, `Playwright` | — |
| `AC-090` | Lead transition `new` -> `won` rejected; `lost` -> `contacted` allowed | `FR-LED-02` | `Domain`, `API` | — |
| `AC-091` | Convert lead matching existing member phone without confirmation blocked | `FR-LED-03` | `API`, `Playwright` | — |
| `AC-092` | Lead funnel counts reconcile with `lead_activities` | `FR-LED-04` | `DB`, `API` | — |
| `AC-093` | Void expense -> negative reversal row (`reverses_expense_id`); original untouched | `FR-EXP-01` | `API`, `DB` | — |
| `AC-096` | Edit published workout plan -> published immutable; new draft version created | `FR-WRK-01` | `API`, `DB` | — |
| `AC-097` | Unassigned trainer requests member's assessments -> `404` | `FR-ASM-02`, `D-24` | `API` | — |
| `AC-098` | Workout and assessment pages display non-medical/non-nutrition disclaimer | `FR-ASM-03` | `Vitest`, `Playwright` | — |
| `AC-099` | Duplicate asset tag in branch rejected; `out_of_service` highlighted | `FR-AST-01` | `API`, `DB`, `Playwright` | — |
| `AC-100` | Past-due maintenance task listed overdue on overview; assigned trainer updates `in_progress`/`done` | `FR-MNT-01` | `API`, `Playwright` | — |
| `AC-101` | Trainer-only announcement with publish/expiry window hidden from others and outside window | `FR-ANN-01` | `API`, `DB` | — |
| `AC-102` | Changing Insights period selector updates figures and period labels together | `FR-INS-01` | `Playwright` | — |
| `AC-103` | `GET /api/v1/portal/member` returns only signed-in member's records | `FR-PRT-01`, `D-26` | `API`, `Playwright` | — |
| `AC-104` | `GET /api/v1/portal/trainer` returns only assigned members and own schedule | `FR-PRT-02` | `API`, `Playwright` | — |
| `AC-105` | Confirm CSV import with valid & invalid rows -> invalid reported with row # and never skipped | `FR-IMP-02`, `D-28` | `API`, `DB` | — |
| `AC-106` | Import CSV with `legacy_reference` and re-import -> `legacy_reference` stored, 0 duplicates | `FR-IMP-03`, `D-28` | `API`, `DB` | — |
| `AC-116` | Retention job flags expired assessments for Owner delete; excludes financials; deletion audited | `FR-RET-01`, `D-25` | `API`, `DB`, `Playwright` | — |
| `AC-119` | Branch A user exports report -> zero Branch B rows | `FR-BRN-01` | `API`, `DB` | — |
| `AC-129` | Withdraw assessment consent -> hidden from trainer, new blocked; `audit_events` metadata-only | `FR-ASM-01`, `FR-ASM-02`, `D-24` | `API`, `DB` | — |
| `AC-141` | Full-screen UI/accessibility contract (debounce, URL state, preserve input, exact confirmation, chart text alt, axe WCAG AA, 390/768/1280 px, 200% zoom) | Sec 9.7, App C | `Vitest`, `Playwright` (+ axe) | Covers complete screen set |
| `AC-142` | Privacy export expiry + file cleanup; anonymized/withdrawn hidden; restore from older backup reapplies deletion state | Sec 11.9, App C | `API`, `DB`, Ops script | Backup replay re-verified with real M4 backup in M4 |
| `AC-145` | Reject > 5 MiB / malformed CSV, report every invalid row, escape CSV formula injection (`=`, `+`, `-`, `@`), zero preview writes | Sec 8.3.4, 11.4, App C | `API`, `DB` | — |

### 4.4 M4 — Production Readiness (`3` Tests)

| ID | Scenario Summary | Linked `FR-`/`D-` | Planned Test Layer | Notes |
|---|---|---|---|---|
| `AC-130` | Load test on Part 1 A10.1 dataset (5k members, 550k attendance, 15k invoices, 20k payments, 20k bookings, 100 peak concurrent sessions) meets A10.2 targets | `FR-MEM-01`, A10.1–A10.2 | `k6` / NBomber load test | Requires Owner sign-off on `OV-06` |
| `AC-143` | Backup key recovery & restore: restore encrypted backup with versioned keys, measure RPO/RTO, detect missing/wrong key | A10.4, Sec 13.3, App C | Ops rehearsal + script | Documented in `docs/RUNBOOK.md` |
| `AC-144` | Secret rotation (DB creds, protection keys) + DB outage mid-transaction -> zero partial writes, safe recovery | Sec 13.3, 18.7, App C | Fault-injection + Ops test | Documented in `docs/RUNBOOK.md` |

---

## 5. Non-Functional Requirements & Architecture Controls Matrix

| Control / Area | Source Section | Target / Requirement | Verification Mechanism | Milestone Gate |
|---|---|---|---|---|
| API p95 Latency (`OV-06`) | Part 1 A10.2, Sec 13 | Member search & lookup ≤ 300 ms; Overview/Check-in/Payment/Booking ≤ 500 ms; 30d Report ≤ 3 s | Load test on A10.1 dataset (`AC-130`) | M4 (sign-off) |
| Mobile 4G Page Load | Sec 13 | First usable screen < 3 s on throttled 4G mobile profile | Playwright network throttling test | M3 / M4 |
| Pagination & Payload Caps | A10.3, Sec 8.3.1, Sec 13 | Cursor pagination default 25, max 100; JSON ≤ 1 MiB; CSV ≤ 5 MiB; unknown query params/fields rejected (`400`/`422`) | Automated API contract suite (`AC-139`, `AC-140`, `AC-145`) | M2 / M3 |
| Availability & Backup RPO/RTO | A10.4, Sec 13, 18.2 | Daily off-host encrypted backup, 30d retention, RPO ≤ 24 h (alert > 26 h), RTO ≤ 4 h; monthly isolated restore rehearsal (alert > 35 d) | Restore rehearsal + `AC-142`, `AC-143` | M4 |
| Accessibility | A24.3, Sec 9.7, 13 | WCAG 2.2 AA (≥ 4.5:1 text, ≥ 3:1 UI), 44×44 px mobile targets, 390/768/1280 px & 200% zoom, keyboard-only operability | `@axe-core/playwright` + manual/Playwright (`AC-047`, `AC-048`, `AC-141`) | M1, M2, M3 |
| Browser Compatibility | A13, Sec 13, 13.3 | Latest 2 versions Chrome, Edge, Firefox, Safari + Android Chrome, iOS Safari | Multi-browser Playwright / compatibility matrix | M4 |
| Time Zones & DST | A8.4, Sec 10.7 #10, Sec 13 | UTC `timestamptz` for instants; `branches.time_zone` `date` for `gym_day`; IANA TZ DB for DST | Unit + boundary tests (`AC-041`, `AC-133`) | M2 |
| Security & SSR Isolation | A3.6, A6, Sec 11, App F.2 | HttpOnly/Secure/SameSite=Lax cookies; `IAntiforgery` request token; strict CSP; no RSC shared cache for private data; no secrets in `NEXT_PUBLIC_*` | CI bundle scan, header/CSP check, `AC-021`, `AC-126`, `AC-131`, `AC-132`, App F.2 #1–12 | M0, M2, M4 |
| Database Immutability & Concurrency | A8.1–8.2, Sec 12 | `forge_migrator` vs `forge_app` (`SELECT, INSERT` only on 10 append-only tables); `btree_gist`; `FOR UPDATE` deterministic lock order; `READ COMMITTED` | `Forge.Database.Tests` (`AC-017`, `AC-019`, `AC-030`, `AC-037`, `AC-138`) | M2, M3 |
| Observability & Zero-PII Audit | A11, A34.5, Sec 11.7–11.8, 13.3 | Structured JSON logs with OTel `traceId`; `/api/v1/health`; zero secrets/PII/health content in logs or `audit_events` | Automated log/audit payload assertions (`AC-129`, App F.2 #12) | M0, M2, M4 |
| OpenAPI & Type Sync | A2.1, Sec 8.3.5, App F.2 #10 | OpenAPI snapshot from ASP.NET Core; generated TS types compiled cleanly; CI fails on drift | CI OpenAPI diff + `tsc --noEmit` | M0, M2, M3 |
| Engineering Governance | A34.1–A34.5 | Pre-feature contract docs; schema/financial/lifecycle/API review gates; pin versions & lockfiles; honest `STATUS.md` | Milestone gate reviews | M0–M4 |

---

## 6. UI Route Inventory (`Section 9.1`, 39 Routes)

| Route | Purpose | Milestone | Permitted Roles | Backing API Endpoints |
|---|---|---|---|---|
| `/login` | Sign in | M0 / M2 (M1 demo switcher) | All | `GET /api/v1/session`, `POST /api/v1/auth/login` |
| `/setup` | First-run setup | M2 | Uninitialized only | `GET /api/v1/setup/status`, `POST /api/v1/setup` |
| `/overview` | Staff daily dashboard | M1 (demo), M2 (server), M3 (MNT/ops widgets) | Owner, Manager, Reception | `GET /api/v1/overview` |
| `/members` | Member list and search | M1 (demo), M2 (server) | Owner, Manager, Reception, Trainer (assigned) | `GET /api/v1/members` |
| `/members/new` | Add member | M1 (demo), M2 (server) | Owner, Manager, Reception | `POST /api/v1/members` |
| `/members/:id` | Member profile | M1 (demo), M2 (server) | Owner, Manager, Reception, Trainer (assigned R) | `GET/PATCH /api/v1/members/{id}`, freeze/resume/cancel/renew/trainer/anonymize/export |
| `/members/:id/history` | Membership & event history | M1 (demo), M2 (server) | Owner, Manager, Reception | `GET /api/v1/members/{id}/history` |
| `/members/import` | CSV member import | M3 | Owner, Manager *(see Risk Register)* | `POST /api/v1/imports/members/preview`, `POST /api/v1/imports/{id}/apply` |
| `/enroll` | Enrollment wizard | M1 (demo), M2 (server) | Owner, Manager, Reception | `POST /api/v1/enrollments`, `GET /api/v1/plans`, `GET /api/v1/trainers` |
| `/attendance` | Check-in and attendance list | M1 (demo), M2 (server) | Owner, Manager, Reception | `POST /api/v1/check-ins`, `POST /api/v1/check-ins/overrides`, `GET /api/v1/attendance` |
| `/classes` | Weekly schedule | M1 (demo), M2 (server) | Owner, Manager, Reception, Trainer (own), Member (R) | `GET /api/v1/classes` |
| `/classes/new` | Create class | M1 (demo), M2 (server) | Owner, Manager, Reception | `POST /api/v1/classes` |
| `/classes/:id` | Class detail, bookings, waitlist, skipped | M1 (demo), M2 (server) | Owner, Manager, Reception, Trainer (own R), Member (R) | `GET /api/v1/classes/{id}/bookings`, `PATCH/cancel` class, `POST /bookings`, `POST /bookings/{id}/cancel` |
| `/renewals` | Renewal list and follow-ups | M1 (demo preview) / M3 (server) | Owner, Manager, Reception | `GET /api/v1/renewals`, `POST /api/v1/memberships/{id}/follow-ups`, `POST /api/v1/memberships/{id}/renew` |
| `/billing` | Invoices and payments list | M1 (demo), M2 (server) | Owner, Manager, Reception | `GET/POST /api/v1/invoices`, `GET/POST /api/v1/payments` |
| `/billing/invoices/:id` | Invoice detail | M1 (demo), M2 (server) | Owner, Manager, Reception | `GET /api/v1/invoices/{id}`, `POST /api/v1/invoices/{id}/void` |
| `/billing/payments/:id` | Payment detail & Owner refunds | M1 (demo), M2 (server) | Owner, Manager (R), Reception (R), Owner (refund) | `POST /api/v1/payments/{id}/refunds` *(missing `GET /api/v1/payments/{id}`)* |
| `/plans` | Membership plans and versions | M1 (demo), M2 (server) | Owner (RW), Manager/Reception (R) | `GET/POST /api/v1/plans`, `PATCH /api/v1/plans/{id}`, `POST /versions`, `POST /archive` |
| `/leads` | Lead list and funnel | M3 | Owner, Manager, Reception | `GET/POST /api/v1/leads` |
| `/leads/:id` | Lead detail and conversion | M3 | Owner, Manager, Reception | `PATCH`, `POST /stage`, `POST /activities`, `POST /convert` *(missing `GET /api/v1/leads/{id}`)* |
| `/trainers` | Trainer directory | M1 (demo), M2 (server) | Owner, Manager, Reception (R) | `GET/POST /api/v1/trainers` |
| `/trainers/:id` | Trainer profile, availability, schedule | M1 (demo), M2 (server) | Owner, Manager, Trainer (own) | `PATCH /trainers/{id}`, `GET/POST/DELETE /trainers/{id}/availability` *(missing `GET /api/v1/trainers/{id}`)* |
| `/workouts` | Workout plans | M3 | Trainer (assigned RW), Member (own R) *(+ assigned Owner/Mgr per `D-24`)* | `/api/v1/members/{id}/workout-plans*` *(missing list/draft-edit endpoints)* |
| `/assessments` | Assessments and consent | M3 | Trainer (assigned RW), Member (own R) *(+ assigned Owner/Mgr per `D-24`)* | `/api/v1/members/{id}/consents*`, `/api/v1/members/{id}/assessments` *(missing `GET consents` & list)* |
| `/expenses` | Expenses | M3 | Owner, Manager | `GET/POST /api/v1/expenses`, `POST /api/v1/expenses/{id}/void` |
| `/inventory` | Inventory items & movements | M3 | Owner, Manager, Reception (R) | `GET/POST /api/v1/inventory`, `POST /api/v1/inventory/{id}/movements` *(missing `PATCH`)* |
| `/assets` | Assets & maintenance | M3 | Owner, Manager, Reception (R), Trainer (assigned MNT) | `GET/POST/PATCH /api/v1/assets`, `GET/POST/PATCH /api/v1/maintenance` |
| `/announcements` | Announcements | M3 | Owner/Manager (RW), Reception/Trainer/Member (R) | `GET/POST /api/v1/announcements`, `PATCH /api/v1/announcements/{id}` |
| `/insights` | Metrics and charts | M3 | Owner, Manager | `GET /api/v1/insights/summary`, `GET /api/v1/insights/attention-list` |
| `/reports` | Report builder and exports | M3 | Owner, Manager | `GET /api/v1/reports/{name}` |
| `/accounts` | User accounts & session mgmt | M2 | Owner, Manager (limited) | `GET/POST/PATCH /api/v1/users*`, `sessions*` |
| `/settings` | Workspace & policy settings | M2 | Owner (RW), Manager (R) | `GET/PATCH /api/v1/settings` |
| `/audit` | Metadata audit log | M2 | Owner | `GET /api/v1/audit` |
| `/retention` | Health retention review & delete | M3 | Owner | `GET /api/v1/retention/due`, `POST /api/v1/retention/confirm-delete` |
| `/admin/reconciliation` | Financial reconciliation incidents | M3 | Owner | `GET /api/v1/admin/reconciliation-incidents`, `POST .../resolve` |
| `/portal` | Member or Trainer self-service home | M3 | Member, Trainer | `GET /api/v1/portal/member`, `/export`, `/deletion-request`, `GET /api/v1/portal/trainer` |
| `/offline` | Static offline notice | M0 / M1 / M2 | All | None (service worker fallback) |
| `/403` | Forbidden page | M0 / M1 / M2 | All | None |
| `/404` | Not-found page | M0 / M1 / M2 | All | None |

---

## 7. Identified Specification Gaps Requiring Contract Closure Before Coding

*(Detailed risk assessment and mitigations live in [TECHNICAL_RISK_REGISTER.md](file:///d:/AI_Projects/Forge-Project/TECHNICAL_RISK_REGISTER.md).)*

1. **Missing API Endpoints in Section 8.2:**
   - `GET /api/v1/payments/{id}` (required by `/billing/payments/:id`)
   - `GET /api/v1/trainers/{id}` (required by `/trainers/:id`)
   - `GET /api/v1/leads/{id}` (required by `/leads/:id`)
   - `GET /api/v1/classes/{id}` (or combined detail in `/classes/{id}/bookings`)
   - `GET /api/v1/plans/{id}` (or nested versions in `GET /api/v1/plans`)
   - `POST /api/v1/memberships/{id}/follow-ups/{followUpId}/close` or `PATCH` (required by `AC-069`)
   - `GET /api/v1/members/{id}/consents` (to check consent status before creating assessment)
   - `PATCH /api/v1/workout-plans/{id}/versions/{versionId}` + `GET /api/v1/workout-plans` / `GET /api/v1/assessments` (for `/workouts` & `/assessments` standalone views)
   - `PATCH /api/v1/inventory/{id}` (needed because `inventory_items` carries `version` for ETag edits)
   - `POST /api/v1/members/{id}/deletion-requests` & `POST /api/v1/members/deletion-requests/{requestId}/reject` (`deletion_requests.status` includes `rejected`; Section 3.2 allows Owner deletion request)
   - `GET /api/v1/exports/{exportId}` (short-lived 15-min authenticated export download per Section 11.9 & `AC-142`)
   - M4 Owner MFA endpoints (`enroll`, `verify`, `challenge`, `recovery-codes`)
2. **Missing Request DTOs in Section 8.3.3:**
   - `POST /api/v1/enrollments` lacks `"memberId": string|null` for enrolling existing members (`none`/`cancelled`/`expired`).
   - `POST /api/v1/invoices` and `POST /api/v1/invoices/{id}/void` DTOs omitted from table 8.3.3.
   - `POST /api/v1/auth/change-password`, `POST /api/v1/users`, `PATCH /api/v1/users/{id}`, `PATCH /api/v1/settings`, and MFA login step omitted from table 8.3.3.
   - `GET /api/v1/reports/{name}` per-report filter allowlists omitted from Section 8.2.
3. **Missing Database Entities in Section 6.2:**
   - `member_sequences` (concurrency-safe `M-000123` generation), `setup_tokens`, `import_previews`, `export_artifacts` (15-min/24h lifecycle), `mfa_credentials` & `mfa_recovery_codes` (M4), `legal_holds` & `data_subject_requests` (Section 11.9), and ASP.NET Core `data_protection_keys` persistence.
