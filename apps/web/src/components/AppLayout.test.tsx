// @vitest-environment jsdom
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../lib/api", () => ({ api: apiMock, setToken: vi.fn() }));

import AppLayout from "./AppLayout";
import { OAUTH_PREFIX, PENDING_PREFIX } from "../lib/pendingSubmit";

const base = { id: "u1", name: "Asha Rao", email: "asha@example.com" };

function mount(user: Parameters<typeof AppLayout>[0]["user"], path = "/dashboard") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/me/registrations" element={<AppLayout user={user}><p>my registrations page</p></AppLayout>} />
        <Route path="*" element={<AppLayout user={user}><p>organiser page</p></AppLayout>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  apiMock.get.mockResolvedValue({ count: 0 });
  apiMock.post.mockResolvedValue({});
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe("logout", () => {
  async function logout() {
    const user = userEvent.setup();
    await user.click(screen.getAllByRole("button", { name: "Profile menu" })[0]!);
    await user.click(screen.getByRole("menuitem", { name: "Log out" }));
    await screen.findByText("login page");
  }

  it("removes pending respondent answers and OAuth state, leaving other keys alone", async () => {
    localStorage.setItem(`${PENDING_PREFIX}demo-form`, "{}");
    localStorage.setItem(`${OAUTH_PREFIX}abc`, "{}");
    localStorage.setItem("qivo_theme", "dark");
    mount(base);
    await logout();
    expect(localStorage.getItem(`${PENDING_PREFIX}demo-form`)).toBeNull();
    expect(localStorage.getItem(`${OAUTH_PREFIX}abc`)).toBeNull();
    expect(localStorage.getItem("qivo_theme")).toBe("dark");
  });

  it("still clears them when the logout request fails", async () => {
    apiMock.post.mockRejectedValue(new Error("offline"));
    localStorage.setItem(`${PENDING_PREFIX}demo-form`, "{}");
    localStorage.setItem(`${OAUTH_PREFIX}abc`, "{}");
    mount(base);
    await logout();
    expect(localStorage.getItem(`${PENDING_PREFIX}demo-form`)).toBeNull();
    expect(localStorage.getItem(`${OAUTH_PREFIX}abc`)).toBeNull();
  });
});

describe("respondent-only navigation", () => {
  const respondent = { ...base, signupSource: "form", hasWorkspace: false };

  it("shows My registrations and Create your first form, and hides organiser links", async () => {
    mount(respondent, "/me/registrations");
    expect(screen.getByText("my registrations page")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "My registrations" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Create your first form" }).getAttribute("href")).toBe("/forms/new");
    for (const name of ["Forms", "Folders", "Shared with me", "Team", "Audit", "Events", "Admin", "Notifications"]) {
      expect(screen.queryByRole("link", { name })).toBeNull();
    }
  });

  it("redirects an organiser page to My registrations without rendering it", async () => {
    apiMock.get.mockResolvedValue({ user: respondent });
    mount(respondent, "/folders");
    expect(screen.queryByText("organiser page")).toBeNull();
    await waitFor(() => expect(screen.getByText("my registrations page")).toBeTruthy());
    expect(screen.queryByText("organiser page")).toBeNull();
  });

  it("keeps the full navigation for accounts that have a workspace", () => {
    mount({ ...base, signupSource: "form", hasWorkspace: true });
    expect(screen.getByText("organiser page")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Folders" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Create your first form" })).toBeNull();
  });
});
