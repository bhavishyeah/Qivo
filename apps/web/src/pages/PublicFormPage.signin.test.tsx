// @vitest-environment jsdom
import "./__a11yStub";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const CONSENT = "2026-12-v1";

type FormShape = Record<string, unknown>;
const state = vi.hoisted(() => ({
  form: {} as FormShape,
  signinRequired: true,
  me: null as null | { id: string; name: string; email: string; consentVersion: string | null },
  formGate: null as null | Promise<void>,
}));

const apiMock = vi.hoisted(() => ({
  publicGet: vi.fn(),
  publicPost: vi.fn(),
  publicAuthedGet: vi.fn(),
  publicAuthedPost: vi.fn(),
  createPaymentOrder: vi.fn(),
  checkResponseExists: vi.fn(),
}));
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, ...apiMock };
});
vi.mock("../lib/razorpay", () => ({ loadRazorpayCheckout: vi.fn(async () => undefined) }));
vi.mock("../lib/gis", () => ({ loadGoogleIdentity: vi.fn(() => new Promise(() => {})) }));

import PublicFormPage from "./PublicFormPage";
import { ApiRequestError, setToken, getToken } from "../lib/api";
import { createPending, findLatestPending, pendingKey, writePending, PENDING_PREFIX } from "../lib/pendingSubmit";
import { __resetMemoryStorage } from "../lib/safeStorage";
import { CONSENT_SENTENCE } from "../lib/consentCopy";

function formPayload(overrides: FormShape = {}): FormShape {
  return {
    id: "f1",
    slug: "demo",
    title: "Hackathon registration",
    description: "Sign up for the hackathon.",
    branding: { workspaceName: "Robotics Club", logoUrl: null, primaryColor: null },
    capacity: { enabled: false },
    payment: { required: false },
    respondentSignin: { required: true, requireVerifiedEmail: false, consentVersion: CONSENT },
    schema: {
      version: 1,
      settings: { collectEmail: false, allowMultipleResponses: true },
      sections: [
        { id: "s1", title: "About you", questions: [{ id: "q1", label: "Your name", type: "SHORT_TEXT", required: true }] },
      ],
    },
    ...overrides,
  };
}

const PAID = {
  required: true,
  mode: "fixed",
  amount: 50000,
  currency: "INR",
  keyId: "rzp_test",
  configured: true,
  description: null,
};

function mount(initial = "/f/demo") {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="/f/:slug" element={<PublicFormPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function signedIn(consentVersion: string | null = CONSENT) {
  state.me = { id: "u1", name: "Asha Rao", email: "asha@example.com", consentVersion };
  setToken("session-token");
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  __resetMemoryStorage();
  setToken(null);
  state.form = formPayload();
  state.signinRequired = true;
  state.me = null;
  state.formGate = null;
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as never;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  apiMock.publicGet.mockImplementation(async (path: string) => {
    if (path.includes("/signin-state")) return { required: state.signinRequired };
    if (state.formGate) await state.formGate;
    return { form: state.form };
  });
  apiMock.publicPost.mockResolvedValue(undefined);
  apiMock.publicAuthedGet.mockImplementation(async (path: string) => {
    if (path === "/api/auth/me") {
      if (!state.me || !getToken()) throw new ApiRequestError("UNAUTHENTICATED", "no");
      return { user: state.me };
    }
    return { responded: false };
  });
  apiMock.publicAuthedPost.mockImplementation(async (path: string) => {
    if (path.endsWith("/responses")) {
      return { response: { id: "resp_1", submittedAt: new Date().toISOString() } };
    }
    return undefined;
  });
  apiMock.createPaymentOrder.mockResolvedValue({ orderId: "order_1", amount: 50000, currency: "INR", keyId: "rzp_test" });
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { Razorpay?: unknown }).Razorpay;
});

const submitCalls = () => apiMock.publicAuthedPost.mock.calls.filter((c) => String(c[0]).endsWith("/responses"));
const trackCalls = () => apiMock.publicPost.mock.calls.filter((c) => String(c[0]).endsWith("/track"));

async function fillAndSubmit(u: ReturnType<typeof userEvent.setup>, label = /submit response/i) {
  await u.type(await screen.findByLabelText(/your name/i), "Asha");
  await u.click(screen.getByRole("button", { name: label }));
}

describe("the prompt appears on Submit, not on open", () => {
  it("opens no prompt when the form loads, then opens it on Submit with the answers already saved", async () => {
    const u = userEvent.setup();
    mount();
    await screen.findByLabelText(/your name/i);
    expect(screen.queryByRole("dialog")).toBeNull();
    await fillAndSubmit(u);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByTestId("consent-sentence").textContent).toBe(CONSENT_SENTENCE);
    // Nothing was sent to the submit endpoint: the gate stopped it.
    expect(submitCalls()).toHaveLength(0);
    // The answers were saved before the prompt could navigate anywhere.
    const saved = findLatestPending("demo", "f1");
    expect(saved?.answers).toEqual({ q1: "Asha" });
    expect(saved?.state).toBe("awaiting-auth");
    expect(saved?.promptOpen).toBe(true);
    // Funnel: one prompt event with an attempt id.
    expect(trackCalls().some((c) => (c[1] as { event: string }).event === "signin_prompt")).toBe(true);
  });

  it("closing the prompt keeps the answers, says so, and the next press shows the card again", async () => {
    const u = userEvent.setup();
    mount();
    await fillAndSubmit(u);
    await screen.findByRole("dialog");
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((screen.getByLabelText(/your name/i) as HTMLInputElement).value).toBe("Asha");
    expect(screen.getByText("Your answers are saved on this device.")).toBeTruthy();
    expect(findLatestPending("demo", "f1")?.promptOpen).toBe(false);
    expect(trackCalls().some((c) => (c[1] as { event: string }).event === "signin_dismiss")).toBe(true);
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    const again = await screen.findByRole("dialog");
    // Accept is never remembered across prompts.
    expect(within(again).getByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("restores answers after a reload and reopens the prompt that was open", async () => {
    const u = userEvent.setup();
    const first = mount();
    await fillAndSubmit(u);
    await screen.findByRole("dialog");
    first.unmount();
    cleanup();
    mount();
    expect(((await screen.findByLabelText(/your name/i)) as HTMLInputElement).value).toBe("Asha");
    await screen.findByRole("dialog");
  });

  it("opens no prompt and submits directly when the requirement is off", async () => {
    state.form = formPayload({ respondentSignin: { required: false, requireVerifiedEmail: false, consentVersion: CONSENT } });
    const u = userEvent.setup();
    mount();
    await fillAndSubmit(u);
    await screen.findByText("Response submitted");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(submitCalls()).toHaveLength(1);
    expect(submitCalls()[0]![1]).not.toHaveProperty("submissionKey");
  });

  it("a switch turned off since the page loaded lets the submit continue anonymously", async () => {
    state.signinRequired = false;
    const u = userEvent.setup();
    mount();
    await fillAndSubmit(u);
    await screen.findByText("Response submitted");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(submitCalls()).toHaveLength(1);
  });

  it("a switch turned on after load: the server answers SIGNIN_REQUIRED and the prompt opens with the answers kept", async () => {
    state.form = formPayload({ respondentSignin: { required: false, requireVerifiedEmail: false, consentVersion: CONSENT } });
    apiMock.publicAuthedPost.mockRejectedValueOnce(new ApiRequestError("SIGNIN_REQUIRED", "Please sign in"));
    const u = userEvent.setup();
    mount();
    await fillAndSubmit(u);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Please sign in again to submit.")).toBeTruthy();
    expect(findLatestPending("demo", "f1")?.answers).toEqual({ q1: "Asha" });
  });
});

describe("consent", () => {
  it("Reject keeps the form, creates nothing, and no further analytics are sent", async () => {
    const u = userEvent.setup();
    mount();
    await fillAndSubmit(u);
    const dialog = await screen.findByRole("dialog");
    trackCalls().length = 0;
    apiMock.publicPost.mockClear();
    await u.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(within(dialog).getByTestId("reject-explanation")).toBeTruthy();
    expect(localStorage.getItem("qivo_consent_v1")).toContain("rejected");
    await u.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Closing after a reject sends no dismiss, and a later press sends no prompt event.
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    await screen.findByRole("dialog");
    expect(trackCalls()).toHaveLength(0);
    expect(submitCalls()).toHaveLength(0);
    expect((screen.getByLabelText(/your name/i) as HTMLInputElement).value).toBe("Asha");
  });

  it("a signed-in account without the current consent gets the consent-only prompt", async () => {
    signedIn(null);
    apiMock.publicAuthedPost.mockImplementation(async (path: string) => {
      if (path === "/api/auth/consent") return { consentVersion: CONSENT };
      if (path.endsWith("/responses")) return { response: { id: "resp_1", submittedAt: new Date().toISOString() } };
      return undefined;
    });
    const u = userEvent.setup();
    mount();
    await fillAndSubmit(u);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText("Email")).toBeNull();
    await u.click(within(dialog).getByRole("button", { name: "Accept" }));
    await screen.findByText("Response submitted");
    expect(apiMock.publicAuthedPost).toHaveBeenCalledWith("/api/auth/consent", expect.objectContaining({ accepted: true, version: CONSENT, formSlug: "demo" }));
  });
});

describe("signed-in respondent", () => {
  it("shows who is submitting with the consent sentence, and submits with the idempotency key", async () => {
    signedIn();
    const u = userEvent.setup();
    mount();
    const line = await screen.findByTestId("identity-line");
    expect(line.textContent).toContain("Asha Rao");
    expect(line.textContent).toContain("asha@example.com");
    expect(line.textContent).toContain(CONSENT_SENTENCE);
    await fillAndSubmit(u);
    await screen.findByText("Response submitted");
    const body = submitCalls()[0]![1] as { submissionKey: string };
    expect(body.submissionKey).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    // The attempt is over: nothing is left in storage.
    expect(Object.keys(localStorage).filter((k) => k.startsWith(PENDING_PREFIX))).toHaveLength(0);
  });

  it("Not you? logs out best-effort, clears identity records and opens a fresh prompt with the answers", async () => {
    signedIn();
    apiMock.publicAuthedPost.mockImplementation(async (path: string) => {
      if (path === "/api/auth/logout") throw new TypeError("offline"); // logout failing must not block
      return undefined;
    });
    const u = userEvent.setup();
    mount();
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    await u.click(await screen.findByRole("button", { name: "Not you?" }));
    const dialog = await screen.findByRole("dialog");
    expect(getToken()).toBeNull();
    expect(screen.queryByTestId("identity-line")).toBeNull();
    expect((screen.getByLabelText(/your name/i) as HTMLInputElement).value).toBe("Asha");
    const fresh = findLatestPending("demo", "f1");
    expect(fresh?.state).toBe("awaiting-auth");
    expect(fresh?.answers).toEqual({ q1: "Asha" });
    expect(within(dialog).getByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("ALREADY_RESPONDED shows the already-responded screen with a link to the stored response", async () => {
    signedIn();
    apiMock.publicAuthedPost.mockRejectedValueOnce(new ApiRequestError("ALREADY_RESPONDED", "dup", { responseId: "resp_old" }));
    apiMock.publicAuthedGet.mockImplementation(async (path: string) => {
      if (path === "/api/auth/me") return { user: state.me };
      return { responded: true, response: { id: "resp_old", submittedAt: "2026-12-10T10:00:00Z", answers: {} } };
    });
    const u = userEvent.setup();
    mount();
    await fillAndSubmit(u);
    const card = await screen.findByTestId("already-responded");
    expect(within(card).getByRole("link", { name: "View my response" }).getAttribute("href")).toBe("/me/registrations/resp_old");
    expect(Object.keys(localStorage).filter((k) => k.startsWith(PENDING_PREFIX))).toHaveLength(0);
  });
});

describe("auto-submit after sign-in", () => {
  function storeAuthedRecord(overrides: Partial<ReturnType<typeof createPending>> = {}) {
    const rec = {
      ...createPending({
        slug: "demo",
        formId: "f1",
        schemaVersion: 1,
        snapshot: {
          answers: { q1: "Typed before sign-in" },
          email: "",
          history: [0],
          shuffleSeed: null,
          respondentAmount: "",
          manualPay: { utr: "", proofUrl: "" },
          resumeToken: null,
        },
        promptOpen: false,
      }),
      state: "authed" as const,
      userId: "u1",
      authedAt: Date.now() - 5000,
      ...overrides,
    };
    writePending(rec);
    return rec;
  }

  it("restores the form and submits exactly once for the account that signed in", async () => {
    signedIn();
    const rec = storeAuthedRecord();
    mount();
    await screen.findByText("Response submitted");
    expect(submitCalls()).toHaveLength(1);
    const body = submitCalls()[0]![1] as { answers: Record<string, string>; submissionKey: string };
    expect(body.answers).toEqual({ q1: "Typed before sign-in" });
    expect(body.submissionKey).toBe(rec.submissionKey);
    expect(localStorage.getItem(pendingKey("demo", rec.attemptId))).toBeNull();
  });

  it("two same-form attempts: the attempt named by the callback is restored and submitted, not the newest", async () => {
    signedIn();
    const mine = storeAuthedRecord();
    // A newer attempt from another tab on the same form.
    const other = createPending({
      slug: "demo",
      formId: "f1",
      schemaVersion: 1,
      snapshot: {
        answers: { q1: "Other tab answer" },
        email: "",
        history: [0],
        shuffleSeed: null,
        respondentAmount: "",
        manualPay: { utr: "", proofUrl: "" },
        resumeToken: null,
      },
      promptOpen: false,
    });
    writePending({ ...other, savedAt: Date.now() + 5000 });
    window.history.replaceState(null, "", `/f/demo?attempt=${mine.attemptId}`);
    mount("/f/demo");
    await screen.findByText("Response submitted");
    expect(submitCalls()).toHaveLength(1);
    const body = submitCalls()[0]![1] as { answers: Record<string, string>; submissionKey: string };
    expect(body.answers).toEqual({ q1: "Typed before sign-in" });
    expect(body.submissionKey).toBe(mine.submissionKey);
    expect(window.location.search).not.toContain("attempt");
  });
  it("an explicit ?attempt= hint that does not resolve fails closed: another record is never submitted", async () => {
    signedIn();
    const other = storeAuthedRecord();
    window.history.replaceState(null, "", "/f/demo?attempt=does-not-exist");
    mount("/f/demo");
    await screen.findByLabelText(/your name/i);
    await new Promise((r) => setTimeout(r, 50));
    expect(submitCalls()).toHaveLength(0);
    expect(screen.queryByText("Response submitted")).toBeNull();
    expect(localStorage.getItem(pendingKey("demo", other.attemptId))).not.toBeNull();
    expect(window.location.search).not.toContain("attempt");
  });
  it("does NOT submit for a token that belongs to someone else", async () => {
    signedIn();
    storeAuthedRecord({ userId: "someone-else" });
    mount();
    expect(((await screen.findByLabelText(/your name/i)) as HTMLInputElement).value).toBe("Typed before sign-in");
    await new Promise((r) => setTimeout(r, 300));
    expect(submitCalls()).toHaveLength(0);
    expect(screen.queryByText("Response submitted")).toBeNull();
  });

  it("does NOT submit from an awaiting-auth record or a stale sign-in", async () => {
    signedIn();
    storeAuthedRecord({ state: "awaiting-auth" });
    mount();
    await screen.findByLabelText(/your name/i);
    await new Promise((r) => setTimeout(r, 300));
    expect(submitCalls()).toHaveLength(0);
    cleanup();
    localStorage.clear();
    storeAuthedRecord({ authedAt: Date.now() - 20 * 60 * 1000 });
    mount();
    await screen.findByLabelText(/your name/i);
    await new Promise((r) => setTimeout(r, 300));
    expect(submitCalls()).toHaveLength(0);
  });

  it("a failed Google redirect reopens the prompt with the answers intact", async () => {
    storeAuthedRecord({ state: "awaiting-auth", promptOpen: false });
    window.history.replaceState(null, "", "/f/demo?signin=failed");
    mount("/f/demo");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Google sign-in did not finish. Your answers are saved./)).toBeTruthy();
    expect(((await screen.findByLabelText(/your name/i)) as HTMLInputElement).value).toBe("Typed before sign-in");
    // The parameter is removed as soon as it has been read.
    expect(window.location.search).not.toContain("signin");
  });

  it("H3: a delayed form fetch cannot overwrite the stored draft before it is restored", async () => {
    signedIn();
    const rec = storeAuthedRecord({ state: "awaiting-auth" });
    let release: () => void = () => {};
    state.formGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mount();
    // The page holds its empty initial state while the form is still loading.
    await new Promise((r) => setTimeout(r, 900));
    expect(JSON.parse(localStorage.getItem(pendingKey("demo", rec.attemptId))!).answers).toEqual({ q1: "Typed before sign-in" });
    await act(async () => release());
    expect(((await screen.findByLabelText(/your name/i)) as HTMLInputElement).value).toBe("Typed before sign-in");
    await new Promise((r) => setTimeout(r, 600));
    expect(JSON.parse(localStorage.getItem(pendingKey("demo", rec.attemptId))!).answers).toEqual({ q1: "Typed before sign-in" });
  });
});

describe("paid forms (H2)", () => {
  const triple = { razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "sig_1" };
  let handler: ((resp: typeof triple) => void) | null = null;
  let razorpayConstructed = 0;

  beforeEach(() => {
    handler = null;
    razorpayConstructed = 0;
    state.form = formPayload({ payment: PAID });
    signedIn();
    (window as unknown as { Razorpay: unknown }).Razorpay = class {
      constructor(options: { handler: (resp: typeof triple) => void }) {
        razorpayConstructed += 1;
        handler = options.handler;
      }
      open() {}
    };
  });

  async function payOnce(u: ReturnType<typeof userEvent.setup>) {
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    await u.click(screen.getByRole("button", { name: /pay .*submit/i }));
    await waitFor(() => expect(handler).not.toBeNull());
    await act(async () => handler!(triple));
  }

  it("the payment is tied to the account: sign-in comes before the order", async () => {
    signedIn(null);
    const u = userEvent.setup();
    mount();
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    await u.click(screen.getByRole("button", { name: /pay .*submit/i }));
    await screen.findByRole("dialog");
    expect(apiMock.createPaymentOrder).not.toHaveBeenCalled();
    expect(razorpayConstructed).toBe(0);
  });

  it.each([
    ["a network error", () => new TypeError("Failed to fetch")],
    ["an HTTP 500", () => new ApiRequestError("INTERNAL_SERVER_ERROR", "Server error")],
    ["a bot-check failure", () => new ApiRequestError("TURNSTILE_FAILED", "bot check")],
    ["a validation error", () => new ApiRequestError("VALIDATION_ERROR", "Invalid")],
  ])("after %s the saved payment is reused: no second order, no second Checkout, one response", async (_name, makeError) => {
    const u = userEvent.setup();
    mount();
    apiMock.publicAuthedPost.mockImplementation(async (path: string) => {
      if (path.endsWith("/responses")) throw makeError();
      return undefined;
    });
    await payOnce(u);
    await screen.findByText(/Your payment was received but we could not save your response/);
    // The triple was stored BEFORE the first save attempt and kept after the failure.
    const stored = findLatestPending("demo", "f1");
    expect(stored?.payment).toEqual({
      razorpayOrderId: "order_1",
      razorpayPaymentId: "pay_1",
      razorpaySignature: "sig_1",
    });
    expect(submitCalls()).toHaveLength(1);

    // Retry: the server accepts this time.
    apiMock.publicAuthedPost.mockImplementation(async (path: string) =>
      path.endsWith("/responses") ? { response: { id: "resp_1", submittedAt: new Date().toISOString() } } : undefined,
    );
    await u.click(screen.getByRole("button", { name: /pay .*submit/i }));
    await screen.findByText("Response submitted");
    expect(apiMock.createPaymentOrder).toHaveBeenCalledTimes(1);
    expect(razorpayConstructed).toBe(1);
    const retryBody = submitCalls()[1]![1] as { payment: unknown; submissionKey: string };
    expect(retryBody.payment).toEqual({ razorpayOrderId: "order_1", razorpayPaymentId: "pay_1", razorpaySignature: "sig_1" });
    expect(retryBody.submissionKey).toBe((submitCalls()[0]![1] as { submissionKey: string }).submissionKey);
    expect(Object.keys(localStorage).filter((k) => k.startsWith(PENDING_PREFIX))).toHaveLength(0);
  });

  it("a lost success response: the retry posts the same payment and the server's replay completes it", async () => {
    const u = userEvent.setup();
    mount();
    apiMock.publicAuthedPost.mockImplementationOnce(async () => {
      throw new TypeError("connection lost after the server saved it");
    });
    await payOnce(u);
    await screen.findByText(/Your payment was received but we could not save your response/);
    await u.click(screen.getByRole("button", { name: /pay .*submit/i }));
    await screen.findByText("Response submitted");
    expect(apiMock.createPaymentOrder).toHaveBeenCalledTimes(1);
    expect(submitCalls()).toHaveLength(2);
  });

  it("SIGNIN_REQUIRED after paying reopens the prompt (no payment-received error) and keeps the payment for the retry", async () => {
    const u = userEvent.setup();
    mount();
    apiMock.publicAuthedPost.mockImplementationOnce(async () => {
      throw new ApiRequestError("SIGNIN_REQUIRED", "Please sign in");
    });
    await payOnce(u);
    await screen.findByRole("dialog");
    expect(screen.queryByText(/Your payment was received but we could not save/)).toBeNull();
    expect(findLatestPending("demo", "f1")?.payment?.razorpayPaymentId).toBe("pay_1");
  });

  it("ALREADY_RESPONDED after paying says the payment was received and points to My registrations", async () => {
    const u = userEvent.setup();
    mount();
    apiMock.publicAuthedPost.mockImplementationOnce(async () => {
      throw new ApiRequestError("ALREADY_RESPONDED", "dup", { responseId: "resp_old" });
    });
    await payOnce(u);
    await screen.findByText(/Your payment was received \(payment id pay_1\)/);
    expect(findLatestPending("demo", "f1")?.payment).toBeUndefined();
  });
});
