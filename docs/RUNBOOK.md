# Forge operations runbook

## Release and rollback

1. Run CI against a disposable database. For a schema change, verify an encrypted backup before applying the migration.
2. Review the SQL and run `supabase db push --remote --dry-run` against the intended project. Apply the migrations with `supabase db push --remote` after reviewing the target and pending files.
3. Follow the [Cloudflare deployment guide](SUPABASE_CLOUDFLARE.md). Build the production Worker, verify the bundle, and deploy it.
4. Check `/api/health` and `/api/v1/health`. Verify HTTPS sign-in, Owner MFA, branch switching, a booking, a ledger entry, and CSV preview and apply.
5. If the release fails, review the Worker deployment logs and correlate API failures by `X-Correlation-ID`. Roll the Worker back to the previous known-good version if it can use the current database schema. If the schema is incompatible, hold writes and review a forward fix or an isolated restore before switching traffic.

## Database, maintenance, and reconciliation

- If `/api/health` works and `/api/v1/health` returns `503`, check the Supabase project status, the restricted database role, and Hyperdrive connectivity. For local Node.js, check the CA path and the TLS settings in `FORGE_DATABASE_URL`.
- Inspect the `forge-maintenance` history in Supabase Cron after a maintenance failure. The scheduled function is `forge.run_maintenance()`. Use the database operator connection to run it after the cause is resolved, then confirm that the next scheduled run succeeds.
- Inspect reconciliation results and associated entries in the Forge UI. Preserve the audit trail by using the supported allocation, reversal, and refund actions for accounting corrections.
- The UI lists disconnected integrations in Settings. Verify any integration in an isolated environment before enabling it for staff.

## Credentials and access recovery

- Keep the Supabase secret key, app signing secret, and database credentials in platform secrets or the operator secret store. For a leaked Supabase key, replace it in each consumer, verify the replacement, and retire the leaked key in API Keys.
- Coordinate database password changes with Hyperdrive and the Edge Function. A planned update to an initialized database can use `npm run supabase:setup -- --configure-runtime --configure-import` with the new operator-managed role passwords.
- Add a new MFA key version before switching `FORGE_MFA_KEY_ID`. Keep old keys available while stored credentials reference them. An Owner can use a recovery code once, and another authorized Owner can reset MFA for the affected account.
- For a compromised account, disable it from Forge, revoke its sessions, and rotate the credential before restoring access. Use the audit log to identify the affected branch and operations.

## Backup and restore

Use the [encrypted backup commands](SUPABASE_CLOUDFLARE.md#verify-and-recover) to create and verify backups and retain privacy tombstones separately. Store the keyring separately from the backup files.

### Scheduled backups and uptime (Phase 0)

`.github/workflows/nightly-backup.yml` runs every night at 02:00 IST. It creates and verifies an encrypted backup plus a separate privacy-tombstone archive, then uploads both to a private Cloudflare R2 bucket under `daily/YYYY/MM/DD/` and `tombstones/YYYY/MM/DD/`. Until its secrets exist it only prints a warning and stays green, so check that a run actually uploaded. If the database step fails, the log shows pg_dump's own error with passwords and connection strings removed.

One-time setup:

1. In Cloudflare, create a private R2 bucket (e.g. `forge-backups`) and an R2 API token with Object Read & Write on that bucket only.
2. On the bucket, add a lifecycle rule that deletes objects older than 30 days. This keeps 30 nightly backups and stays inside the 10 GB free tier.
3. In GitHub, add repository secrets: `FORGE_MIGRATION_DATABASE_URL` (session-pooler URL for the backup role; the direct host is IPv6-only without Supabase's IPv4 add-on, and GitHub's runners can't reach IPv6; any `sslrootcert` in it is ignored on the runner), `FORGE_DATABASE_CA_CERT` (the whole text of Supabase's CA certificate, `prod-ca-2021.crt` from Database Settings → SSL Configuration; the workflow writes it to the runner so pg_dump can keep `sslmode=verify-full`), `FORGE_BACKUP_KEYS` and `FORGE_BACKUP_KEY_ID` (same keyring format as local backups; keep a copy offline, a backup without its key cannot be restored), `R2_ACCOUNT_ID`, `R2_BACKUP_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
4. Run the workflow once with "Run workflow" and check the bucket.

`.github/workflows/uptime.yml` calls `/api/v1/health` hourly. It checks `https://forge.belite-center.workers.dev/api/v1/health` unless the repository variable `FORGE_HEALTH_URL` names another address (set it when you move to a custom domain). The check fails unless the health response says `"database":"connected"`.

Supabase Free pauses a project with too little user database activity over 7 days. Three things query the database without anyone using the app: the Worker's Cron Trigger every 2 minutes (the access scheduler, as long as `FORGE_APP_SECRET` is set on the Worker), this hourly health check (`SELECT 1` through Hyperdrive, whose query cache is off), and the nightly `pg_dump` backup through the session pooler. Each on its own is more than Supabase's "a few user requests to the database each day". GitHub turns off scheduled workflows in a public repository after 60 days with no commits, and emails before it does; the Worker cron keeps running either way. Only the Pro plan rules out pausing completely. GitHub emails repository admins when either workflow fails. For faster alerts, a free external monitor (for example UptimeRobot's 5-minute checks with email or Telegram) can watch the same URL.

Restore into an empty, migrated rehearsal project. The restore command authenticates the backup and replays later privacy tombstones before committing. Check the ledger totals, Auth sign-in, branch access, and privacy outcomes before switching traffic. Record the backup time, restored data timestamp, recovery duration, and any discrepancies.
