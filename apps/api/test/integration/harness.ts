import { spawnSync } from "node:child_process";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";

const REFUSED_HOSTS = /supabase|railway|rlwy\.net|neon\.tech/i;
const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js");
const MIGRATIONS_DIR = resolve(REPO_ROOT, "prisma/migrations");

/** Throws unless `raw` is a Postgres URL that is safe to run destructive tests against. */
export function assertSafeTestDatabaseUrl(raw: string | undefined): URL {
  if (!raw) {
    throw new Error(
      "TEST_DATABASE_URL is required for the integration suite (see TESTING.md).",
    );
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run the integration suite with NODE_ENV=production.");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid URL.");
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error("TEST_DATABASE_URL must be a postgres:// URL.");
  }
  if (REFUSED_HOSTS.test(url.hostname) || REFUSED_HOSTS.test(raw)) {
    throw new Error(
      `Refusing to run integration tests against a hosted database (${url.hostname}).`,
    );
  }
  return url;
}

export type TestDatabase = { url: string; name: string; adminUrl: string };

/** Creates a uniquely named database on the server, then applies every migration to it. */
export async function provisionDatabase(raw: string | undefined): Promise<TestDatabase> {
  const admin = assertSafeTestDatabaseUrl(raw);
  const name = `qivo_it_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
  const target = new URL(admin.toString());
  target.pathname = `/${name}`;
  target.search = "";
  const url = target.toString();
  const result = spawnSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], {
    cwd: REPO_ROOT,
    env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    await dropDatabase({ url, name, adminUrl: admin.toString() });
    throw new Error(`prisma migrate deploy failed:\n${result.stdout}\n${result.stderr}`);
  }
  return { url, name, adminUrl: admin.toString() };
}

export async function dropDatabase(db: TestDatabase): Promise<void> {
  const client = new pg.Client({ connectionString: db.adminUrl });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS "${db.name}" WITH (FORCE)`);
  } finally {
    await client.end();
  }
}

/**
 * Provisions a throwaway database with only the migrations up to and including
 * `lastFolder` (by name, inclusive), applies them via raw SQL using the pg
 * client (bypassing prisma's config file entirely), then returns the DB handle.
 * The caller is responsible for dropping it.
 *
 * Used by migrations.test.ts to seed an old-shape DB and then apply the
 * remaining migrations with the full prisma migrate deploy.
 */
export async function provisionDatabaseUpTo(
  raw: string | undefined,
  lastFolder: string,
): Promise<TestDatabase> {
  const admin = assertSafeTestDatabaseUrl(raw);
  const name = `qivo_it_mig_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const adminClient = new pg.Client({ connectionString: admin.toString() });
  await adminClient.connect();
  try {
    await adminClient.query(`CREATE DATABASE "${name}"`);
  } finally {
    await adminClient.end();
  }
  const target = new URL(admin.toString());
  target.pathname = `/${name}`;
  target.search = "";
  const url = target.toString();

  // Apply only the migration folders up to lastFolder directly via SQL,
  // bypassing prisma's config file. We also insert rows into
  // _prisma_migrations so that `prisma migrate deploy` later knows which
  // migrations have been applied.
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // Create the prisma migrations tracking table.
    await client.query(`
      CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
        "id"                    VARCHAR(36) NOT NULL PRIMARY KEY,
        "checksum"              VARCHAR(64) NOT NULL,
        "finished_at"           TIMESTAMPTZ,
        "migration_name"        TEXT NOT NULL,
        "logs"                  TEXT,
        "rolled_back_at"        TIMESTAMPTZ,
        "started_at"            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "applied_steps_count"   INT NOT NULL DEFAULT 0
      )
    `);

    const allFolders = readdirSync(MIGRATIONS_DIR)
      .filter((f) => f !== "migration_lock.toml")
      .sort();

    for (const folder of allFolders) {
      const sqlPath = resolve(MIGRATIONS_DIR, folder, "migration.sql");
      const sql = readFileSync(sqlPath, "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");

      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          `INSERT INTO "_prisma_migrations"
           (id, checksum, migration_name, finished_at, applied_steps_count)
           VALUES ($1, $2, $3, NOW(), 1)`,
          [randomUUID(), checksum, folder],
        );
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        await dropDatabase({ url, name, adminUrl: admin.toString() });
        throw new Error(`Migration ${folder} failed: ${err}`);
      }

      if (folder >= lastFolder) break;
    }
  } finally {
    await client.end();
  }

  return { url, name, adminUrl: admin.toString() };
}
