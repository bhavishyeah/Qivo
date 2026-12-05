# Testing

## Unit tests

`pnpm --filter ./apps/api test` and `pnpm --filter ./apps/web test` run the mocked unit suites. `pnpm --filter ./apps/web test:e2e` runs the Playwright suite against a mocked API.

## Real Postgres integration suite (opt-in)

`pnpm --filter ./apps/api test:integration` runs `apps/api/test/integration/**` against a real Postgres. It is never part of `pnpm test`.

- **Required:** `TEST_DATABASE_URL`, a Postgres URL whose user can `CREATE DATABASE`. The suite creates a fresh database `qivo_it_<time>_<rand>` on that server, applies every migration with `prisma migrate deploy`, and drops the database afterwards. Your own data is never touched.
- **Safety:** the harness exits before connecting if the URL is missing, matches `supabase`, `railway`, `rlwy.net` or `neon.tech`, or `NODE_ENV=production`. Never point it at a real database.
- **Throwaway server, option 1 (Windows, needs `initdb` and `pg_ctl` on PATH):** `powershell -File apps/api/test/integration/test-db.ps1 start` starts a cluster on port 54329 in the temp directory. Then set `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:54329/postgres`. Run `... test-db.ps1 stop` to remove it.
- **Option 2 (Docker):** `docker compose -f docker-compose.test.yml up -d`, then `TEST_DATABASE_URL=postgresql://qivo_test:qivo_test@127.0.0.1:54329/qivo_test`.
- Email, Cloudinary, Razorpay, Turnstile and Sentry settings are blanked for the run, so nothing external is called. Webhook tests only assert that delivery rows are recorded.
- Coverage: auth and Origin checks, every question type, publishing and versions, public submit validation, capacity under 20 parallel submits, manual UPI and duplicate UTR, the payments allow-list, sharing roles, reports (dedupe, rate limit, auto-flag), account deletion and export, webhook delivery records. The run takes about a minute.

## Integration test coverage (sections D and E)

New integration test files added in `apps/api/test/integration/`:

- **organisations.test.ts**: Registration (PENDING creation, /mine response, duplicate-PENDING block, 3-per-24h rate limit, movable forms listing). Approval workflow (workspace created, forms moved, slug intact, response/webhook kept, applicant is OWNER, second approve is 409, rollback on slug collision, foreign/deleted forms skipped). Suspension gating (GET and POST public paths return 403 FORM_UNAVAILABLE when org is SUSPENDED; owner can still view). Admin Pass grant/revoke (plan changes immediately, audit rows contain platform workspaceId, idempotent grant). deleteAccount blocked for active org. Re-apply after rejection.

- **billingNotice.test.ts**: DUE_SOON notice when paidUntil is within the 7-day lead window. No second notice for the same phase/paidUntil key. GRACE notice when paidUntil is in the past within the 3-day grace window. LAPSED notice after grace period. WAIVED org never gets a notice. Extension resets the cycle (clears lastBillingNoticeKind).

- **migrations.test.ts**: Provisions a second throwaway DB with only the pre-org migrations (up to `20261122000000_add_form_reports`), seeds old-shape rows (User, PERSONAL Workspace, PUBLISHED Form with manualUpi.enabled=true in schema JSON, FormResponse, Webhook), applies the full migration set, then asserts: Organisation table is empty, Workspace.kind='PERSONAL', User.passGrantedAt IS NULL, Form is still PUBLISHED with manualUpi.enabled=true, response intact, webhook intact, new columns (passSource, kind) exist.

## Drift check

To verify that the Prisma schema matches the database after migrations, run:

```powershell
cd c:\Qivo
$env:DIRECT_URL = "postgresql://postgres@127.0.0.1:54329/postgres"
$env:DATABASE_URL = $env:DIRECT_URL
node apps/api/node_modules/prisma/build/index.js migrate diff `
  --from-migrations prisma/migrations `
  --to-schema-datamodel prisma/schema.prisma `
  --shadow-database-url $env:DATABASE_URL `
  --script
```

Exit code 0 and an empty diff means no drift. If it outputs SQL, your schema and migrations are out of sync.

**Note on the Prisma CLI:** The interactive `pnpm exec prisma` may time out in some shell environments. Use `node apps/api/node_modules/prisma/build/index.js` directly as a workaround.

## Admin setup after deploy

1. Set `PLATFORM_ADMIN_EMAILS` to your email address in the Railway environment.
2. Sign up on the live site with that email (or promote an existing account).
3. Navigate to `/admin` to access the admin panel.
4. To test org approval: register a test institution at `/organisations/register`, then approve it in the admin panel's Organisations tab.
5. Email notifications use Resend sandbox: in sandbox mode only the domain owner's address receives emails. Applicants will receive in-app notifications but not emails until a sending domain is verified.
