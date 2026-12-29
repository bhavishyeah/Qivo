# Deployment Guide

## Live setup (as deployed)

```
Frontend (Vercel)  →  API (Railway, Docker)  →  PostgreSQL (Supabase)
qivo-web-dusky        qivo-production-587a       aws-0-ap-south-1.pooler
.vercel.app           .up.railway.app            .supabase.com
```

- **Frontend**: Vite SPA on Vercel (static, CDN).
- **API**: Node/Express on Railway, built from `apps/api/Dockerfile`.
- **Database**: Supabase Postgres (pooled URL for the app, direct URL for migrations).

---

## Routine redeploy (the normal flow)

Both services auto-deploy from the `main` branch on push.

```bash
git add .
git commit -m "your change"
git push origin main
```

- **API (Railway)**: rebuilds the Docker image, runs migrations via the
  entrypoint, then starts. Watch Deploy Logs for
  `Qivo API running on 0.0.0.0:<PORT>`.
- **Web (Vercel)**: rebuilds automatically. Note: `VITE_*` values are baked in
  at build time, so a redeploy is required to pick up any env var change.

### Verify after deploy
- `https://qivo-production-587a.up.railway.app/api/health` → `{"success":true,...}`
- `https://qivo-production-587a.up.railway.app/api/db-health` → `{"database":"connected"}`
- Load the Vercel site, log in with DevTools open, confirm the `/api/auth/*`
  request hits Railway and returns 200 with no CORS error.

---

## Adding a database migration

1. Edit `prisma/schema.prisma`.
2. Create the migration locally (needs a DB connection via `DIRECT_URL`):
   ```bash
   pnpm exec prisma migrate dev --name your_change
   ```
3. Commit the generated folder under `prisma/migrations/` together with the
   schema change, then push. The Railway entrypoint runs `prisma migrate deploy`
   on boot, applying it automatically.

Never edit an already-applied migration; add a new one.

> **Pending migrations as of this writing** (apply automatically on the next
> Railway boot via the entrypoint — no manual step):
> `20260926000000_add_form_shared_notification_type`,
> `20260926000100_add_form_share`, `20260927000000_add_form_last_digest_sent_at`,
> `20260928000000_add_form_template`, `20260929000000_add_webhooks`,
> `20260930000000_add_payments`. If a migration fails on boot, the entrypoint
> logs a warning and still starts the server — check Deploy Logs for
> `prisma migrate deploy` output after the first deploy.

---

## Razorpay payments — first-time setup & live test

Payments are **code-complete but were never validated against live Razorpay**
(built while the deploy was down). After deploying, validate end-to-end with
**TEST keys first**, then switch to live.

> ⚠️ **`PAYMENTS_ALLOWED_OWNER_EMAILS` FAILS CLOSED.** Razorpay uses ONE set of
> keys (the platform owner's account), so payments only work for workspaces
> whose **owner account email** is in this comma-separated, case-insensitive
> list. If it is unset or empty, **payments are OFF FOR EVERYONE, including the
> owner**. Set it on Railway to the email you log into Qivo with **BEFORE
> deploying** the change that introduced it. Confirm with `GET /api/health`
> → `payments.allowListConfigured: true` (booleans only; emails are never shown).
> Forms that already had payments enabled in other workspaces show
> "Payments are temporarily unavailable" to respondents and never accept a free
> submission; already-captured payments still reconcile via the webhook.

### Setup
1. On Railway (API), set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and
   `RAZORPAY_WEBHOOK_SECRET`. Use **test-mode** keys first (`rzp_test_...`).
2. In the Razorpay dashboard, add a **webhook** pointing at
   `https://<api-domain>/api/forms/public/razorpay/webhook`, subscribe to
   `payment.captured` and `order.paid`, and set its secret to the same value as
   `RAZORPAY_WEBHOOK_SECRET`.
3. Redeploy / confirm `GET /api/health` shows `payments.configured: true` and
   `payments.webhookConfigured: true`.

### Live-test checklist (do with TEST keys)
- [ ] Create a form, open **Settings → Payment**, enable it, set a fixed INR
      amount, save. Publish the form.
- [ ] Open the public form; the submit button shows **Pay ₹X & Submit**.
- [ ] Pay using a Razorpay **test** card/UPI. Checkout should open (confirm the
      CSP didn't block it — Razorpay domains are allow-listed in `vercel.json`
      and `nginx.conf`).
- [ ] On success, confirm the response **is saved** and a `Payment` row is
      recorded (status verified); a bad/cancelled payment saves **no** response.
- [ ] Confirm the Razorpay webhook was received (reconciliation) and is
      idempotent — a replayed webhook creates no duplicate.
- [ ] Confirm a free (non-payment) form still submits unchanged.
- [ ] Only then swap in **live** keys and repeat a single real low-value payment.

Amounts are stored and sent to Razorpay in **paise** (₹1 = 100). The server is
the sole authority on the amount (from form settings) — a client-sent amount is
never trusted.

---

## Environment variables

**Railway (API service)** — set in the service, not in `.env.example`:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Supabase **pooled** URL (port 6543, `?pgbouncer=true`) |
| `DIRECT_URL` | Supabase **direct** URL (port 5432) — used by migrations |
| `NODE_ENV` | `production` |
| `WEB_URL` | Vercel URL, no trailing slash. Comma-separate for multiple origins. |
| `SESSION_COOKIE_NAME` | `qivo_session` |
| `SESSION_DAYS` | `30` |
| `RESPONSE_EDIT_SECRET` | **Set a strong random value** (e.g. `openssl rand -hex 32`). Signs same-session response-edit tokens. If unset, a public dev default is used and a warning is logged — edit tokens become forgeable on forms with editing enabled. |
| `RESEND_API_KEY` | Resend key (optional; email + form-share invites skipped if unset) |
| `EMAIL_FROM` | Sender address (optional; defaults to `Qivo Forms <onboarding@resend.dev>`) |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID (optional) |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name (for file uploads + signatures; not secret) |
| `CLOUDINARY_API_KEY` | Cloudinary API key (not secret) |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret — **server-side only, never exposed to the frontend** |
| `RAZORPAY_KEY_ID` | Razorpay key id (publishable; sent to the client for Checkout). Payments disabled if unset. |
| `RAZORPAY_KEY_SECRET` | Razorpay key secret — **server-side only.** Creates orders + verifies payment signatures. |
| `PAYMENTS_ALLOWED_OWNER_EMAILS` | **Fails closed.** Comma-separated, case-insensitive owner emails allowed to use Razorpay payments. Unset/empty = payments off for everyone (including you). Set to your Qivo login email BEFORE deploying. |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook signing secret — **server-side only.** Verifies the reconciliation webhook; if unset the webhook is dropped (logged). |
| `PORT` | **leave unset** — Railway injects it (currently 8080) |

> **Optional-feature degradation:** `RESEND_*`, `CLOUDINARY_*`, `GOOGLE_CLIENT_ID`, and `RAZORPAY_*` are all optional — each feature no-ops gracefully when its keys are unset (email, uploads, Google sign-in, payments respectively). The app boots fine without any of them. `DATABASE_URL` is the only hard-required var.
>
> **Config check:** `GET /api/health` returns booleans for which integrations are configured (`payments.configured`, `payments.webhookConfigured`, etc.) — handy to confirm env vars landed after a deploy.

**Vercel (web project)** — build-time, keep the `VITE_` prefix (these are public):

| Variable | Value |
|---|---|
| `VITE_API_URL` | `https://qivo-production-587a.up.railway.app` |
| `VITE_GOOGLE_CLIENT_ID` | same as `GOOGLE_CLIENT_ID` (optional) |

If the Vercel domain changes, update `WEB_URL` on Railway to match (CORS).
If the Railway domain changes, update `VITE_API_URL` on Vercel and **redeploy**.

---

## Gotchas learned during the first deploy

- **Port must match.** Railway injects `PORT` (8080). The app honors it, and the
  domain's **target port must equal that** (Settings → Networking → 8080).
  A mismatch shows as a `502` with `x-railway-fallback: true`.
- **No custom Start Command in Railway.** Leave it empty so the Dockerfile
  `CMD ["./docker-entrypoint.sh"]` runs. A stale UI Start Command overrides both
  railway.json and the Dockerfile.
- **`prisma generate` at build time** must not require `DIRECT_URL`
  (`prisma.config.ts` reads it lazily via `process.env`).
- **`prisma` CLI is a prod dependency** (root `package.json`) so it survives
  `pnpm install --prod` and can run migrations at runtime.
- **`docker-entrypoint.sh` must stay LF** (enforced by `.gitattributes`) or it
  won't run in the Alpine container.
- **Don't put secrets behind `VITE_`** — that prefix exposes values to the
  browser. `VITE_API_URL` and the Google client ID are public, so they're fine.
- **`.env.example` is committed** — keep placeholders only, never real secrets.

---

## Legacy reference (original plan — Railway Postgres)

The steps below were the initial plan before switching to Supabase + Docker.
Kept for reference.

---

## Step 1: Push to GitHub

```bash
git add .
git commit -m "feat: complete V1"
git push origin main
```

---

## Step 2: Deploy API on Railway

1. Go to https://railway.app → Sign in with GitHub
2. Click **"New Project"** → **"Deploy from GitHub Repo"**
3. Select your `Qivo` repository
4. In the service settings:
   - **Root Directory**: leave empty (deploy from repo root)
   - **Builder**: `Dockerfile`
   - **Dockerfile Path**: `apps/api/Dockerfile`
   - No build/start commands needed — the Dockerfile builds with `tsc` and its
     `CMD` runs `prisma migrate deploy` then `node apps/api/dist/server.js`.
     Railway's injected `$PORT` is read automatically by the server.
5. Click **"New"** → **"Database"** → **"Add PostgreSQL"**
6. Railway auto-sets `DATABASE_URL`. Add these **additional variables**:

```
NODE_ENV=production
PORT=3000
WEB_URL=https://qivo.vercel.app          ← (update after Step 3)
SESSION_COOKIE_NAME=qivo_session
SESSION_DAYS=30
DIRECT_URL=${{Postgres.DATABASE_URL}}     ← (Railway variable reference)
```

7. Click **Deploy**. Note the generated URL (e.g. `https://qivo-api-production.up.railway.app`)

---

> **Note:** `apps/api/railway.json` and `apps/web/railway.json` pin the builder,
> Dockerfile path, start command, healthcheck, and restart policy. When you set a
> service's Root Directory to `apps/api` (or `apps/web`), Railway auto-detects
> that service's `railway.json`, so most settings above are applied for you.

---

## Step 3: Deploy Frontend

You can host the frontend on Railway (Docker) or on Vercel/Cloudflare Pages.

### Option A — Railway (Docker)

1. In the same Railway project, click **"New"** → **"GitHub Repo"** → same repo
2. Service settings:
   - **Root Directory**: `apps/web` (Railway picks up `apps/web/railway.json`)
   - **Builder**: `Dockerfile`, path `apps/web/Dockerfile`
3. Add a **build-time variable** (not a runtime var — Vite inlines it at build):
   ```
   VITE_API_URL=https://qivo-api-production.up.railway.app
   ```
   In Railway, mark it as available at build time so the Docker `ARG` receives it.
4. Deploy. nginx listens on Railway's injected `$PORT` automatically.

### Option B — Vercel

1. Go to https://vercel.com → Sign in with GitHub
2. Click **"Add New Project"** → Select your `Qivo` repository
3. Configure:
   - **Framework Preset**: Vite
   - **Root Directory**: `apps/web`
   - **Build Command**: `pnpm exec vite build` (or leave default)
   - **Output Directory**: `dist`
4. Add **Environment Variable**:
   ```
   VITE_API_URL=https://qivo-api-production.up.railway.app
   ```
   (use the Railway URL from Step 2)
5. Click **Deploy**

6. Note your frontend URL (e.g. `https://qivo.vercel.app`)
7. Go back to Railway → Update the API's `WEB_URL` to this Vercel URL

---

## Step 4: Verify

1. Visit your Vercel URL → you should see the landing page
2. Click "Sign up" → create an account
3. Create a form → add questions → publish → share via QR

---

## Custom Domain (Optional)

- **Vercel**: Settings → Domains → Add your domain
- **Railway**: Settings → Domains → Add custom domain
- Update `WEB_URL` env var on Railway to match

---

## Environment Variables Reference

### API (Railway)

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | Auto-set by Railway PostgreSQL |
| `DIRECT_URL` | Yes | Same as DATABASE_URL (for migrations) |
| `NODE_ENV` | Yes | `production` |
| `PORT` | Yes | `3000` (Railway sets this automatically) |
| `WEB_URL` | Yes | Your frontend URL |
| `SESSION_COOKIE_NAME` | Yes | `qivo_session` |
| `SESSION_DAYS` | No | Default: `30` |
| `RESPONSE_EDIT_SECRET` | No* | *Not required to boot, but **set a strong random value in production** — unset falls back to a public dev default (forgeable edit tokens). |
| `RESEND_API_KEY` | No | Email + form-share invites (optional) |
| `EMAIL_FROM` | No | Sender address |
| `CLOUDINARY_CLOUD_NAME` / `_API_KEY` / `_API_SECRET` | No | File uploads + signatures (optional; `_API_SECRET` server-only) |
| `RAZORPAY_KEY_ID` / `_KEY_SECRET` / `_WEBHOOK_SECRET` | No | Payments (optional; `_KEY_SECRET` + `_WEBHOOK_SECRET` server-only). See the Razorpay section above. |

> The full, authoritative env-var list is the **Environment variables** table
> higher up in this document. This section is a quick reference.

### Frontend (Vercel)

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_URL` | Yes | Your Railway API URL |

---

## Troubleshooting

**"Cannot connect to database"**
- Check that `DATABASE_URL` and `DIRECT_URL` are set in Railway variables
- The PostgreSQL service must be in the same Railway project

**"CORS error in browser"**
- Ensure `WEB_URL` on Railway matches your exact Vercel URL (including https://)

**"Session cookie not working"**
- Both frontend and API must be on HTTPS
- Cookie `secure: true` only works over HTTPS (handled automatically in production)

**"Build fails on Railway"**
- Check that the build command includes `pnpm install` first
- Ensure prisma schema is accessible from the repo root


## Respondent sign-in at submit (deploy notes)

- **Migration**: run `20261217000000_respondent_signin` (the Railway entrypoint applies it on boot). It is additive
  and idempotent: new nullable columns, three indexes, and the `PlatformSetting` table. The previous API build keeps
  working against the migrated database. If it fails on boot, run `prisma migrate deploy` by hand and read the output.
- **Google redirect URI** (Google Cloud Console, the existing OAuth client): add `https://<your web origin>/auth/google/callback`
  as an authorized redirect URI, and the web origin as an authorized JavaScript origin if it is not already one. No new
  secret is needed. Without the redirect URI, the phone and "in this tab" Google buttons fail with a Google error and the
  respondent returns to the form with the answers kept; the email path still works.
- **New optional env vars** (defaults are fine): `SESSION_SLIDING_DAYS`, `RATE_LIMIT_PUBLIC_ANON_IP_MAX`,
  `RATE_LIMIT_PUBLIC_IP_MAX`, `AUTH_FAIL_MAX`, `AUTH_FAIL_IP_MAX`, `RESPONDENT_SIGNUP_LIMIT_PER_HOUR`. See `.env.example`.
- **Turnstile**: when `TURNSTILE_SECRET_KEY` is set, EVERY `POST /api/auth/signup` now needs a Turnstile token. The
  signup page and the prompt both render the widget (`VITE_TURNSTILE_SITE_KEY` must be set on the web build).
- **Switches**: the platform switch is on the Admin panel Overview tab (default on). The per-form switch is in the editor under
  Settings, Collection (default on for new and existing forms). `requireVerifiedEmail` has no screen yet: set it with
  `PATCH /api/admin/settings/respondent-signin` `{ "requireVerifiedEmail": true }` once email delivery to other people works.
- **Known limit until email delivery works**: password sign-ups are not email-verified. Organisers see an "Unverified"
  mark next to such emails. Someone could sign up with another person's address; Google sign-in with that address takes
  the account back (it removes the unverified password and signs every session out).
