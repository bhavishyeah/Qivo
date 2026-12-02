import { describe, expect, it } from "vitest";
import { computeEntitlements, type ComputeInput, type FeatureKey } from "./entitlements.compute.js";
import { deriveOrgBilling, type OrgBillingState } from "./deriveOrgBilling.js";
import { LIMITS } from "./entitlements.constants.js";

const NOW = new Date("2026-06-10T00:00:00.000Z");

function orgIn(state: OrgBillingState) {
  const day = 86_400_000;
  switch (state) {
    case "TRIAL":
      return deriveOrgBilling({ status: "ACTIVE", billingStatus: "TRIAL", paidUntil: new Date(NOW.getTime() + day) }, NOW);
    case "ACTIVE":
      return deriveOrgBilling({ status: "ACTIVE", billingStatus: "ACTIVE", paidUntil: new Date(NOW.getTime() + day) }, NOW);
    case "GRACE":
      return deriveOrgBilling({ status: "ACTIVE", billingStatus: "ACTIVE", paidUntil: new Date(NOW.getTime() - day) }, NOW);
    case "LAPSED":
      return deriveOrgBilling({ status: "ACTIVE", billingStatus: "ACTIVE", paidUntil: new Date(NOW.getTime() - 10 * day) }, NOW);
    case "WAIVED":
      return deriveOrgBilling({ status: "ACTIVE", billingStatus: "WAIVED", paidUntil: null }, NOW);
    default:
      return deriveOrgBilling({ status: "SUSPENDED", billingStatus: "ACTIVE", paidUntil: null }, NOW);
  }
}

function input(partial: Partial<ComputeInput>): ComputeInput {
  return {
    accountPlan: "FREE",
    workspacePlan: "FREE",
    org: null,
    bypass: false,
    usage: { ownedWorkspaces: 0, activeForms: 0 },
    ...partial,
  };
}

function codes(i: ComputeInput) {
  const out: Record<string, string> = {};
  for (const [k, d] of Object.entries(computeEntitlements(i).features)) {
    out[k] = d.allowed ? "ok" : d.code;
  }
  return out;
}

describe("computeEntitlements: plan x feature", () => {
  it("FREE: gated features need a Pass, everything else is open", () => {
    expect(codes(input({ usage: { ownedWorkspaces: 1, activeForms: 0 } }))).toEqual({
      createWorkspace: "PLAN_LIMIT_REACHED",
      createForm: "ok",
      publishForm: "ok",
      manualUpi: "FEATURE_NOT_IN_PLAN",
      razorpay: "FEATURE_NOT_IN_PLAN",
      webhooks: "FEATURE_NOT_IN_PLAN",
      inviteMember: "ok",
    });
  });

  it("FREE denials name PASS as the required plan", () => {
    const f = computeEntitlements(input({})).features;
    for (const k of ["manualUpi", "razorpay", "webhooks"] as FeatureKey[]) {
      const d = f[k];
      expect(d.allowed).toBe(false);
      if (!d.allowed) expect(d.requiredPlan).toBe("PASS");
    }
  });

  it("PASS: gated features open, 3 workspaces", () => {
    const c = codes(input({ accountPlan: "PASS", workspacePlan: "PASS", usage: { ownedWorkspaces: 1, activeForms: 0 } }));
    expect(c).toEqual({
      createWorkspace: "ok",
      createForm: "ok",
      publishForm: "ok",
      manualUpi: "ok",
      razorpay: "ok",
      webhooks: "ok",
      inviteMember: "ok",
    });
  });
});

describe("computeEntitlements: limits n-1 / n / n+1", () => {
  const free = LIMITS.FREE.activeForms as number;
  it.each([
    [free - 1, "ok"],
    [free, "PLAN_LIMIT_REACHED"],
    [free + 1, "PLAN_LIMIT_REACHED"],
  ])("FREE active forms %i -> %s", (activeForms, expected) => {
    expect(codes(input({ usage: { ownedWorkspaces: 1, activeForms } })).publishForm).toBe(expected);
  });

  it("FREE limit message and details", () => {
    const d = computeEntitlements(input({ usage: { ownedWorkspaces: 1, activeForms: 4 } })).features.publishForm;
    expect(d.allowed).toBe(false);
    if (!d.allowed) {
      expect(d).toMatchObject({ limit: 4, usage: 4, requiredPlan: "PASS", feature: "publishForm" });
      expect(d.message).toContain("Your existing forms keep working");
    }
  });

  const pass = LIMITS.PASS.activeForms as number;
  it.each([
    [pass - 1, "ok"],
    [pass, "PLAN_LIMIT_REACHED"],
    [pass + 1, "PLAN_LIMIT_REACHED"],
  ])("PASS soft cap active forms %i -> %s", (activeForms, expected) => {
    const r = computeEntitlements(input({ accountPlan: "PASS", workspacePlan: "PASS", usage: { ownedWorkspaces: 1, activeForms } }));
    const d = r.features.publishForm;
    expect(d.allowed ? "ok" : d.code).toBe(expected);
    if (!d.allowed) expect(d.requiredPlan).toBeNull();
  });

  it.each([
    ["FREE", 0, "ok"],
    ["FREE", 1, "PLAN_LIMIT_REACHED"],
    ["FREE", 2, "PLAN_LIMIT_REACHED"],
    ["PASS", 2, "ok"],
    ["PASS", 3, "PLAN_LIMIT_REACHED"],
    ["PASS", 4, "PLAN_LIMIT_REACHED"],
  ] as const)("%s owning %i workspaces -> %s", (plan, owned, expected) => {
    const r = computeEntitlements(input({ accountPlan: plan, workspacePlan: plan, usage: { ownedWorkspaces: owned, activeForms: 0 } }));
    const d = r.features.createWorkspace;
    expect(d.allowed ? "ok" : d.code).toBe(expected);
  });

  it("reports limits", () => {
    expect(computeEntitlements(input({})).limits).toEqual({ ownedWorkspaces: 1, activeForms: 4 });
  });
});

describe("computeEntitlements: organisation states", () => {
  const base = (state: OrgBillingState, activeForms = 0) =>
    input({ accountPlan: "FREE", workspacePlan: "ORGANISATION", org: orgIn(state), usage: { ownedWorkspaces: 1, activeForms } });

  it.each(["TRIAL", "ACTIVE", "WAIVED", "GRACE"] as const)("%s allows everything", (state) => {
    const c = codes(base(state));
    for (const k of ["createForm", "publishForm", "manualUpi", "razorpay", "webhooks", "inviteMember"]) {
      expect(c[k], k).toBe("ok");
    }
  });

  it("LAPSED blocks create, publish, payments, webhooks and invites with ORG_LAPSED", () => {
    const c = codes(base("LAPSED"));
    for (const k of ["createForm", "publishForm", "manualUpi", "razorpay", "webhooks", "inviteMember"]) {
      expect(c[k], k).toBe("ORG_LAPSED");
    }
    const d = computeEntitlements(base("LAPSED")).features.publishForm;
    if (!d.allowed) {
      expect(d.requiredPlan).toBe("ORGANISATION");
      expect(d.message).toContain("responses are safe");
    }
  });

  it("SUSPENDED blocks the same actions with ORG_SUSPENDED", () => {
    const c = codes(base("SUSPENDED"));
    for (const k of ["createForm", "publishForm", "manualUpi", "razorpay", "webhooks", "inviteMember"]) {
      expect(c[k], k).toBe("ORG_SUSPENDED");
    }
  });

  it("org state is checked before the numeric limit", () => {
    expect(codes(base("LAPSED", 5000)).publishForm).toBe("ORG_LAPSED");
  });

  it("organisation soft cap is applied while healthy", () => {
    const cap = LIMITS.ORGANISATION.activeForms as number;
    expect(codes(base("ACTIVE", cap - 1)).publishForm).toBe("ok");
    expect(codes(base("ACTIVE", cap)).publishForm).toBe("PLAN_LIMIT_REACHED");
  });

  it("an organisation workspace does not change the account-level workspace limit", () => {
    expect(codes(base("ACTIVE")).createWorkspace).toBe("PLAN_LIMIT_REACHED");
  });
});

describe("computeEntitlements: platform admin bypass", () => {
  it("passes every check for FREE over every limit", () => {
    const r = computeEntitlements(input({ bypass: true, usage: { ownedWorkspaces: 9, activeForms: 99 } }));
    for (const d of Object.values(r.features)) expect(d.allowed).toBe(true);
    expect(r.limits).toEqual({ ownedWorkspaces: null, activeForms: null });
  });

  it("passes in LAPSED and SUSPENDED organisations", () => {
    for (const s of ["LAPSED", "SUSPENDED"] as const) {
      const r = computeEntitlements(
        input({ bypass: true, workspacePlan: "ORGANISATION", org: orgIn(s) }),
      );
      for (const d of Object.values(r.features)) expect(d.allowed).toBe(true);
    }
  });
});
