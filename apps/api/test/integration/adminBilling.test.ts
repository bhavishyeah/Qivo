/**
 * Integration tests for the founder billing aggregates and the weekly admin
 * digest. Uses the throwaway pg_ctl cluster provisioned by globalSetup.ts.
 *
 * The database is shared with other test files, so every assertion compares
 * against a baseline taken before this file creates its own rows.
 */
import { describe, expect, it } from "vitest";
import { as, getPrisma, signupUser, uniqueEmail } from "./helpers.js";
import { MS_PER_DAY } from "../../src/modules/entitlements/entitlements.constants.js";

const DAY = MS_PER_DAY;

async function makeOrg(
  prisma: Awaited<ReturnType<typeof getPrisma>>,
  applicantUserId: string,
  name: string,
  data: { status?: "ACTIVE" | "SUSPENDED" | "PENDING"; billingStatus?: "TRIAL" | "ACTIVE" | "WAIVED"; paidUntil: Date | null },
) {
  return prisma.organisation.create({
    data: {
      applicantUserId,
      name,
      type: "COLLEGE",
      status: data.status ?? "ACTIVE",
      officialEmail: uniqueEmail("org"),
      phone: "+919876543210",
      city: "Pune",
      state: "Maharashtra",
      contactPersonName: "Dr. Test",
      description: "Integration test organisation.",
      billingStatus: data.billingStatus ?? "ACTIVE",
      paidUntil: data.paidUntil,
    },
  });
}

describe("admin billing aggregates", () => {
  it("counts organisations by derived state and fills the renewals and lapsed tables", async () => {
    const prisma = await getPrisma();
    const { getBillingOverview } = await import("../../src/modules/admin/adminBilling.service.js");
    const now = new Date();
    const before = await getBillingOverview(now);
    const owner = await signupUser();
    const tag = `AB${Date.now()}`;

    const active = await makeOrg(prisma, owner.id, `${tag} active soon`, { paidUntil: new Date(now.getTime() + 5 * DAY) });
    await makeOrg(prisma, owner.id, `${tag} active later`, { paidUntil: new Date(now.getTime() + 40 * DAY) });
    await makeOrg(prisma, owner.id, `${tag} trial`, { billingStatus: "TRIAL", paidUntil: new Date(now.getTime() + 20 * DAY) });
    await makeOrg(prisma, owner.id, `${tag} open trial`, { billingStatus: "TRIAL", paidUntil: null });
    const grace = await makeOrg(prisma, owner.id, `${tag} grace`, { paidUntil: new Date(now.getTime() - 1 * DAY) });
    const lapsed = await makeOrg(prisma, owner.id, `${tag} lapsed`, { paidUntil: new Date(now.getTime() - 10 * DAY) });
    await makeOrg(prisma, owner.id, `${tag} waived`, { billingStatus: "WAIVED", paidUntil: null });
    await makeOrg(prisma, owner.id, `${tag} suspended`, { status: "SUSPENDED", paidUntil: new Date(now.getTime() - 10 * DAY) });
    await makeOrg(prisma, owner.id, `${tag} pending`, { status: "PENDING", paidUntil: null });

    const after = await getBillingOverview(now);
    const delta = (k: keyof typeof after.summary.states) => after.summary.states[k] - before.summary.states[k];
    expect(delta("ACTIVE")).toBe(2);
    expect(delta("TRIAL")).toBe(2);
    expect(delta("GRACE")).toBe(1);
    expect(delta("LAPSED")).toBe(1);
    expect(delta("WAIVED")).toBe(1);
    expect(after.summary.suspended - before.summary.suspended).toBe(1);
    expect(after.summary.estimatedMrrInr - before.summary.estimatedMrrInr).toBe(2 * 99);

    const renewals = after.renewals.filter((r) => r.organisation.startsWith(tag));
    expect(renewals.map((r) => r.organisation)).toEqual([`${tag} active soon`]);
    expect(renewals[0]).toMatchObject({ organisationId: active.id, ownerEmail: owner.email, days: 5, billingState: "ACTIVE" });
    // Whole table is sorted by paidUntil ascending.
    const times = after.renewals.map((r) => Date.parse(r.paidUntil));
    expect(times).toEqual([...times].sort((a, b) => a - b));

    const overdue = after.lapsed.filter((r) => r.organisation.startsWith(tag));
    expect(overdue.map((r) => [r.organisationId, r.days, r.billingState])).toEqual([
      [grace.id, 1, "GRACE"],
      [lapsed.id, 10, "LAPSED"],
    ]);
  });

  it("counts Pass purchases in the last 30 days only", async () => {
    const prisma = await getPrisma();
    const { getBillingOverview } = await import("../../src/modules/admin/adminBilling.service.js");
    const now = new Date();
    const before = await getBillingOverview(now);
    const recent = await signupUser();
    const old = await signupUser();
    const granted = await signupUser();
    await prisma.user.update({ where: { id: recent.id }, data: { passSource: "PURCHASE", passGrantedAt: new Date(now.getTime() - 3 * DAY) } });
    await prisma.user.update({ where: { id: old.id }, data: { passSource: "PURCHASE", passGrantedAt: new Date(now.getTime() - 45 * DAY) } });
    await prisma.user.update({ where: { id: granted.id }, data: { passSource: "ADMIN_GRANT", passGrantedAt: new Date(now.getTime() - 1 * DAY) } });
    const after = await getBillingOverview(now);
    expect(after.summary.newPassPurchases30d - before.summary.newPassPurchases30d).toBe(1);
    expect(after.summary.passHolders - before.summary.passHolders).toBe(3);
  });

  it("refuses a non-admin on the HTTP endpoint", async () => {
    const user = await signupUser();
    const res = await (await as(user)).get("/api/admin/billing");
    expect(res.status).toBe(403);
  });
});

describe("weekly admin digest", () => {
  it("creates one digest per admin per ISO week", async () => {
    const prisma = await getPrisma();
    const { runWeeklyAdminDigest } = await import("../../src/modules/admin/adminDigest.service.js");
    let admin = await prisma.user.findUnique({ where: { email: "orgadmin@it.test" } });
    if (!admin) admin = await prisma.user.create({ data: { name: "Admin", email: "orgadmin@it.test", passwordHash: "x" } });
    const week1 = new Date("2031-03-03T03:00:00.000Z"); // Monday, 2031-W10
    const week1Later = new Date("2031-03-08T20:00:00.000Z");
    const week2 = new Date("2031-03-10T03:00:00.000Z");

    const count = async (key: string) =>
      prisma.notification.count({
        where: { userId: admin!.id, type: "ADMIN_DIGEST", metadata: { path: ["digestKey"], equals: key } },
      });

    expect(await runWeeklyAdminDigest(week1)).toBeGreaterThanOrEqual(1);
    expect(await count("2031-W10")).toBe(1);
    await runWeeklyAdminDigest(week1Later);
    await runWeeklyAdminDigest(week1);
    expect(await count("2031-W10")).toBe(1);
    await runWeeklyAdminDigest(week2);
    expect(await count("2031-W11")).toBe(1);
    expect(await count("2031-W10")).toBe(1);
  });
});
