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
