// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// ── Mocks (hoisted so they're available before module imports) ──
const entitlementsMock = vi.hoisted(() => vi.fn());
const invalidateCacheMock = vi.hoisted(() => vi.fn());
const apiPostMock = vi.hoisted(() => vi.fn());
const loadRazorpayMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock("../lib/entitlements", () => ({
  useEntitlements: entitlementsMock,
  invalidateEntitlementCache: invalidateCacheMock,
}));

vi.mock("../lib/api", () => ({
  api: { post: apiPostMock },
  ApiRequestError: class ApiRequestError extends Error {},
}));

vi.mock("../lib/razorpay", () => ({
  loadRazorpayCheckout: loadRazorpayMock,
}));

import PlansPage from "./PlansPage";

// ── Entitlement fixtures ──
const freeEntitlements = {
  plan: "FREE" as const,
  planName: "Qivo Free",
  accountPlan: "FREE" as const,
  isPlatformAdmin: false,
  bypass: false,
  workspace: { id: "ws1", name: "Personal", kind: "PERSONAL" as const },
  organisation: null,
  billing: null,
  limits: { ownedWorkspaces: 1, activeForms: 4 },
  usage: { ownedWorkspaces: 1, activeForms: 2 },
  features: {},
};

const activeOrgEntitlements = {
  ...freeEntitlements,
  plan: "ORGANISATION" as const,
  planName: "Qivo for Institutions",
  billing: { state: "ACTIVE", paidUntil: null, graceEndsAt: null, daysUntilDue: null },
  organisation: { id: "org_test", name: "Test Org", status: "ACTIVE", verified: false },
};

const passEntitlements = {
  ...freeEntitlements,
  accountPlan: "PASS" as const,
  planName: "Qivo Pass",
};

function renderPage() {
  render(
    <MemoryRouter>
      <PlansPage />
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe("PlansPage", () => {
  describe("Institution subscribe button", () => {
    it("shows subscribe button when user has ACTIVE org", () => {
      entitlementsMock.mockReturnValue({ data: activeOrgEntitlements });
      renderPage();
      // The subscribe button text contains "Subscribe"
      const btns = screen.getAllByRole("button");
      const subscribeBtn = btns.find((b) => /subscribe/i.test(b.textContent ?? ""));
      expect(subscribeBtn).toBeTruthy();
    });

    it("subscribe button click calls API and redirects to shortUrl", async () => {
      entitlementsMock.mockReturnValue({ data: activeOrgEntitlements });
      apiPostMock.mockResolvedValue({ subscriptionId: "sub_123", shortUrl: "https://rzp.io/test" });
      const assign = vi.fn();
      Object.defineProperty(window, "location", { configurable: true, value: { assign } });
      renderPage();
      const btns = screen.getAllByRole("button");
      const subscribeBtn = btns.find((b) => /subscribe/i.test(b.textContent ?? ""));
      expect(subscribeBtn).toBeTruthy();
      fireEvent.click(subscribeBtn!);
      await waitFor(() => {
        expect(apiPostMock).toHaveBeenCalledWith("/api/organisations/org_test/subscribe", {});
        expect(assign).toHaveBeenCalledWith("https://rzp.io/test");
      });
    });

    it("shows 'Apply as an institution' link when user is logged in but has no org", () => {
      entitlementsMock.mockReturnValue({ data: freeEntitlements });
      renderPage();
      const link = screen.getByRole("link", { name: /apply as an institution/i });
      expect(link).not.toBeNull();
    });

    it("shows 'Billing opens soon' badge when user data is not loaded (unauthenticated)", () => {
      entitlementsMock.mockReturnValue({ data: null });
      renderPage();
      const badges = screen.getAllByText(/billing opens soon/i);
      expect(badges.length).toBeGreaterThan(0);
    });
  });

  describe("Pass button", () => {
    it("shows 'Get Pass' button text for logged-in user without pass", () => {
      entitlementsMock.mockReturnValue({ data: freeEntitlements });
      renderPage();
      // Find button with "Get Pass" in text
      const btns = screen.getAllByRole("button");
      const passBtn = btns.find((b) => /get pass/i.test(b.textContent ?? ""));
      expect(passBtn).toBeTruthy();
    });

    it("shows 'Pass activated' badge when user already has pass", () => {
      entitlementsMock.mockReturnValue({ data: passEntitlements });
      renderPage();
      // Find the "Pass activated" text anywhere in the document
      const el = screen.queryByText("Pass activated");
      expect(el).not.toBeNull();
    });

    it("pass button click calls POST /api/pass/purchase and opens Razorpay", async () => {
      entitlementsMock.mockReturnValue({ data: freeEntitlements });
      apiPostMock.mockResolvedValue({ orderId: "order_X", amount: 9900, currency: "INR", keyId: "rzp_test_key" });
      const openMock = vi.fn();
      window.Razorpay = vi.fn().mockImplementation(() => ({ open: openMock })) as unknown as typeof window.Razorpay;
      renderPage();
      const btns = screen.getAllByRole("button");
      const passBtn = btns.find((b) => /get pass/i.test(b.textContent ?? ""));
      expect(passBtn).toBeTruthy();
      fireEvent.click(passBtn!);
      await waitFor(() => {
        expect(apiPostMock).toHaveBeenCalledWith("/api/pass/purchase", {});
        expect(openMock).toHaveBeenCalled();
      });
      delete window.Razorpay;
    });
  });
});

