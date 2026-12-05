// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}));
const setToken = vi.hoisted(() => vi.fn());

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: apiMock, setToken };
});

import SettingsPage from "./SettingsPage";

const user = { id: "u1", name: "Asha", email: "asha@example.com" };
const assign = vi.fn();

beforeEach(() => {
  apiMock.get.mockReset();
  apiMock.delete.mockReset();
  setToken.mockReset();
  assign.mockReset();
  apiMock.get.mockImplementation(async (path: string) => {
    if (path === "/api/auth/me") return { user: { ...user, hasPassword: true } };
    if (path === "/api/me/entitlements") {
      return {
        plan: "FREE",
        planName: "Qivo Free",
        accountPlan: "FREE",
        isPlatformAdmin: false,
        bypass: false,
        workspace: { id: "ws1", name: "Personal", kind: "PERSONAL" },
        organisation: null,
        billing: null,
        limits: { ownedWorkspaces: 1, activeForms: 4 },
        usage: { ownedWorkspaces: 1, activeForms: 2 },
        features: {},
      };
    }
    return { schemaVersion: 1 };
  });
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, assign },
  });
});
afterEach(cleanup);

function renderPage() {
  render(
    <MemoryRouter>
      <SettingsPage user={user} />
    </MemoryRouter>,
  );
}

describe("SettingsPage delete account", () => {
  it("keeps Delete disabled until the email matches and a password is entered", async () => {
    const u = userEvent.setup();
    renderPage();
    await u.click(screen.getByRole("button", { name: "Delete my account" }));

    const dialog = await screen.findByRole("alertdialog");
    const submit = screen.getByRole("button", { name: "Delete account" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);

    await u.type(screen.getByLabelText("Your email"), "ASHA@example.com");
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await u.type(await screen.findByLabelText("Password"), "secret-pass");
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    expect(dialog).toBeTruthy();
  });

  it("deletes the account, clears the token and redirects", async () => {
    apiMock.delete.mockResolvedValue({ message: "ok" });
    const u = userEvent.setup();
    renderPage();
    await u.click(screen.getByRole("button", { name: "Delete my account" }));
    await u.type(await screen.findByLabelText("Your email"), "asha@example.com");
    await u.type(await screen.findByLabelText("Password"), "secret-pass");
    await u.click(screen.getByRole("button", { name: "Delete account" }));

    await waitFor(() =>
      expect(apiMock.delete).toHaveBeenCalledWith("/api/auth/me", {
        email: "asha@example.com",
        password: "secret-pass",
      }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(setToken).toHaveBeenCalledWith(null);
  });

  it("requests the data export from the download button", async () => {
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const u = userEvent.setup();
    renderPage();
    await u.click(screen.getByRole("button", { name: "Download my data first" }));
    await waitFor(() => expect(apiMock.get).toHaveBeenCalledWith("/api/auth/me/export"));
  });
});
