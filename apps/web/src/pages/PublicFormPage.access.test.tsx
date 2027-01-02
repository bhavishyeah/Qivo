// @vitest-environment jsdom
import "./__a11yStub";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const CONSENT = "2026-12-v1";
type FormShape = Record<string, unknown>;

const state = vi.hoisted(() => ({
  form: {} as FormShape,
  me: null as null | { id: string; name: string; email: string; consentVersion: string | null },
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
import { createPending, writePending } from "../lib/pendingSubmit";
import { __resetMemoryStorage } from "../lib/safeStorage";

function access(mode: string, extra: FormShape = {}): FormShape {
  return {
    mode,
    domains: [],
    googleOnly: mode === "domain" || mode === "email_list",
    needsCode: mode === "code",
    needsRoll: mode === "roll_list",
    ...extra,
  };
}

function formPayload(overrides: FormShape = {}): FormShape {
  return {
    id: "f1",
    slug: "demo",
    title: "Hackathon registration",
    description: "Sign up for the hackathon.",
    branding: { workspaceName: "Robotics Club", logoUrl: null, primaryColor: null },
    capacity: { enabled: false },
    payment: { required: false },
    respondentSignin: { required: false, requireVerifiedEmail: false, consentVersion: CONSENT },
    access: access("code"),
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

function mount() {
  return render(
    <MemoryRouter initialEntries={["/f/demo"]}>
      <Routes>
        <Route path="/f/:slug" element={<PublicFormPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const submitCalls = () => apiMock.publicAuthedPost.mock.calls.filter((c) => String(c[0]).endsWith("/responses"));
const checkCalls = () => apiMock.publicAuthedPost.mock.calls.filter((c) => String(c[0]).endsWith("/access-check"));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  __resetMemoryStorage();
  setToken(null);
  state.form = formPayload();
  state.me = null;
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn() as never;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  apiMock.publicGet.mockImplementation(async (path: string) => {
    if (path.includes("/signin-state")) return { required: (state.form.respondentSignin as { required: boolean }).required };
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
    if (path.endsWith("/responses")) return { response: { id: "resp_1", submittedAt: new Date().toISOString() } };
    if (path.endsWith("/access-check")) return { ok: true };
    return undefined;
  });
  apiMock.createPaymentOrder.mockResolvedValue({ orderId: "order_1", amount: 50000, currency: "INR", keyId: "rzp_test" });
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { Razorpay?: unknown }).Razorpay;
});

function signedIn() {
  state.me = { id: "u1", name: "Asha Rao", email: "asha@gmail.com", consentVersion: CONSENT };
  setToken("session-token");
}

describe("access code gate", () => {
  it("hides the questions until the server accepts the code, shows its message on a wrong code, then sends the code with the submit", async () => {
    const u = userEvent.setup();
    mount();
    const gate = await screen.findByTestId("access-gate");
    expect(screen.queryByRole("textbox", { name: /your name/i })).toBeNull();
    apiMock.publicAuthedPost.mockImplementationOnce(async () => {
      throw new ApiRequestError("ACCESS_DENIED", "That access code is not right. Check it with the organiser.", { reason: "code" });
    });
    await u.type(within(gate).getByLabelText("Access code"), "WRONG");
    await u.click(within(gate).getByRole("button", { name: "Continue" }));
    expect((await within(gate).findByRole("alert")).textContent).toBe("That access code is not right. Check it with the organiser.");
    expect(screen.queryByRole("textbox", { name: /your name/i })).toBeNull();

    await u.clear(within(gate).getByLabelText("Access code"));
    await u.type(within(gate).getByLabelText("Access code"), "  open-sesame ");
    await u.click(within(gate).getByRole("button", { name: "Continue" }));
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    expect(screen.queryByTestId("access-gate")).toBeNull();
    expect(checkCalls()[1]![1]).toEqual({ access: { code: "open-sesame" } });
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    await screen.findByText("Response submitted");
    expect(submitCalls()[0]![1]).toMatchObject({ access: { code: "open-sesame" } });
  });

  it("returns to the gate with the message when the server rejects the code at submit", async () => {
    const u = userEvent.setup();
    mount();
    const gate = await screen.findByTestId("access-gate");
    await u.type(within(gate).getByLabelText("Access code"), "abcd");
    await u.click(within(gate).getByRole("button", { name: "Continue" }));
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    apiMock.publicAuthedPost.mockImplementationOnce(async () => {
      throw new ApiRequestError("ACCESS_DENIED", "That access code is not right. Check it with the organiser.", { reason: "code" });
    });
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    const again = await screen.findByTestId("access-gate");
    expect(within(again).getByRole("alert").textContent).toContain("not right");
  });

  it("does not gate an 'anyone' form", async () => {
    state.form = formPayload({ access: access("anyone") });
    mount();
    await screen.findByLabelText(/your name/i);
    expect(screen.queryByTestId("access-gate")).toBeNull();
  });

  it("restores a verified code from the pending record so the gate is not shown again", async () => {
    const record = createPending({
      slug: "demo",
      formId: "f1",
      schemaVersion: 1,
      snapshot: {
        answers: { q1: "Asha" },
        email: "",
        history: [0],
        shuffleSeed: null,
        respondentAmount: "",
        manualPay: { utr: "", proofUrl: "" },
        resumeToken: null,
        access: { code: "open-sesame" },
      },
      promptOpen: false,
    });
    writePending(record);
    const u = userEvent.setup();
    mount();
    expect(((await screen.findByLabelText(/your name/i)) as HTMLInputElement).value).toBe("Asha");
    expect(screen.queryByTestId("access-gate")).toBeNull();
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    await screen.findByText("Response submitted");
    expect(submitCalls()[0]![1]).toMatchObject({ access: { code: "open-sesame" } });
  });
});

describe("roll number gate", () => {
  beforeEach(() => {
    state.form = formPayload({ access: access("roll_list") });
  });

  it("asks for the roll number and sends it as rollNumber", async () => {
    const u = userEvent.setup();
    mount();
    const gate = await screen.findByTestId("access-gate");
    await u.type(within(gate).getByLabelText("Roll number"), "2021-cs-014");
    await u.click(within(gate).getByRole("button", { name: "Continue" }));
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    await screen.findByText("Response submitted");
    expect(submitCalls()[0]![1]).toMatchObject({ access: { rollNumber: "2021-cs-014" } });
  });

  it("a reused roll number (409 without a response id) shows the plain message at the gate, not the stored response", async () => {
    const u = userEvent.setup();
    mount();
    const gate = await screen.findByTestId("access-gate");
    await u.type(within(gate).getByLabelText("Roll number"), "2021-CS-014");
    await u.click(within(gate).getByRole("button", { name: "Continue" }));
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    apiMock.publicAuthedPost.mockImplementationOnce(async () => {
      throw new ApiRequestError("ALREADY_RESPONDED", "This roll number has already responded.");
    });
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    const again = await screen.findByTestId("access-gate");
    expect(within(again).getByRole("alert").textContent).toBe("This roll number has already responded.");
    expect(apiMock.publicAuthedGet.mock.calls.some((c) => String(c[0]).includes("/my-response"))).toBe(false);
  });

  it("shows the server message when the roll number is not on the list", async () => {
    const u = userEvent.setup();
    mount();
    const gate = await screen.findByTestId("access-gate");
    apiMock.publicAuthedPost.mockImplementationOnce(async () => {
      throw new ApiRequestError("ACCESS_DENIED", "That roll number is not on this form's list. Check it and try again, or ask the organiser.", { reason: "roll" });
    });
    await u.type(within(gate).getByLabelText("Roll number"), "nope");
    await u.click(within(gate).getByRole("button", { name: "Continue" }));
    expect((await within(gate).findByRole("alert")).textContent).toContain("not on this form's list");
  });
});

describe("identity modes (domain / approved list)", () => {
  it("tells the respondent which domain is needed before they start", async () => {
    state.form = formPayload({
      access: access("domain", { domains: ["college.edu.in"] }),
      respondentSignin: { required: true, requireVerifiedEmail: false, consentVersion: CONSENT },
    });
    mount();
    await screen.findByLabelText(/your name/i);
    expect(screen.getByText(/only for people with a @college.edu.in email/)).toBeTruthy();
    expect(screen.queryByTestId("access-gate")).toBeNull();
  });

  it("the sign-in prompt offers Google only", async () => {
    state.form = formPayload({
      access: access("domain", { domains: ["college.edu.in"] }),
      respondentSignin: { required: true, requireVerifiedEmail: false, consentVersion: CONSENT },
    });
    const u = userEvent.setup();
    mount();
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    const dialog = await screen.findByRole("dialog");
    await u.click(within(dialog).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(within(dialog).getByTestId("google-unavailable")).toBeTruthy());
    expect(within(dialog).queryByRole("tab")).toBeNull();
    expect(within(dialog).queryByLabelText("Password")).toBeNull();
  });

  it("a rejected domain shows the plain message with 'Use a different account'", async () => {
    state.form = formPayload({
      access: access("domain", { domains: ["college.edu.in"] }),
      respondentSignin: { required: true, requireVerifiedEmail: false, consentVersion: CONSENT },
    });
    signedIn();
    apiMock.publicAuthedPost.mockImplementationOnce(async () => {
      throw new ApiRequestError(
        "ACCESS_DENIED",
        "This form is only for people with a @college.edu.in email. You are signed in as asha@gmail.com. Sign in with your college account.",
        { reason: "domain" },
      );
    });
    const u = userEvent.setup();
    mount();
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    await u.click(screen.getByRole("button", { name: /submit response/i }));
    const card = await screen.findByTestId("access-denied");
    expect(card.textContent).toContain("You are signed in as asha@gmail.com");
    expect(within(card).getByRole("button", { name: "Use a different account" })).toBeTruthy();
    expect(screen.queryByText("Response submitted")).toBeNull();
    // The answers stay in the form.
    expect((screen.getByLabelText(/your name/i) as HTMLInputElement).value).toBe("Asha");
  });
});

describe("paid forms", () => {
  it("never opens Checkout when the order call is rejected by the access gate", async () => {
    state.form = formPayload({
      access: access("email_list"),
      respondentSignin: { required: true, requireVerifiedEmail: false, consentVersion: CONSENT },
      payment: { required: true, mode: "fixed", amount: 50000, currency: "INR", keyId: "rzp_test", configured: true, description: null },
    });
    signedIn();
    const Razorpay = vi.fn();
    (window as unknown as { Razorpay?: unknown }).Razorpay = Razorpay;
    apiMock.createPaymentOrder.mockRejectedValueOnce(
      new ApiRequestError(
        "ACCESS_DENIED",
        "This form is only for invited people, and asha@gmail.com is not on the list. Try another Google account or ask the organiser.",
        { reason: "not_listed" },
      ),
    );
    const u = userEvent.setup();
    mount();
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    await u.click(screen.getByRole("button", { name: /pay/i }));
    const card = await screen.findByTestId("access-denied");
    expect(card.textContent).toContain("is not on the list");
    expect(Razorpay).not.toHaveBeenCalled();
    expect(submitCalls()).toHaveLength(0);
  });

  it("sends the verified code with the payment order", async () => {
    state.form = formPayload({
      access: access("code"),
      payment: { required: true, mode: "fixed", amount: 50000, currency: "INR", keyId: "rzp_test", configured: true, description: null },
    });
    (window as unknown as { Razorpay?: unknown }).Razorpay = vi.fn(() => ({ open: vi.fn() }));
    const u = userEvent.setup();
    mount();
    const gate = await screen.findByTestId("access-gate");
    await u.type(within(gate).getByLabelText("Access code"), "open-sesame");
    await u.click(within(gate).getByRole("button", { name: "Continue" }));
    await u.type(await screen.findByLabelText(/your name/i), "Asha");
    await u.click(screen.getByRole("button", { name: /pay/i }));
    await waitFor(() => expect(apiMock.createPaymentOrder).toHaveBeenCalled());
    expect(apiMock.createPaymentOrder.mock.calls[0]![1]).toMatchObject({ access: { code: "open-sesame" } });
  });
});
