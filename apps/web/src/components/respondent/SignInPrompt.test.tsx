// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const apiMock = vi.hoisted(() => ({
  authFormPost: vi.fn(),
  publicAuthedPost: vi.fn(),
  setToken: vi.fn(() => true),
}));
vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return { ...actual, ...apiMock };
});
vi.mock("../../lib/gis", () => ({ loadGoogleIdentity: vi.fn(() => new Promise(() => {})) }));

import SignInPrompt from "./SignInPrompt";
import { ApiRequestError } from "../../lib/api";
import { CONSENT_SENTENCE, CONSENT_VERSION, REJECT_EXPLANATION } from "../../lib/consentCopy";

const user = { id: "u1", name: "Asha", email: "asha@example.com", consentVersion: CONSENT_VERSION };

function mount(overrides: Partial<React.ComponentProps<typeof SignInPrompt>> = {}) {
  const props = {
    mode: "signin" as const,
    slug: "demo-form",
    attemptId: "attempt_aaaaaaaaaaaa",
    workspaceName: "Robotics Club",
    onAccept: vi.fn(),
    onReject: vi.fn(),
    onClose: vi.fn(),
    onAuthenticated: vi.fn(),
    onStartGoogleRedirect: vi.fn(() => true),
    ...overrides,
  };
  render(
    <MemoryRouter>
      <SignInPrompt {...props} />
    </MemoryRouter>,
  );
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.setToken.mockReturnValue(true);
  window.matchMedia = ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe("consent card", () => {
  it("is shown first, with the exact sentence, equal Accept and Reject buttons and the two links", () => {
    mount();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByTestId("consent-sentence").textContent).toBe(CONSENT_SENTENCE);
    const accept = within(dialog).getByRole("button", { name: "Accept" });
    const reject = within(dialog).getByRole("button", { name: "Reject" });
    // Same element type and class: neither is a filled primary button.
    expect(accept.className).toBe(reject.className);
    expect(accept.className).not.toMatch(/primary/);
    expect(accept.tagName).toBe(reject.tagName);
    const hrefs = within(dialog)
      .getAllByRole("link")
      .map((a) => (a as HTMLAnchorElement).getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["/terms", "/privacy"]));
    for (const a of within(dialog).getAllByRole("link")) expect(a.getAttribute("target")).toBe("_blank");
  });

  it("mounts no email form and no Google control before Accept", () => {
    mount({ googleClientId: "client" });
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByRole("button", { name: /continue with google/i })).toBeNull();
  });

  it("Reject keeps the form, calls no auth endpoint and says why submitting needs the details", async () => {
    const props = mount();
    await userEvent.setup().click(screen.getByRole("button", { name: "Reject" }));
    expect(props.onReject).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("reject-explanation").textContent).toBe(REJECT_EXPLANATION);
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
    expect(props.onAuthenticated).not.toHaveBeenCalled();
    // The card stays so the respondent can change their mind.
    expect(screen.getByRole("button", { name: "Accept" })).toBeTruthy();
  });

  it("the consent-only prompt posts consent, then continues", async () => {
    apiMock.publicAuthedPost.mockResolvedValue({ consentVersion: CONSENT_VERSION });
    const props = mount({ mode: "consent" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(props.onAccept).toHaveBeenCalledTimes(1));
    expect(apiMock.publicAuthedPost).toHaveBeenCalledWith("/api/auth/consent", {
      accepted: true,
      version: CONSENT_VERSION,
      formSlug: "demo-form",
      attemptId: "attempt_aaaaaaaaaaaa",
    });
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
  });
});

describe("create account and log in", () => {
  async function accept() {
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Accept" }));
    return u;
  }

  it("signs up with consent and attribution, saves the token, and reports the account", async () => {
    apiMock.authFormPost.mockResolvedValue({ token: "tok", user });
    const props = mount();
    const u = await accept();
    await u.type(screen.getByLabelText("Full name"), "Asha Rao");
    await u.type(screen.getByLabelText("Email"), "asha@example.com");
    await u.type(screen.getByLabelText("Password"), "password123");
    await u.click(screen.getByRole("button", { name: "Create account and submit" }));
    await waitFor(() => expect(props.onAuthenticated).toHaveBeenCalledTimes(1));
    expect(apiMock.authFormPost).toHaveBeenCalledWith("/api/auth/signup", {
      name: "Asha Rao",
      email: "asha@example.com",
      password: "password123",
      source: "form",
      consent: { accepted: true, version: CONSENT_VERSION },
      formSlug: "demo-form",
      attemptId: "attempt_aaaaaaaaaaaa",
    });
    expect(apiMock.setToken).toHaveBeenCalledWith("tok");
    expect(props.onAuthenticated).toHaveBeenCalledWith(
      expect.objectContaining({ user, method: "password", persisted: true, newAccount: true }),
    );
  });

  it("flags a tab-only sign-in when storage could not hold the token, but still continues", async () => {
    apiMock.setToken.mockReturnValue(false);
    apiMock.authFormPost.mockResolvedValue({ token: "tok", user });
    const props = mount();
    const u = await accept();
    await u.click(screen.getByRole("tab", { name: "Log in" }));
    await u.type(screen.getByLabelText("Email"), "asha@example.com");
    await u.type(screen.getByLabelText("Password"), "password123");
    await u.click(screen.getByRole("button", { name: "Log in and submit" }));
    await waitFor(() => expect(props.onAuthenticated).toHaveBeenCalled());
    expect(props.onAuthenticated).toHaveBeenCalledWith(expect.objectContaining({ persisted: false, newAccount: false }));
  });

  it("shows inline errors, focuses the first invalid field and keeps what was typed", async () => {
    mount();
    const u = await accept();
    await u.type(screen.getByLabelText("Email"), "not-an-email");
    await u.click(screen.getByRole("button", { name: "Create account and submit" }));
    const name = screen.getByLabelText("Full name");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(name);
    expect(screen.getByText(/valid email/i)).toBeTruthy();
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("not-an-email");
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
  });

  it("an existing account moves to Log in, keeps the email and says so", async () => {
    apiMock.authFormPost.mockRejectedValue(new ApiRequestError("EMAIL_ALREADY_EXISTS", "exists"));
    mount();
    const u = await accept();
    await u.type(screen.getByLabelText("Full name"), "Asha Rao");
    await u.type(screen.getByLabelText("Email"), "asha@example.com");
    await u.type(screen.getByLabelText("Password"), "password123");
    await u.click(screen.getByRole("button", { name: "Create account and submit" }));
    await screen.findByText("You already have a Qivo account. Log in to continue.");
    expect(screen.getByRole("tab", { name: "Log in" }).getAttribute("aria-selected")).toBe("true");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("asha@example.com");
  });

  it("wrong credentials and network failures are plain, and keep the answers message", async () => {
    apiMock.authFormPost.mockRejectedValueOnce(new ApiRequestError("INVALID_CREDENTIALS", "x"));
    mount();
    const u = await accept();
    await u.click(screen.getByRole("tab", { name: "Log in" }));
    await u.type(screen.getByLabelText("Email"), "asha@example.com");
    await u.type(screen.getByLabelText("Password"), "password123");
    await u.click(screen.getByRole("button", { name: "Log in and submit" }));
    await screen.findByText(/That email and password do not match/);
    apiMock.authFormPost.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await u.click(screen.getByRole("button", { name: "Log in and submit" }));
    await screen.findByText("Could not reach Qivo. Your answers are saved. Try again.");
  });

  it("offers the redirect Google button on touch-sized screens and reports a storage refusal", async () => {
    const props = mount({ googleClientId: "client", onStartGoogleRedirect: vi.fn(() => false) });
    const u = await accept();
    await u.click(screen.getByRole("button", { name: /continue with google/i }));
    expect(props.onStartGoogleRedirect).toHaveBeenCalledTimes(1);
    await screen.findByText(/Google sign-in needs browser storage/);
    expect((screen.getByRole("button", { name: /continue with google/i }) as HTMLButtonElement).disabled).toBe(true);
    // In-place email sign-in stays available.
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });

  it("disables the redirect when the page could not store the answers", async () => {
    mount({ googleClientId: "client", redirectDisabledReason: "Google sign-in needs browser storage for this form." });
    await accept();
    expect((screen.getByRole("button", { name: /continue with google/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("closing", () => {
  it("Escape and the close button call onClose and never touch auth", async () => {
    const props = mount();
    const u = userEvent.setup();
    await u.keyboard("{Escape}");
    expect(props.onClose).toHaveBeenCalledTimes(1);
    await u.click(screen.getByRole("button", { name: "Close and keep my answers" }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
  });

  it("while the final submit is in flight the prompt is busy and cannot be dismissed", async () => {
    const props = mount({ busy: true });
    await userEvent.setup().keyboard("{Escape}");
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Close and keep my answers" })).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/Submitting your response/);
    expect(document.querySelector(".rsp-body")?.getAttribute("aria-busy")).toBe("true");
  });

  it("puts focus on the heading and traps Tab inside the dialog", async () => {
    mount();
    expect(document.activeElement?.textContent).toBe("Almost done");
    const dialog = screen.getByRole("dialog");
    const u = userEvent.setup();
    for (let i = 0; i < 12; i++) await u.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("labels the dialog and shows the progress strip and the footer sentence", () => {
    mount();
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(screen.getByLabelText("Step 2 of 3: Sign in")).toBeTruthy();
    // The consent card already carries the sentence and links; no duplicate footer.
    expect(dialog.querySelector(".rsp-footer")).toBeNull();
  });

  it("keeps focus inside the dialog after Accept removes the focused button, in both Tab directions", async () => {
    mount();
    const dialog = screen.getByRole("dialog");
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Accept" }));
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(within(dialog).getByRole("heading", { name: "Almost done" }));
    expect(dialog.querySelector(".rsp-footer")?.textContent).toContain(CONSENT_SENTENCE);
    for (let i = 0; i < 12; i++) await u.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 12; i++) await u.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    // Focus lost to body (as when the focused node is removed): Tab pulls it back in.
    (document.activeElement as HTMLElement).blur();
    await u.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("keeps focus on the heading when the desktop Google button branch swaps after Accept", async () => {
    // Desktop (fine pointer, wide) renders the GIS button; a load failure swaps it for the
    // redirect button after Accept. Focus must not drop to <body>.
    const { loadGoogleIdentity } = await import("../../lib/gis");
    let fail: (reason?: unknown) => void = () => {};
    vi.mocked(loadGoogleIdentity).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    window.matchMedia = ((query: string) => ({ matches: true, media: query })) as unknown as typeof window.matchMedia;
    mount({ googleClientId: "client" });
    const dialog = screen.getByRole("dialog");
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Accept" }));
    const heading = within(dialog).getByRole("heading", { name: "Almost done" });
    expect(document.activeElement).toBe(heading);
    fail(new Error("blocked"));
    await screen.findByRole("button", { name: /continue with google/i });
    expect(document.activeElement).toBe(heading);
  });
});

describe("one Google control", () => {
  const HINT = /trouble signing in\?/i;
  function googleControls(dialog: HTMLElement) {
    return dialog.querySelectorAll('[data-testid="gis-button"], .rsp-google-btn').length;
  }
  async function accept() {
    await userEvent.setup().click(screen.getByRole("button", { name: "Accept" }));
    return screen.getByRole("dialog");
  }

  it("desktop with the popup button ready: one control plus the in-tab hint", async () => {
    window.matchMedia = ((query: string) => ({ matches: true, media: query })) as unknown as typeof window.matchMedia;
    mount({ googleClientId: "client" });
    const dialog = await accept();
    expect(googleControls(dialog)).toBe(1);
    expect(dialog.querySelector('[data-testid="gis-button"]')).toBeTruthy();
    expect(within(dialog).getByText(HINT)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Continue in this tab" })).toBeTruthy();
  });

  it("desktop after the popup button fails: the redirect button replaces it and the hint is gone", async () => {
    const { loadGoogleIdentity } = await import("../../lib/gis");
    let fail: (reason?: unknown) => void = () => {};
    vi.mocked(loadGoogleIdentity).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    window.matchMedia = ((query: string) => ({ matches: true, media: query })) as unknown as typeof window.matchMedia;
    mount({ googleClientId: "client" });
    const dialog = await accept();
    fail(new Error("blocked"));
    await screen.findByRole("button", { name: /continue with google/i });
    expect(googleControls(dialog)).toBe(1);
    expect(dialog.querySelector('[data-testid="gis-button"]')).toBeNull();
    expect(within(dialog).queryByText(HINT)).toBeNull();
  });

  it("phone or coarse pointer: one redirect button and no hint", async () => {
    mount({ googleClientId: "client" });
    const dialog = await accept();
    expect(await screen.findByRole("button", { name: /continue with google/i })).toBeTruthy();
    expect(googleControls(dialog)).toBe(1);
    expect(within(dialog).queryByText(HINT)).toBeNull();
  });

  it("the password eye toggle exposes its state", async () => {
    mount();
    await accept();
    const u = userEvent.setup();
    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await u.click(toggle);
    expect(screen.getByRole("button", { name: "Hide password" }).getAttribute("aria-pressed")).toBe("true");
  });
});