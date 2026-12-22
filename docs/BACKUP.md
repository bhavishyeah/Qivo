# Database backup and restore drill

The production database runs on the Supabase free tier, which has **no managed backups**. A GitHub Actions workflow (`.github/workflows/db-backup.yml`) takes a nightly encrypted `pg_dump` for free.

> **Dumps contain personal data** (names, emails, form responses). Never commit a dump, a decrypted dump or the private key. `*.dump`, `*.dump.age` and `*.sql.gz` are in `.gitignore`.

## What is backed up

- The whole `public` schema of the production Postgres: every table, its data, indexes, constraints and the `_prisma_migrations` history. Format: `pg_dump --format=custom --compress=9 --no-owner --no-privileges`.
- Not backed up: files stored in Cloudinary, other Supabase schemas (auth, storage), environment variables and secrets.
- Schedule: every night at 20:30 UTC (02:00 IST), and on demand from the Actions tab (**db-backup**, **Run workflow**).

## One-time setup

### 1. Create the age key pair

On your own computer (install [age](https://github.com/FiloSottile/age)):

```
age-keygen -o qivo-backup.key
```

The command prints `Public key: age1...`. Copy that line.

- Keep `qivo-backup.key` (the **private key**) offline: a password manager or an encrypted USB drive. Keep two copies. Without it the backups cannot be read, and anyone who has it can read every backup.
- Never put the private key in GitHub, in the repository or in chat.

### 2. Add the GitHub secrets

Repository **Settings > Secrets and variables > Actions > New repository secret**:

| Secret | Value |
| --- | --- |
| `DATABASE_BACKUP_URL` | The Supabase **session pooler** connection string, port **5432** |
| `BACKUP_AGE_PUBLIC_KEY` | The `age1...` public key from step 1 |

Where to find the connection string: Supabase dashboard > **Connect** > **Session pooler**. It looks like `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`. Use the session pooler: it works over IPv4, and GitHub runners have no IPv6, so the direct `db.<ref>.supabase.co` host fails. Do not use the transaction pooler (port 6543): `pg_dump` needs session features.

Use a database password you can rotate. If you change it, update the secret.

### 3. Run it once

Actions > **db-backup** > **Run workflow**. The run fails with an error if the dump is smaller than 10 KB, if a secret is missing or if `pg_dump` fails. Connection strings are masked in the logs and `pg_dump` errors are printed with URLs removed.

The workflow installs the PostgreSQL 16 client. `pg_dump` cannot dump a server with a newer major version. If Supabase upgrades the project past 16, set `PG_MAJOR` in the workflow to the new major.

## Download and decrypt a backup

1. Actions > the run you want > **Artifacts** > `qivo-db-<date>.dump.age`. GitHub gives a zip; unzip it.
2. Decrypt with the private key:

```
age -d -i qivo-backup.key -o qivo-db-<date>.dump qivo-db-<date>.dump.age
```

3. Delete the decrypted file when you are done.

## Retention limits

- Artifacts are kept **14 days** (`retention-days: 14`), so you hold at most 14 nightly copies.
- Older nightly copies are deleted by GitHub. To keep a monthly copy, download one and store it encrypted, offline.
- Artifacts count toward the repository's Actions storage quota. A dump is small today; check **Settings > Billing** if the database grows.
- GitHub disables scheduled workflows after 60 days without repository activity. Re-enable it in the Actions tab if that happens.

## Restore into a fresh Supabase or Neon project

1. Create a new empty project. Copy its **direct or session pooler** connection string (port 5432).
2. Decrypt the dump (above).
3. Restore:

```
pg_restore --no-owner --no-privileges --clean --if-exists --dbname "<new-connection-string>" qivo-db-<date>.dump
```

Use a `pg_restore` of the same or a newer major version than the dump. Warnings about extensions that already exist (for example `pgcrypto`) are normal. If `pg_restore` stops with errors about missing roles, you did not use `--no-owner`.

4. Point the API at the new database (`DATABASE_URL`, `DIRECT_URL`), then run `pnpm exec prisma migrate status` to confirm there is nothing pending.
5. Check the app: sign in, open a form, open its responses.

## Restore drill

Run a drill after setting up the backup and then every month or two. A backup you have never restored is not a backup.

The script `apps/api/scripts/restore-drill.mjs` restores a **decrypted** dump into a new throwaway database on a **local** Postgres, checks the Prisma migration history, counts rows in `User`, `Workspace`, `Organisation`, `Form` and `FormResponse`, prints PASS or FAIL for each, then drops the database. It refuses any host that is not `localhost`, `127.0.0.1` or `::1`, and any host containing `supabase`, `railway` or `neon`.

```
# a local Postgres must be running; the target needs permission to CREATE DATABASE
node apps/api/scripts/restore-drill.mjs path/to/qivo-db-<date>.dump --target postgresql://postgres:<password>@localhost:5432/postgres
```

Options: `--keep` keeps the restored database for inspection. `RESTORE_DRILL_URL` can replace `--target`. `PG_BIN` can point at the folder holding `pg_restore` when it is not on `PATH`. The exit code is 0 for PASS, 1 for FAIL and 2 for refused or invalid input.

Checklist:

- [ ] Downloaded the newest artifact and unzipped it
- [ ] Decrypted it with the offline private key
- [ ] Ran the drill: result is `PASS`
- [ ] Row counts look plausible compared with the live app
- [ ] Deleted the decrypted dump and any kept drill database
- [ ] Wrote down the date of the drill

## Caveats

- Supabase free tier: no point-in-time recovery and no managed backups, and projects pause after a week of inactivity. A nightly dump loses at most one day of data. Upgrading to Pro adds daily managed backups; keep this workflow anyway as an independent copy.
- The dump runs against the live database during the night. It is consistent (a single snapshot) and does not lock writers.
- GitHub artifacts are encrypted by this workflow before upload, so GitHub staff and anyone with read access to the repository only see ciphertext.
