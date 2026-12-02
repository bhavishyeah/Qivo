import { describe, expect, it } from "vitest";
import { sanitizeSettingsForEntitlements } from "./entitlements.sanitize.js";

const settings = {
  collectEmail: true,
  scheduledPublishAt: "2030-01-01T00:00:00.000Z",
  manualUpi: { enabled: true, upiId: "a@b", payeeName: "A" },
  payment: { enabled: true, mode: "fixed", amount: 100 },
};

describe("sanitizeSettingsForEntitlements", () => {
  it("turns off gated features but keeps their config", () => {
    const out = sanitizeSettingsForEntitlements(settings, { manualUpi: false, razorpay: false });
    expect(out.manualUpi).toEqual({ enabled: false, upiId: "a@b", payeeName: "A" });
    expect(out.payment).toEqual({ enabled: false, mode: "fixed", amount: 100 });
  });

  it("leaves allowed features and the schedule alone", () => {
    const out = sanitizeSettingsForEntitlements(settings, { manualUpi: true, razorpay: false });
    expect(out.manualUpi.enabled).toBe(true);
    expect(out.payment.enabled).toBe(false);
    expect(out.scheduledPublishAt).toBe(settings.scheduledPublishAt);
  });

  it("does not mutate its input and handles missing sections", () => {
    const input = { collectEmail: false } as { collectEmail: boolean; manualUpi?: { enabled?: boolean } };
    const out = sanitizeSettingsForEntitlements(input, { manualUpi: false, razorpay: false });
    expect(out).toEqual({ collectEmail: false });
    sanitizeSettingsForEntitlements(settings, { manualUpi: false, razorpay: false });
    expect(settings.manualUpi.enabled).toBe(true);
  });
});
