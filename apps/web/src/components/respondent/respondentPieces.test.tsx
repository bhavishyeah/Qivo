// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import StorageNotice from "./StorageNotice";
import AlreadyRespondedCard from "./AlreadyRespondedCard";
import { STORAGE_NOTICE_COPY } from "../../lib/consentCopy";
import { __resetMemoryStorage } from "../../lib/safeStorage";

const apiMock = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return { ...actual, api: { ...actual.api, ...apiMock } };
});
import AdminRespondentSignin from "../AdminRespondentSignin";

beforeEach(() => {
  localStorage.clear();
  __resetMemoryStorage();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("StorageNotice", () => {
  it("shows the exact copy once, and the notice is gone after Got it", async () => {
    const u = userEvent.setup();
    const { unmount } = render(<StorageNotice />);
    expect(screen.getByTestId("storage-notice-copy").textContent).toBe(STORAGE_NOTICE_COPY);
    expect(screen.getByRole("region", { name: "Storage notice" })).toBeTruthy();
    // One button: it informs, it does not ask for consent.
    expect(screen.getAllByRole("button")).toHaveLength(1);
    await u.click(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("region", { name: "Storage notice" })).toBeNull();
    unmount();
    render(<StorageNotice />);
    expect(screen.queryByRole("region", { name: "Storage notice" })).toBeNull();
  });

  it("is hidden while the prompt is open and its link opens in a new tab", () => {
    const { rerender } = render(<StorageNotice hidden />);
    expect(screen.queryByRole("region", { name: "Storage notice" })).toBeNull();
    rerender(<StorageNotice />);
    const link = screen.getByRole("link", { name: /privacy policy/i });
    expect(link.getAttribute("target")).toBe("_blank");
  });
});

describe("AlreadyRespondedCard", () => {
  it("links to the stored response and offers editing only when allowed", async () => {
    const onEdit = vi.fn();
    const { rerender } = render(
      <MemoryRouter>
        <AlreadyRespondedCard title="Hackathon" submittedAt="2026-12-10T10:00:00Z" responseId="resp_1" canEdit={false} onEdit={onEdit} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("status").textContent).toMatch(/You already responded to this form/);
    expect(screen.getByRole("link", { name: "View my response" }).getAttribute("href")).toBe("/me/registrations/resp_1");
    expect(screen.queryByRole("button", { name: "Edit my response" })).toBeNull();
    rerender(
      <MemoryRouter>
        <AlreadyRespondedCard title="Hackathon" responseId="resp_1" canEdit onEdit={onEdit} />
      </MemoryRouter>,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Edit my response" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});

describe("AdminRespondentSignin (platform switch)", () => {
  const state = {
    enabled: true,
    requireVerifiedEmail: false,
    updatedAt: "2026-12-10T10:00:00Z",
    updatedBy: { email: "boss@example.com" },
    funnel30d: { prompted: 10, dismissed: 2, completed: 6, abandoned: 2, inProgress: 0 },
    respondentAccounts: 40,
    respondentAccounts30d: 12,
  };

  it("shows the state and the funnel counts, last changed by and when", async () => {
    apiMock.get.mockResolvedValue(state);
    render(<AdminRespondentSignin />);
    const sw = await screen.findByRole("switch", { name: /ask respondents to sign in/i });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(/boss@example.com/)).toBeTruthy();
    expect(screen.getByText("Prompt shown").nextSibling?.textContent).toBe("10");
  });

  it("asks for confirmation before turning it off, then patches and audits via the API", async () => {
    apiMock.get.mockResolvedValue(state);
    apiMock.patch.mockResolvedValue({ ...state, enabled: false });
    const u = userEvent.setup();
    render(<AdminRespondentSignin />);
    await u.click(await screen.findByRole("switch"));
    expect(apiMock.patch).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(apiMock.patch).toHaveBeenCalledWith("/api/admin/settings/respondent-signin", { enabled: false }));
    await waitFor(() => expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("false"));
  });

  it("turning it on needs no confirmation", async () => {
    apiMock.get.mockResolvedValue({ ...state, enabled: false });
    apiMock.patch.mockResolvedValue(state);
    render(<AdminRespondentSignin />);
    await userEvent.setup().click(await screen.findByRole("switch"));
    await waitFor(() => expect(apiMock.patch).toHaveBeenCalledWith("/api/admin/settings/respondent-signin", { enabled: true }));
  });

  it("reverts and says the setting was not changed when the PATCH fails", async () => {
    apiMock.get.mockResolvedValue(state);
    const { ApiRequestError } = await import("../../lib/api");
    apiMock.patch.mockRejectedValue(new ApiRequestError("RATE_LIMITED", "Slow down."));
    const u = userEvent.setup();
    render(<AdminRespondentSignin />);
    await u.click(await screen.findByRole("switch"));
    await u.click(screen.getByRole("button", { name: "Turn off" }));
    await screen.findByText("Slow down.");
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  });
});
