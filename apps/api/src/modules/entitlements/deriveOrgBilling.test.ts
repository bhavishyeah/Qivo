import { describe, expect, it } from "vitest";
import { deriveOrgBilling, type OrgBillingInput } from "./deriveOrgBilling.js";
import { GRACE_DAYS, MS_PER_DAY } from "./entitlements.constants.js";

const PAID_UNTIL = new Date("2026-06-10T12:00:00.000Z");
const GRACE_END = new Date(PAID_UNTIL.getTime() + GRACE_DAYS * MS_PER_DAY);
const at = (d: Date, deltaMs = 0) => new Date(d.getTime() + deltaMs);

function org(partial: Partial<OrgBillingInput> = {}): OrgBillingInput {
  return { status: "ACTIVE", billingStatus: "ACTIVE", paidUntil: PAID_UNTIL, ...partial };
}

describe("deriveOrgBilling", () => {
  it("uses a 3 day grace", () => {
    expect(GRACE_DAYS).toBe(3);
  });

  it("is ACTIVE exactly at paidUntil", () => {
    const r = deriveOrgBilling(org(), PAID_UNTIL);
    expect(r.state).toBe("ACTIVE");
    expect(r.fullAccess).toBe(true);
  });

  it("is GRACE 1 ms after paidUntil", () => {
    const r = deriveOrgBilling(org(), at(PAID_UNTIL, 1));
    expect(r.state).toBe("GRACE");
    expect(r.fullAccess).toBe(true);
  });

  it("is GRACE 1 ms before the grace end", () => {
    expect(deriveOrgBilling(org(), at(GRACE_END, -1)).state).toBe("GRACE");
  });

  it("is still GRACE exactly at paidUntil + 3 days", () => {
    expect(deriveOrgBilling(org(), GRACE_END).state).toBe("GRACE");
  });

  it("is LAPSED 1 ms after the grace end", () => {
    const r = deriveOrgBilling(org(), at(GRACE_END, 1));
    expect(r.state).toBe("LAPSED");
    expect(r.fullAccess).toBe(false);
  });

  it("exposes graceEndsAt and msToDue", () => {
    const r = deriveOrgBilling(org(), at(PAID_UNTIL, -5000));
    expect(r.graceEndsAt?.getTime()).toBe(GRACE_END.getTime());
    expect(r.msToDue).toBe(5000);
  });

  it("WAIVED never lapses, even with an old paidUntil", () => {
    const r = deriveOrgBilling(
      org({ billingStatus: "WAIVED", paidUntil: new Date("2020-01-01T00:00:00Z") }),
      at(GRACE_END, 10 * MS_PER_DAY),
    );
    expect(r.state).toBe("WAIVED");
    expect(r.fullAccess).toBe(true);
  });

  it("TRIAL with a null paidUntil is an open trial with full access", () => {
    const r = deriveOrgBilling(org({ billingStatus: "TRIAL", paidUntil: null }), PAID_UNTIL);
    expect(r.state).toBe("TRIAL");
    expect(r.fullAccess).toBe(true);
    expect(r.msToDue).toBeNull();
  });

  it("an ACTIVE label with a null paidUntil also fails open as TRIAL", () => {
    expect(deriveOrgBilling(org({ paidUntil: null }), PAID_UNTIL).state).toBe("TRIAL");
  });

  it("TRIAL label before paidUntil stays TRIAL", () => {
    expect(deriveOrgBilling(org({ billingStatus: "TRIAL" }), at(PAID_UNTIL, -1)).state).toBe("TRIAL");
  });

  it("SUSPENDED wins over a future paidUntil", () => {
    const r = deriveOrgBilling(org({ status: "SUSPENDED" }), at(PAID_UNTIL, -MS_PER_DAY));
    expect(r.state).toBe("SUSPENDED");
    expect(r.fullAccess).toBe(false);
  });

  it("SUSPENDED wins over WAIVED", () => {
    expect(deriveOrgBilling(org({ status: "SUSPENDED", billingStatus: "WAIVED" }), PAID_UNTIL).state).toBe(
      "SUSPENDED",
    );
  });

  it("PENDING and REJECTED are NONE", () => {
    expect(deriveOrgBilling(org({ status: "PENDING" }), PAID_UNTIL).state).toBe("NONE");
    expect(deriveOrgBilling(org({ status: "REJECTED" }), PAID_UNTIL).state).toBe("NONE");
  });

  it("ignores a stored GRACE or LAPSED label", () => {
    expect(deriveOrgBilling(org({ billingStatus: "GRACE" }), at(PAID_UNTIL, -MS_PER_DAY)).state).toBe("ACTIVE");
    expect(deriveOrgBilling(org({ billingStatus: "LAPSED" }), at(PAID_UNTIL, -MS_PER_DAY)).state).toBe("ACTIVE");
  });
});
