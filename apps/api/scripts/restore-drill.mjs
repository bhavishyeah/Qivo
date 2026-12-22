#!/usr/bin/env node
// Restore drill: restores a DECRYPTED pg_dump (custom format) into a throwaway
// database on a LOCAL Postgres, checks the schema and key tables, prints PASS/FAIL.
//
//   node apps/api/scripts/restore-drill.mjs <dump-file> [--target <postgres-url>] [--keep]
//
// The target is a server URL (default RESTORE_DRILL_URL or
// postgresql://postgres@localhost:5432/postgres). A new database named
// qivo_drill_<time> is created on it and dropped afterwards unless --keep is set.
// Hosted databases are refused, so the drill can never write to production.
import { spawnSync } from "node:child_process";
import { existsSync, statSync, openSync, readSync, closeSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const REFUSED_HOSTS = /supabase|railway|rlwy\.net|neon/i;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
export const KEY_TABLES = ["User", "Workspace", "Organisation", "Form", "FormResponse"];
const DEFAULT_TARGET = "postgresql://postgres@localhost:5432/postgres";

/** Returns the parsed URL, or throws unless it is a local, non-hosted Postgres server. */
export function assertSafeRestoreTarget(raw) {
  if (!raw) throw new Error("No restore target URL given.");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Restore target is not a valid URL.");
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error("Restore target must be a postgres:// URL.");
  }
  // libpq and node-postgres let these query parameters override the host in the URL.
  for (const key of url.searchParams.keys()) {
    if (/^(host|hostaddr|service|options|servicefile|sslrootcert)$/i.test(key)) {
      throw new Error(`Refusing restore target with the "${key}" query parameter.`);
    }
  }
  if (REFUSED_HOSTS.test(url.hostname) || REFUSED_HOSTS.test(raw)) {
    throw new Error(`Refusing hosted database host "${url.hostname}".`);
  }
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error(
      `Refusing non-local host "${url.hostname}". Use a throwaway Postgres on localhost.`,
    );
  }
  return url;
}

/** Throws unless the path is an existing, non-empty, decrypted custom-format dump. */
export function assertUsableDump(path) {
  if (!path) throw new Error("Usage: restore-drill.mjs <decrypted-dump-file> [--target url] [--keep]");
  if (/\.age$/i.test(path)) {
    throw new Error("The file is still encrypted (.age). Decrypt it first (see docs/BACKUP.md).");
  }
  if (!existsSync(path) || !statSync(path).isFile()) throw new Error(`Dump not found: ${path}`);
  if (statSync(path).size === 0) throw new Error("Dump file is empty.");
  const head = Buffer.alloc(5);
  const fd = openSync(path, "r");
  try {
    readSync(fd, head, 0, 5, 0);
  } finally {
    closeSync(fd);
  }
  if (head.toString("latin1") !== "PGDMP") {
    throw new Error("Not a pg_dump custom-format file (missing PGDMP header).");
  }
}

export function parseArgs(argv, env = {}) {
  const out = { dump: undefined, target: env.RESTORE_DRILL_URL || DEFAULT_TARGET, keep: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--keep") out.keep = true;
    else if (a === "--target") out.target = argv[++i];
    else if (!out.dump) out.dump = a;
    else throw new Error(`Unexpected argument: ${a}`);
  }
  return out;
}

function findTool(name) {
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  if (process.env.PG_BIN) return resolve(process.env.PG_BIN, exe);
  return exe;
}

function quoteIdent(s) {
  return `"${s.replace(/"/g, '""')}"`;
}

export async function runDrill({ dump, target, keep }, log = console.log) {
  assertUsableDump(dump);
  const base = assertSafeRestoreTarget(target);
  const dbName = `qivo_drill_${Date.now()}`;
  const checks = [];
  const record = (name, ok, detail = "") => {
    checks.push({ name, ok, detail });
    log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  };

  const admin = new pg.Client({ connectionString: base.toString() });
  await admin.connect();
  const drillUrl = new URL(base.toString());
  drillUrl.pathname = `/${dbName}`;
  assertSafeRestoreTarget(drillUrl.toString());
  try {
    await admin.query(`CREATE DATABASE ${quoteIdent(dbName)}`);
    const res = spawnSync(
      findTool("pg_restore"),
      ["--no-owner", "--no-privileges", "--exit-on-error", "--dbname", drillUrl.toString(), dump],
      { encoding: "utf8" },
    );
    record("pg_restore completes", res.status === 0, res.status === 0 ? "" : (res.stderr || String(res.error)).slice(0, 300));
    if (res.status === 0) {
      const db = new pg.Client({ connectionString: drillUrl.toString() });
      await db.connect();
      try {
        try {
          const m = await db.query(
            `SELECT count(*)::int AS total,
                    count(*) FILTER (WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL)::int AS bad
               FROM _prisma_migrations`,
          );
          const { total, bad } = m.rows[0];
          record("prisma migration history present and clean", total > 0 && bad === 0, `${total} applied, ${bad} unfinished or rolled back`);
        } catch (e) {
          record("prisma migration history present and clean", false, e.message);
        }
        for (const table of KEY_TABLES) {
          try {
            const r = await db.query(`SELECT count(*)::int AS n FROM ${quoteIdent(table)}`);
            record(`table ${table} readable`, true, `${r.rows[0].n} rows`);
          } catch (e) {
            record(`table ${table} readable`, false, e.message);
          }
        }
      } finally {
        await db.end();
      }
    }
  } finally {
    if (keep) {
      log(`Kept database ${dbName} on ${base.hostname}. Drop it when finished.`);
    } else {
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(dbName)} WITH (FORCE)`).catch(() => {});
    }
    await admin.end();
  }
  const failed = checks.filter((c) => !c.ok).length;
  log(failed === 0 ? `RESULT: PASS (${checks.length} checks)` : `RESULT: FAIL (${failed} of ${checks.length} checks failed)`);
  return failed === 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const ok = await runDrill(parseArgs(process.argv.slice(2), process.env));
    process.exit(ok ? 0 : 1);
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(2);
  }
}
