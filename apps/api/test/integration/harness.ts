import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import pg from "pg";

const REFUSED_HOSTS = /supabase|railway|rlwy\.net|neon\.tech/i;
const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js");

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
