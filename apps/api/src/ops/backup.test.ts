import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "../../../..");
const scriptUrl = pathToFileURL(resolve(root, "apps/api/scripts/restore-drill.mjs")).href;
const drill = (await import(/* @vite-ignore */ scriptUrl)) as {
  assertSafeRestoreTarget: (raw?: string) => URL;
  assertUsableDump: (path?: string) => void;
  parseArgs: (argv: string[], env?: Record<string, string>) => {
    dump?: string;
    target: string;
    keep: boolean;
  };
};

describe("restore drill target guard", () => {
  it.each([
    "postgresql://postgres@localhost:5432/postgres",
    "postgres://u:p@127.0.0.1:5433/x",
    "postgresql://u@[::1]:5432/x",
  ])("accepts local %s", (u) => {
    expect(() => drill.assertSafeRestoreTarget(u)).not.toThrow();
  });

  it.each([
    "postgresql://postgres:p@db.abcd.supabase.co:5432/postgres",
    "postgresql://u.ref:p@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres",
    "postgresql://u:p@containers-us-west-1.railway.app:5432/railway",
    "postgresql://u:p@roundhouse.proxy.rlwy.net:1234/railway",
    "postgresql://u:p@ep-cool-123.ap-southeast-1.aws.neon.tech/neondb",
    "postgresql://u:p@10.0.0.5:5432/x",
    "postgresql://u:p@db.example.com:5432/x",
    "postgresql://localhost.evil.com:5432/x",
    "postgresql://u:p@evil.com:5432/x?host=localhost",
    "postgresql://u@localhost/db?host=10.1.2.3",
    "postgresql://u@localhost/db?hostaddr=8.8.8.8",
    "postgresql://u@localhost/db?HOST=db.example.com",
    "postgresql://u@localhost/db?service=prod",
    "mysql://root@localhost/x",
    "not a url",
    "",
  ])("refuses %s", (u) => {
    expect(() => drill.assertSafeRestoreTarget(u)).toThrow();
  });

  it("refuses a hosted name hidden in the query string", () => {
    expect(() =>
      drill.assertSafeRestoreTarget("postgresql://u@localhost/x?options=supabase"),
    ).toThrow(/query parameter/);
  });
});

describe("restore drill dump guard", () => {
  it("rejects missing, encrypted and non-dump files", () => {
    expect(() => drill.assertUsableDump(undefined)).toThrow(/Usage/);
    expect(() => drill.assertUsableDump("x.dump.age")).toThrow(/encrypted/);
    expect(() => drill.assertUsableDump(resolve(root, "no-such.dump"))).toThrow(/not found/);
    expect(() => drill.assertUsableDump(resolve(root, "package.json"))).toThrow(/PGDMP/);
  });

  it("parses arguments and falls back to RESTORE_DRILL_URL", () => {
    const a = drill.parseArgs(["a.dump", "--keep"], { RESTORE_DRILL_URL: "postgresql://x@localhost/p" });
    expect(a).toEqual({ dump: "a.dump", target: "postgresql://x@localhost/p", keep: true });
    expect(drill.parseArgs(["a.dump", "--target", "postgresql://y@localhost/q"]).target).toBe(
      "postgresql://y@localhost/q",
    );
  });
});

describe("db-backup workflow", () => {
  const yml = readFileSync(resolve(root, ".github/workflows/db-backup.yml"), "utf8");

  it("has no tabs and consistent two-space indentation", () => {
    expect(yml).not.toMatch(/\t/);
    for (const line of yml.split("\n")) {
      if (line.trim() === "" || /^\s*#/.test(line)) continue;
      const indent = /^ */.exec(line)![0].length;
      // Block scalars keep their own indentation; keys and list items are even.
      if (/^\s*(- )?[A-Za-z_-]+:/.test(line)) expect(indent % 2).toBe(0);
    }
  });

  it("runs only on schedule and manual dispatch with read-only permissions", () => {
    expect(yml).toMatch(/cron: "30 20 \* \* \*"/);
    expect(yml).toContain("workflow_dispatch:");
    expect(yml.replace(/^\s*#.*$/gm, "")).not.toMatch(/pull_request|push:/);
    expect(yml).toMatch(/^permissions:\n {2}contents: read\n/m);
  });

  it("uploads a 14 day artifact and enforces the size floor", () => {
    expect(yml).toContain("retention-days: 14");
    expect(yml).toMatch(/qivo-db-\$\{\{ env\.BACKUP_DATE \}\}\.dump\.age/);
    expect(yml).toContain('MIN_DUMP_BYTES: "10240"');
    expect(yml).toContain("--no-owner --no-privileges");
    expect(yml).toContain("--format=custom");
  });

  it("pins action versions and never echoes secrets", () => {
    for (const m of yml.matchAll(/uses:\s*(\S+)/g)) {
      expect(m[1]).toMatch(/@(v\d+|[0-9a-f]{40})$/);
    }
    for (const line of yml.split("\n")) {
      if (/^\s*echo\b/.test(line) && !line.includes("add-mask")) {
        expect(line).not.toMatch(/\$\{?(DATABASE_BACKUP_URL|BACKUP_AGE_PUBLIC_KEY)/);
      }
    }
    expect(yml).not.toMatch(/set -x|--verbose|-v\b.*pg_dump/);
  });
});
