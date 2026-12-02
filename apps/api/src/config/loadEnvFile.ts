import path from "node:path";
import dotenv from "dotenv";

/**
 * Loads `.env` (cwd, then the repo root two levels up) before Sentry initialises,
 * because monitoringInit runs ahead of config/env.ts. Never overrides variables
 * that are already set, and does nothing when SENTRY_DSN is already defined.
 */
export function loadEnvFile(cwd: string = process.cwd()): void {
  if (process.env.SENTRY_DSN !== undefined) return;
  dotenv.config({ path: path.join(cwd, ".env"), override: false, quiet: true });
  if (process.env.SENTRY_DSN !== undefined) return;
  dotenv.config({ path: path.join(cwd, "..", "..", ".env"), override: false, quiet: true });
}

loadEnvFile();