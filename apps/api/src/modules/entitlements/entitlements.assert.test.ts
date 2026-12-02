import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/prisma.js", () => ({ default: {} }));

const {
  EntitlementError,
  assertCanCreateWorkspace,
  assertCanPublish,
  assertCanUseFeature,
  assertWorkspaceWritable,
} = await import("./entitlements.assert.js");
const { clock, countActiveForms } = await import("./entitlements.service.js");
const { HttpError } = await import("../../utils/httpError.js");

const NOW = new Date("2026-06-10T00:00:00.000Z");
const DAY = 86_400_000;
const realAdmins = process.env.PLATFORM_ADMIN_EMAILS;

function fakeDb(opts: {
  ws?: Record<string, unknown> | null;
  active?: number;
  owned?: number;
  pass?: boolean;
}) {
  return {
    workspace: {
      findUnique: vi.fn().mockResolvedValue(
        opts.ws === undefined
          ? {
              id: "ws1",
              name: "W",
              kind: "PERSONAL",
              ownerId: "u1",
              owner: { email: "o@example.com", passGrantedAt: opts.pass ? new Date() : null },
              organisation: null,
            }
          : opts.ws,
      ),
      count: vi.fn().mockResolvedValue(opts.owned ?? 0),
    },
    user: { findUnique: vi.fn().mockResolvedValue({ passGrantedAt: opts.pass ? new Date() : null }) },
    $queryRaw: vi.fn().mockResolvedValue([{ count: opts.active ?? 0 }]),
  };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asDb = (d: unknown) => d as any;
const actor = { id: "u1", email: "o@example.com" };

afterEach(() => {
  clock.now = () => new Date();
  if (realAdmins === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
  else process.env.PLATFORM_ADMIN_EMAILS = realAdmins;
});

async function catchErr(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as InstanceType<typeof EntitlementError>;
  }
  return null;
}

describe("assertCanPublish", () => {
  it("allows the 4th live form and blocks the 5th with typed details", async () => {
    await expect(
      assertCanPublish(asDb(fakeDb({ active: 3 })), { workspaceId: "ws1", formId: "f1", actor }),
    ).resolves.toBeUndefined();
    const e = await catchErr(
      assertCanPublish(asDb(fakeDb({ active: 4 })), { workspaceId: "ws1", formId: "f1", actor }),
    );
    expect(e).toBeInstanceOf(EntitlementError);
    expect(e).toBeInstanceOf(HttpError);
    expect(e?.status).toBe(403);
    expect(e?.code).toBe("PLAN_LIMIT_REACHED");
    expect(e?.details).toEqual({ feature: "publishForm", requiredPlan: "PASS", limit: 4, usage: 4 });
  });

  it("passes the excluded form id to the count query", async () => {
    const db = fakeDb({ active: 0 });
    await assertCanPublish(asDb(db), { workspaceId: "ws1", formId: "f1", actor });
    const sql = db.$queryRaw.mock.calls[0]?.[0] as { values: unknown[] };
    expect(sql.values).toContain("f1");
    expect(sql.values).toContain("ws1");
  });

  it("works without an acting user (scheduled sweep)", async () => {
    const e = await catchErr(
      assertCanPublish(asDb(fakeDb({ active: 4 })), { workspaceId: "ws1", formId: "f1", actor: null }),
    );
    expect(e?.code).toBe("PLAN_LIMIT_REACHED");
  });

  it("platform admin actor bypasses", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "boss@example.com";
    await expect(
      assertCanPublish(asDb(fakeDb({ active: 99 })), {
        workspaceId: "ws1",
        formId: "f1",
        actor: { id: "x", email: "boss@example.com" },
      }),
    ).resolves.toBeUndefined();
  });

  it("platform admin workspace owner bypasses for any actor", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "o@example.com";
    await expect(
      assertCanPublish(asDb(fakeDb({ active: 99 })), { workspaceId: "ws1", formId: "f1", actor: null }),
    ).resolves.toBeUndefined();
  });

  it("uses the injectable clock for organisation grace and lapse", async () => {
    const paidUntil = new Date(NOW.getTime());
    const ws = {
      id: "ws1",
      name: "Org",
      kind: "ORGANISATION",
      ownerId: "u1",
      owner: { email: "o@example.com", passGrantedAt: null },
      organisation: { id: "o1", name: "Org", status: "ACTIVE", billingStatus: "ACTIVE", paidUntil, verifiedBadge: true },
    };
    const graceEnd = NOW.getTime() + 3 * DAY;
    clock.now = () => new Date(graceEnd);
    await expect(
      assertCanPublish(asDb(fakeDb({ ws })), { workspaceId: "ws1", formId: "f1", actor }),
    ).resolves.toBeUndefined();
    clock.now = () => new Date(graceEnd + 1);
    const e = await catchErr(assertCanPublish(asDb(fakeDb({ ws })), { workspaceId: "ws1", formId: "f1", actor }));
    expect(e?.code).toBe("ORG_LAPSED");
  });
});

describe("assertCanCreateWorkspace", () => {
  it("blocks a Free user who already owns 1", async () => {
    const e = await catchErr(assertCanCreateWorkspace(asDb(fakeDb({ ws: null, owned: 1 })), actor));
    expect(e?.code).toBe("PLAN_LIMIT_REACHED");
    expect(e?.details).toMatchObject({ feature: "createWorkspace", limit: 1, usage: 1 });
  });

  it("lets a Pass user with 1 create, blocks at 3", async () => {
    await expect(
      assertCanCreateWorkspace(asDb(fakeDb({ ws: null, owned: 1, pass: true })), actor),
    ).resolves.toBeUndefined();
    const e = await catchErr(assertCanCreateWorkspace(asDb(fakeDb({ ws: null, owned: 3, pass: true })), actor));
    expect(e?.code).toBe("PLAN_LIMIT_REACHED");
  });
});

describe("assertCanUseFeature", () => {
  it("denies manual UPI and webhooks on Free, allows on Pass", async () => {
    for (const f of ["manualUpi", "razorpay", "webhooks"] as const) {
      const e = await catchErr(assertCanUseFeature(asDb(fakeDb({})), "ws1", f, actor));
      expect(e?.code).toBe("FEATURE_NOT_IN_PLAN");
      expect(e?.details).toMatchObject({ feature: f, requiredPlan: "PASS" });
      await expect(assertCanUseFeature(asDb(fakeDb({ pass: true })), "ws1", f, actor)).resolves.toBeUndefined();
    }
  });
});

describe("assertWorkspaceWritable", () => {
  it("never blocks a personal workspace", async () => {
    await expect(assertWorkspaceWritable(asDb(fakeDb({})), "ws1", actor)).resolves.toBeUndefined();
  });

  it("blocks a suspended organisation", async () => {
    const ws = {
      id: "ws1",
      name: "Org",
      kind: "ORGANISATION",
      ownerId: "u1",
      owner: { email: "o@example.com", passGrantedAt: null },
      organisation: { id: "o1", name: "Org", status: "SUSPENDED", billingStatus: "ACTIVE", paidUntil: null, verifiedBadge: true },
    };
    const e = await catchErr(assertWorkspaceWritable(asDb(fakeDb({ ws })), "ws1", actor, "inviteMember"));
    expect(e?.code).toBe("ORG_SUSPENDED");
  });

  it("throws a 404 HttpError for an unknown workspace", async () => {
    const e = await catchErr(assertWorkspaceWritable(asDb(fakeDb({ ws: null })), "nope", actor));
    expect(e).toBeInstanceOf(HttpError);
    expect((e as unknown as InstanceType<typeof HttpError>).status).toBe(404);
  });
});

describe("countActiveForms", () => {
  it("returns the integer count from the raw query", async () => {
    expect(await countActiveForms(asDb(fakeDb({ active: 3 })), "ws1")).toBe(3);
  });
});
