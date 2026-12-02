/**
 * Migration integrity tests.
 *
 * Provisions a second throwaway DB with only the pre-org migrations, seeds
 * old-shape rows (user, PERSONAL workspace, PUBLISHED form with
 * manualUpi.enabled=true, response, webhook), runs the remaining migrations,
 * then asserts the old rows are intact, Workspace.kind='PERSONAL',
 * passGrantedAt IS NULL, Organisation table empty.
 *
 * Uses the throwaway pg_ctl cluster provisioned by globalSetup.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { provisionDatabaseUpTo, dropDatabase, type TestDatabase } from "./harness.js";
import { provisionDatabase } from "./harness.js";

// Last migration folder BEFORE the org/pass migrations.
const LAST_OLD_FOLDER = "20261122000000_add_form_reports";

let oldDb: TestDatabase | undefined;
let pgClient: pg.Client | undefined;

beforeAll(async () => {
  oldDb = await provisionDatabaseUpTo(process.env.TEST_DATABASE_URL, LAST_OLD_FOLDER);
  pgClient = new pg.Client({ connectionString: oldDb.url });
  await pgClient.connect();

  // Seed old-shape rows using raw SQL, since the new Prisma client includes the
  // new columns that don't exist in the old schema yet.
  const userId = `user_mig_test`;
  const wsId = `ws_mig_test`;
  const formId = `form_mig_test`;
  const memberId = `mem_mig_test`;
  const responseId = `resp_mig_test`;
  const webhookId = `wh_mig_test`;

  await pgClient.query(`
    INSERT INTO "User" (id, name, email, "passwordHash", "createdAt", "updatedAt")
    VALUES ('${userId}', 'Migration Test', 'mig@test.local', 'hash', NOW(), NOW())
    ON CONFLICT DO NOTHING
  `);
  await pgClient.query(`
    INSERT INTO "Workspace" (id, name, slug, type, "ownerId", "createdAt", "updatedAt")
    VALUES ('${wsId}', 'My Workspace', 'mig-test-ws', 'PERSONAL', '${userId}', NOW(), NOW())
    ON CONFLICT DO NOTHING
  `);
  await pgClient.query(`
    INSERT INTO "WorkspaceMember" (id, "workspaceId", "userId", role, "joinedAt")
    VALUES ('${memberId}', '${wsId}', '${userId}', 'OWNER', NOW())
    ON CONFLICT DO NOTHING
  `);
  await pgClient.query(`
    INSERT INTO "Form" (id, title, slug, status, "workspaceId", "ownerId", schema, "createdAt", "updatedAt")
    VALUES (
      '${formId}',
      'Old Form',
      'old-mig-form',
      'PUBLISHED',
      '${wsId}',
      '${userId}',
      '{"sections":[{"id":"s1","title":"","questions":[]}],"settings":{"collectEmail":false,"allowMultipleResponses":true,"confirmationMessage":"Thanks","manualUpi":{"enabled":true,"upiId":"test@upi","payeeName":"Test","instructions":"Pay here","amountPaise":9900}}}'::jsonb,
      NOW(),
      NOW()
    )
    ON CONFLICT DO NOTHING
  `);
  await pgClient.query(`
    INSERT INTO "FormResponse" (id, "formId", answers, "submittedAt")
    VALUES ('${responseId}', '${formId}', '{}'::jsonb, NOW())
    ON CONFLICT DO NOTHING
  `);
  await pgClient.query(`
    INSERT INTO "Webhook" (id, "formId", url, secret, "createdById", events, enabled, "createdAt", "updatedAt")
    VALUES ('${webhookId}', '${formId}', 'https://hooks.example.com/test', 'sec', '${userId}', ARRAY['response.created'], true, NOW(), NOW())
    ON CONFLICT DO NOTHING
  `);
}, 120_000);

afterAll(async () => {
  if (pgClient) await pgClient.end().catch(() => {});
  if (oldDb) await dropDatabase(oldDb);
});

describe("migration integrity: pre-org DB seeded then fully migrated", () => {
  it("applies all migrations without error", async () => {
    // The beforeAll already applied migrations up to LAST_OLD_FOLDER and seeded data.
    // Now apply the full set by running migrate deploy against the same DB.
    const { spawnSync } = await import("node:child_process");
    const { createRequire } = await import("node:module");
    const { resolve } = await import("node:path");
    const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
    const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js");

    const result = spawnSync(
      process.execPath,
      [PRISMA_CLI, "migrate", "deploy"],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, DIRECT_URL: oldDb!.url, DATABASE_URL: oldDb!.url },
        encoding: "utf8",
      },
    );
    expect(result.status, `migrate deploy failed:\n${result.stdout}\n${result.stderr}`).toBe(0);
  });

  it("Organisation table exists and is empty (no data was migrated in)", async () => {
    const result = await pgClient!.query(`SELECT count(*)::int AS n FROM "Organisation"`);
    expect(result.rows[0]!.n).toBe(0);
  });

  it("old Workspace row has kind = 'PERSONAL'", async () => {
    const result = await pgClient!.query(`SELECT kind FROM "Workspace" WHERE id = 'ws_mig_test'`);
    expect(result.rows[0]?.kind).toBe("PERSONAL");
  });

  it("old User row has passGrantedAt IS NULL", async () => {
    const result = await pgClient!.query(
      `SELECT "passGrantedAt" FROM "User" WHERE id = 'user_mig_test'`,
    );
    expect(result.rows[0]?.passGrantedAt).toBeNull();
  });

  it("old Form row is still PUBLISHED with manualUpi.enabled=true in schema JSON", async () => {
    const result = await pgClient!.query(
      `SELECT status, schema FROM "Form" WHERE id = 'form_mig_test'`,
    );
    expect(result.rows[0]?.status).toBe("PUBLISHED");
    const schema = result.rows[0]?.schema as Record<string, unknown>;
    const settings = schema?.settings as Record<string, unknown> | undefined;
    expect((settings?.manualUpi as Record<string, unknown>)?.enabled).toBe(true);
  });

  it("old FormResponse row is intact", async () => {
    const result = await pgClient!.query(
      `SELECT id FROM "FormResponse" WHERE id = 'resp_mig_test'`,
    );
    expect(result.rows).toHaveLength(1);
  });

  it("old Webhook row is intact and enabled", async () => {
    const result = await pgClient!.query(
      `SELECT enabled FROM "Webhook" WHERE id = 'wh_mig_test'`,
    );
    expect(result.rows[0]?.enabled).toBe(true);
  });

  it("User table has passSource column (new column is nullable)", async () => {
    const result = await pgClient!.query(`
      SELECT column_name, is_nullable
      FROM information_schema.columns
      WHERE table_name = 'User' AND column_name = 'passSource'
    `);
    expect(result.rows.length).toBe(1);
    expect(result.rows[0]?.is_nullable).toBe("YES");
  });

  it("Workspace table has kind column", async () => {
    const result = await pgClient!.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_name = 'Workspace' AND column_name = 'kind'
    `);
    expect(result.rows.length).toBe(1);
  });
});
