import { describe, it, expect, afterEach, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadEnvFile } from "./loadEnvFile.js";

const dirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "qivo-env-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  delete process.env.SENTRY_DSN;
  delete process.env.QIVO_TEST_OTHER;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
// The module side effect may already have picked up the developer's real
// .env at import time; each scenario starts from a clean slate.
beforeEach(() => {
  delete process.env.SENTRY_DSN;
});

describe("loadEnvFile", () => {
  it("loads SENTRY_DSN from cwd/.env when unset", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, ".env"), "SENTRY_DSN=https://k@example.test/1\n");
    loadEnvFile(d);
    expect(process.env.SENTRY_DSN).toBe("https://k@example.test/1");
  });

  it("falls back to the repo root .env two levels up", () => {
    const root = tmp();
    const cwd = path.join(root, "apps", "api");
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(root, ".env"), "SENTRY_DSN=https://root@example.test/2\n");
    loadEnvFile(cwd);
    expect(process.env.SENTRY_DSN).toBe("https://root@example.test/2");
  });

  it("does not override an already-set SENTRY_DSN or read the file", () => {
    const d = tmp();
    fs.writeFileSync(path.join(d, ".env"), "SENTRY_DSN=https://file@example.test/3\nQIVO_TEST_OTHER=x\n");
    process.env.SENTRY_DSN = "https://env@example.test/9";
    loadEnvFile(d);
    expect(process.env.SENTRY_DSN).toBe("https://env@example.test/9");
    expect(process.env.QIVO_TEST_OTHER).toBeUndefined();
  });
});