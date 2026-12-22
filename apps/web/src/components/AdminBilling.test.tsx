// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api };
});

import AdminBilling from "./AdminBilling";
import { ApiRequestError } from "../lib/api";
import { billingCsv, type BillingOverview } from "../lib/adminBilling";

const overview: BillingOverview = {
  generatedAt: "2026-06-10T00:00:00.000Z",
  summary: {
    states: { TRIAL: 2, ACTIVE: 4, GRACE: 1, LAPSED: 3, WAIVED: 5 },
    suspended: 0,
    passHolders: 9,
    estimatedMrrInr: 396,
    newPassPurchases30d: 2,
  },
  renewals: [
    { organisationId: "o1", organisation: "Springfield College", ownerEmail: "owner@it.test", paidUntil: "2026-06-13T00:00:00.000Z", billingState: "ACTIVE", days: 3 },
  ],
  lapsed: [
    { organisationId: "o2", organisation: "=HYPERLINK(\"x\")", ownerEmail: "late@it.test", paidUntil: "2026-06-08T00:00:00.000Z", billingState: "GRACE", days: 2 },
  ],
};

beforeEach(() => {
  api.get.mockReset();
  api.patch.mockReset();
  api.get.mockResolvedValue(overview);
  api.patch.mockResolvedValue({});
});
afterEach(cleanup);

describe("AdminBilling", () => {
  it("shows the summary cards and labels MRR as an estimate", async () => {
    render(<AdminBilling />);
    expect(await screen.findByText("Active institutions")).toBeTruthy();
    for (const label of ["Trial institutions", "Grace institutions", "Lapsed institutions", "Waived institutions", "Pass holders", "New Pass purchases (30d)"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText("Estimated MRR")).toBeTruthy();
    expect(screen.getByText(/Estimate: 4 active institutions/)).toBeTruthy();
    expect(screen.getByText("\u20B9396")).toBeTruthy();
  });

  it("renders the renewals and lapsed tables", async () => {
    render(<AdminBilling />);
    const renewals = await screen.findByRole("table", { name: "Upcoming renewals" });
    expect(within(renewals).getByText("Springfield College")).toBeTruthy();
    expect(within(renewals).getByText("owner@it.test")).toBeTruthy();
    expect(within(renewals).getByText("3 days")).toBeTruthy();
    expect(within(renewals).queryByRole("button", { name: /Extend/ })).toBeNull();
    const lapsed = screen.getByRole("table", { name: "Lapsed and in grace" });
    expect(within(lapsed).getByText("2 days")).toBeTruthy();
    expect(within(lapsed).getByText("Grace")).toBeTruthy();
  });

  it("extends 30 days through the existing billing endpoint and reloads", async () => {
    const user = userEvent.setup();
    render(<AdminBilling />);
    await user.click(await screen.findByRole("button", { name: /Extend 30 days for/ }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/api/admin/organisations/o2/billing", { extendDays: 30 }));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  });

  it("asks for confirmation before waiving", async () => {
    const user = userEvent.setup();
    render(<AdminBilling />);
    await user.click(await screen.findByRole("button", { name: /Waive billing for/ }));
    expect(api.patch).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Waive billing" }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith("/api/admin/organisations/o2/billing", { waived: true }));
  });

  it("shows an action error without losing the tables", async () => {
    api.patch.mockRejectedValue(new ApiRequestError("ORG_INVALID_STATE", "Billing applies to active organisations only."));
    const user = userEvent.setup();
    render(<AdminBilling />);
    await user.click(await screen.findByRole("button", { name: /Extend 30 days for/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Billing applies");
    expect(screen.getByRole("table", { name: "Lapsed and in grace" })).toBeTruthy();
  });

  it("shows a load error", async () => {
    api.get.mockRejectedValue(new ApiRequestError("FORBIDDEN", "Forbidden"));
    render(<AdminBilling />);
    expect((await screen.findByRole("alert")).textContent).toContain("Forbidden");
  });

  it("exports both tables as CSV with formula cells neutralised", () => {
    const csv = billingCsv(overview);
    expect(csv).toContain('"Upcoming renewals"');
    expect(csv).toContain('"Lapsed and in grace"');
    expect(csv).toContain('"Springfield College","owner@it.test","2026-06-13","3","Active"');
    expect(csv).toContain(`"'=HYPERLINK(""x"")","late@it.test","2026-06-08","2","Grace"`);
  });
});
