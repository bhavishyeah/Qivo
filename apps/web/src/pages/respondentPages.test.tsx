// @vitest-environment jsdom
import "./__a11yStub";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), authFormPost: vi.fn() }));
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: { ...actual.api, get: apiMock.get, post: apiMock.post }, authFormPost: apiMock.authFormPost };
});

import MyRegistrationsPage from "./MyRegistrationsPage";
import MyRegistrationDetailPage from "./MyRegistrationDetailPage";
import GoogleCallbackPage from "./GoogleCallbackPage";
import PrivacyPage from "./PrivacyPage";
import TermsPage from "./TermsPage";
import UserMenu from "../components/UserMenu";
import { FunnelChart } from "../components/FunnelChart";
import { identityColumns } from "../lib/responseIdentity";
import { listWorkspaces } from "../lib/workspaces";
import { ApiRequestError, getToken, setToken } from "../lib/api";
import { CONSENT_SENTENCE, CONSENT_VERSION } from "../lib/consentCopy";
import { createPending, pendingKey, readPending, writePending } from "../lib/pendingSubmit";
import { oauthKey, startGoogleRedirect } from "../lib/googleRedirect";
import { __resetMemoryStorage } from "../lib/safeStorage";
import type { RegistrationSummary, ResponseRecord } from "../types";

function item(id: string, overrides: Partial<RegistrationSummary> = {}): RegistrationSummary {
  return {
    responseId: id,
    submittedAt: "2026-12-10T10:00:00.000Z",
    form: { slug: `form-${id}`, title: `Event ${id}`, workspaceName: "Robotics Club", logoUrl: null, status: "open" },
    payment: null,
    canEdit: false,
    ...overrides,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  __resetMemoryStorage();
  setToken(null);
});
afterEach(cleanup);

describe("My registrations", () => {
  it("shows the empty state", async () => {
    apiMock.get.mockResolvedValue({ items: [], nextCursor: null });
    render(
      <MemoryRouter>
        <MyRegistrationsPage />
      </MemoryRouter>,
    );
    await screen.findByText("No registrations yet");
    expect(screen.getByText("Forms you submit while signed in will show up here.")).toBeTruthy();
  });

  it("lists registrations with date, payment status and a link, and loads more by cursor", async () => {
    apiMock.get
      .mockResolvedValueOnce({
        items: [item("a", { payment: { kind: "razorpay", status: "paid", amount: 50000, currency: "INR" } }), item("b", { form: { slug: "x", title: "Old event", workspaceName: "Club", logoUrl: null, status: "closed" } })],
        nextCursor: "cursor-1",
      })
      .mockResolvedValueOnce({ items: [item("c")], nextCursor: null });
    render(
      <MemoryRouter>
        <MyRegistrationsPage />
      </MemoryRouter>,
    );
    const first = (await screen.findByText("Event a")).closest("a")!;
    expect(first.getAttribute("href")).toBe("/me/registrations/a");
    expect(within(first).getByText(/Paid/)).toBeTruthy();
    expect(screen.getByText("Closed")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("Event c");
    expect(apiMock.get).toHaveBeenLastCalledWith("/api/me/registrations?cursor=cursor-1");
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("shows an error with a retry", async () => {
    apiMock.get.mockRejectedValueOnce(new ApiRequestError("INTERNAL_SERVER_ERROR", "Server is down."));
    apiMock.get.mockResolvedValueOnce({ items: [item("a")], nextCursor: null });
    render(
      <MemoryRouter>
        <MyRegistrationsPage />
      </MemoryRouter>,
    );
    await screen.findByText("Server is down.");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Event a");
  });

  it("the detail page shows read-only answers, an Edit button only when allowed, and a not-found state for another user's id", async () => {
    apiMock.get.mockResolvedValueOnce({
      ...item("a", { canEdit: true }),
      questions: [{ id: "q1", label: "Your name", type: "SHORT_TEXT" }],
      answers: { q1: "Asha" },
      editWindowEndsAt: null,
    });
    const view = render(
      <MemoryRouter initialEntries={["/me/registrations/a"]}>
        <Routes>
          <Route path="/me/registrations/:responseId" element={<MyRegistrationDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText("Asha");
    expect(screen.getByRole("link", { name: "Edit response" }).getAttribute("href")).toBe("/f/form-a?edit=a");
    expect(document.querySelector('[data-slot="tickets"]')).toBeTruthy();
    view.unmount();

    apiMock.get.mockRejectedValueOnce(new ApiRequestError("NOT_FOUND", "Registration not found."));
    render(
      <MemoryRouter initialEntries={["/me/registrations/zzz"]}>
        <Routes>
          <Route path="/me/registrations/:responseId" element={<MyRegistrationDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByTestId("registration-not-found");
  });

  it("is linked from the user menu", async () => {
    window.matchMedia = ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
    render(
      <MemoryRouter>
        <UserMenu name="Asha" email="a@b.co" preference="system" onPreferenceChange={() => {}} onLogout={() => {}} />
      </MemoryRouter>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Profile menu" }));
    expect(screen.getByRole("menuitem", { name: "My registrations" }).getAttribute("href")).toBe("/me/registrations");
  });
});

describe("Google callback (form-only)", () => {
  const origin = "https://qivo.test";
  const snapshot = {
    answers: { q1: "Saved answers" },
    email: "",
    history: [0],
    shuffleSeed: null,
    respondentAmount: "",
    manualPay: { utr: "", proofUrl: "" },
    resumeToken: null,
  };

  function startFlow(slug: string, answers = "Saved answers") {
    const record = createPending({
      slug,
      formId: "f1",
      schemaVersion: 1,
      snapshot: { ...snapshot, answers: { q1: answers } },
      promptOpen: true,
    });
    const urls: string[] = [];
    startGoogleRedirect({ record, clientId: "client", origin, navigate: (u) => urls.push(u) });
    const params = new URL(urls[0]!).searchParams;
    return { record, state: params.get("state")!, nonce: params.get("nonce")! };
  }

  function renderCallback(hash: string) {
    window.history.replaceState(null, "", `/auth/google/callback${hash}`);
    return render(
      <MemoryRouter initialEntries={["/auth/google/callback"]}>
        <Routes>
          <Route path="/auth/google/callback" element={<GoogleCallbackPage />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("signs in with the nonce, marks the record authed for that account, and returns to the same form", async () => {
    const { record, state, nonce } = startFlow("demo-form");
    apiMock.authFormPost.mockResolvedValue({ token: "tok", user: { id: "u9", name: "Asha", email: "a@b.co" } });
    renderCallback(`#id_token=google-id-token&state=${state}`);
    await waitFor(() => expect(screen.getByTestId("location").textContent).toBe(`/f/demo-form?attempt=${record.attemptId}`));
    expect(apiMock.authFormPost).toHaveBeenCalledWith("/api/auth/google", {
      idToken: "google-id-token",
      nonce,
      flow: "redirect",
      source: "form",
      consent: { accepted: true, version: CONSENT_VERSION },
      formSlug: "demo-form",
      attemptId: record.attemptId,
    });
    expect(getToken()).toBe("tok");
    const stored = readPending(pendingKey("demo-form", record.attemptId));
    expect(stored).toMatchObject({ state: "authed", userId: "u9", promptOpen: false, answers: { q1: "Saved answers" } });
    // The token is removed from the URL and the history.
    expect(window.location.hash).toBe("");
    // The single-use oauth record is gone.
    expect(localStorage.getItem(oauthKey(state))).toBeNull();
  });

  it("H1: two tabs each end up on their own form and attempt, with their own answers", async () => {
    const a = startFlow("form-a", "A's answers");
    const b = startFlow("form-b", "B's answers");
    apiMock.authFormPost.mockResolvedValue({ token: "tok", user: { id: "u9", name: "Asha", email: "a@b.co" } });

    renderCallback(`#id_token=t&state=${b.state}`);
    await waitFor(() => expect(screen.getByTestId("location").textContent).toBe(`/f/form-b?attempt=${b.record.attemptId}`));
    cleanup();
    renderCallback(`#id_token=t&state=${a.state}`);
    await waitFor(() => expect(screen.getByTestId("location").textContent).toBe(`/f/form-a?attempt=${a.record.attemptId}`));

    const calls = apiMock.authFormPost.mock.calls.map((c) => c[1] as { attemptId: string; formSlug: string; nonce: string });
    expect(calls[0]).toMatchObject({ attemptId: b.record.attemptId, formSlug: "form-b", nonce: b.nonce });
    expect(calls[1]).toMatchObject({ attemptId: a.record.attemptId, formSlug: "form-a", nonce: a.nonce });
    expect(readPending(pendingKey("form-a", a.record.attemptId))?.answers).toEqual({ q1: "A's answers" });
    expect(readPending(pendingKey("form-b", b.record.attemptId))?.answers).toEqual({ q1: "B's answers" });
  });

  it("aborts without calling the auth API when another tab replaced the pending record (different submissionKey)", async () => {
    const { record, state } = startFlow("demo-form");
    writePending({ ...record, submissionKey: "other-tab-key", answers: { q1: "Other tab" } });
    renderCallback(`#id_token=t&state=${state}`);
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(`/f/demo-form?attempt=${record.attemptId}&signin=failed`),
    );
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
    expect(getToken()).toBeNull();
  });

  it("aborts when the pending record belongs to a different form id", async () => {
    const { record, state } = startFlow("demo-form");
    writePending({ ...record, formId: "f2" });
    renderCallback(`#id_token=t&state=${state}`);
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(`/f/demo-form?attempt=${record.attemptId}&signin=failed`),
    );
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
  });

  it("aborts WITHOUT calling the auth API when the state is unknown, and goes home", async () => {
    startFlow("demo-form");
    renderCallback(`#id_token=t&state=${"f".repeat(32)}`);
    await waitFor(() => expect(screen.getByTestId("location").textContent).toBe("/"));
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
    expect(getToken()).toBeNull();
  });

  it("aborts without calling the auth API when the pending record is gone, and returns to the form to start again", async () => {
    const { record, state } = startFlow("demo-form");
    localStorage.removeItem(pendingKey("demo-form", record.attemptId));
    renderCallback(`#id_token=t&state=${state}`);
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(`/f/demo-form?attempt=${record.attemptId}&signin=failed`),
    );
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
  });

  it("a cancelled Google sign-in returns to the form with the answers intact", async () => {
    const { record, state } = startFlow("demo-form");
    renderCallback(`#error=access_denied&state=${state}`);
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(`/f/demo-form?attempt=${record.attemptId}&signin=failed`),
    );
    expect(apiMock.authFormPost).not.toHaveBeenCalled();
    expect(readPending(pendingKey("demo-form", record.attemptId))?.answers).toEqual({ q1: "Saved answers" });
  });

  it("a rejected token returns to the form with ?signin=failed", async () => {
    const { record, state } = startFlow("demo-form");
    apiMock.authFormPost.mockRejectedValue(new ApiRequestError("INVALID_CREDENTIALS", "no"));
    renderCallback(`#id_token=t&state=${state}`);
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(`/f/demo-form?attempt=${record.attemptId}&signin=failed`),
    );
    expect(getToken()).toBeNull();
  });
});

describe("workspaces helper", () => {
  it("creates the personal workspace once when a respondent has none, then refetches", async () => {
    apiMock.get.mockResolvedValueOnce({ workspaces: [] }).mockResolvedValueOnce({ workspaces: [{ id: "w1" }] });
    apiMock.post.mockResolvedValue({ created: true });
    expect(await listWorkspaces()).toEqual({ workspaces: [{ id: "w1" }] });
    expect(apiMock.post).toHaveBeenCalledWith("/api/workspaces/ensure-personal");
  });
  it("does not call ensure-personal when a workspace exists", async () => {
    apiMock.get.mockResolvedValue({ workspaces: [{ id: "w1" }] });
    await listWorkspaces();
    expect(apiMock.post).not.toHaveBeenCalled();
  });
});

describe("legal pages", () => {
  it("the Privacy page carries the consent sentence unchanged and names every storage key", () => {
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>,
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain(CONSENT_SENTENCE);
    for (const key of [
      "qivo_token",
      "qivo-color-scheme",
      "qivo_pending_submit_v1",
      "qivo_oauth_v1",
      "qivo_consent_v1",
      "qivo_storage_notice_v1",
      "qivo:shuffle-seed:",
      "qivo:editor-draft:v1",
      "qivo_consent_reload_v1",
      "qivo-shell-v1",
    ]) {
      expect(text, key).toContain(key);
    }
    expect(text).toMatch(/organiser of a form with sign-in|When a form asks respondents to sign in, the organiser sees your name and your email/);
    expect(text).toMatch(/Unverified/);
  });
  it("the Terms page describes accounts created from forms", () => {
    render(
      <MemoryRouter>
        <TermsPage />
      </MemoryRouter>,
    );
    expect(document.body.textContent).toMatch(/account you create while submitting a form is an ordinary/);
  });
});

describe("organiser views", () => {
  const base: ResponseRecord = { id: "r", formId: "f", answers: {}, submittedAt: "2026-12-10T10:00:00Z" } as ResponseRecord;
  const signed = (name: string, verified: boolean): ResponseRecord => ({
    ...base,
    respondent: { name, email: `${name.toLowerCase().replace(/\W/g, "")}@example.com`, emailVerified: verified },
  });

  it("adds identity columns to both exporters only when someone is signed in", () => {
    expect(identityColumns([base]).headers).toEqual([]);
    const cols = identityColumns([base, signed("Asha", true), signed("Ravi", false)]);
    expect(cols.headers).toEqual(["Respondent name", "Respondent email", "Respondent email verified"]);
    expect(cols.cells(signed("Asha", true))).toEqual(["Asha", "asha@example.com", "yes"]);
    expect(cols.cells(signed("Ravi", false))[2]).toBe("no");
    expect(cols.cells(base)).toEqual(["", "", ""]);
  });

  it("neutralises spreadsheet formulas in a respondent-typed name", () => {
    const evil = { ...base, respondent: { name: '=HYPERLINK("http://evil","x")', email: "+cmd@example.com", emailVerified: false } };
    const cells = identityColumns([evil]).cells(evil);
    expect(cells[0]!.startsWith("'=")).toBe(true);
    expect(cells[1]!.startsWith("'+")).toBe(true);
  });

  it("the funnel shows the sign-in steps only when a prompt was shown", () => {
    const data = { views: 10, starts: 6, completions: 4, viewToStart: 60, startToCompletion: 67, viewToCompletion: 40, filterAffectsCompletionsOnly: false };
    const { rerender } = render(<FunnelChart data={data} signin={{ prompted: 0, dismissed: 0, completed: 0, abandoned: 0, inProgress: 0 }} />);
    expect(screen.queryByLabelText("Respondent sign-in prompt")).toBeNull();
    rerender(<FunnelChart data={data} signin={{ prompted: 5, dismissed: 1, completed: 3, abandoned: 1, inProgress: 0 }} />);
    const list = screen.getByLabelText("Respondent sign-in prompt");
    expect(within(list).getByText("Prompt shown").nextSibling?.textContent).toBe("5");
    expect(within(list).getByText("Abandoned").nextSibling?.textContent).toBe("1");
  });
});
