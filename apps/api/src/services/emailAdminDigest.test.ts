import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isEmailDomainVerified, sendAdminBillingDigestEmail } from "./email.js";

const counts = {
  summary: {
    states: { TRIAL: 1, ACTIVE: 2, GRACE: 1, LAPSED: 1, WAIVED: 0 },
    estimatedMrrInr: 198,
    newPassPurchases30d: 3,
    passHolders: 5,
  },
  renewals: 2,
  lapsed: 2,
};

const saved = { key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM };
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (saved.key === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = saved.key;
  if (saved.from === undefined) delete process.env.EMAIL_FROM;
  else process.env.EMAIL_FROM = saved.from;
});

describe("sendAdminBillingDigestEmail", () => {
  it("is a no-op without an email provider", async () => {
    delete process.env.RESEND_API_KEY;
    expect(isEmailDomainVerified()).toBe(false);
    await sendAdminBillingDigestEmail("a@it.test", counts);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is a no-op while the sender is the shared resend.dev address", async () => {
    process.env.RESEND_API_KEY = "re_test";
    delete process.env.EMAIL_FROM;
    expect(isEmailDomainVerified()).toBe(false);
    await sendAdminBillingDigestEmail("a@it.test", counts);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends once the domain is verified", async () => {
    process.env.RESEND_API_KEY = "re_test";
    process.env.EMAIL_FROM = "Qivo <hello@qivo.example>";
    expect(isEmailDomainVerified()).toBe(true);
    await sendAdminBillingDigestEmail("a@it.test", counts);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as { body: string }).body);
    expect(body.subject).toBe("Qivo weekly billing digest");
    expect(body.text).toContain("estimated Rs 198");
  });

  it("never throws when delivery fails", async () => {
    process.env.RESEND_API_KEY = "re_test";
    process.env.EMAIL_FROM = "Qivo <hello@qivo.example>";
    fetchMock.mockRejectedValue(new Error("network"));
    await expect(sendAdminBillingDigestEmail("a@it.test", counts)).resolves.toBeUndefined();
  });
});
