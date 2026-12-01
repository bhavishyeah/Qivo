// @vitest-environment jsdom
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import UserMenu from "./UserMenu";
import { COLOR_SCHEME_KEY, applyScheme, resolvePreference, setThemePreference, type ThemePreference } from "../lib/colorScheme";

function Harness({ onLogout }: { onLogout: () => void }) {
  const [pref, setPref] = useState<ThemePreference>("system");
  return (
    <MemoryRouter>
      <UserMenu
        name="Asha Rao"
        email="asha@example.com"
        preference={pref}
        onPreferenceChange={(next) => {
          setPref(next);
          setThemePreference(next);
          applyScheme(resolvePreference(next));
        }}
        onLogout={onLogout}
      />
    </MemoryRouter>
  );
}

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe("UserMenu (profile menu)", () => {
  it("opens with header, appearance control, links and log out", async () => {
    const user = userEvent.setup();
    render(<Harness onLogout={() => {}} />);
    const trigger = screen.getByRole("button", { name: "Profile menu" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    await user.click(trigger);
    expect(screen.getByRole("menu", { name: "Profile menu" })).toBeTruthy();
    expect(screen.getByText("asha@example.com")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Appearance" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Account settings" }).getAttribute("href")).toBe("/settings");
    expect(screen.getByRole("menuitem", { name: "Change password" }).getAttribute("href")).toBe("/settings#password");
    expect(screen.getByRole("menuitem", { name: "Log out" })).toBeTruthy();
  });

  it("persists and applies the chosen theme, and system clears the key", async () => {
    const user = userEvent.setup();
    render(<Harness onLogout={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Profile menu" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Dark" }));
    expect(localStorage.getItem(COLOR_SCHEME_KEY)).toBe("dark");
    expect(document.documentElement.dataset.colorScheme).toBe("dark");
    expect(screen.getByRole("menuitemradio", { name: "Dark" }).getAttribute("aria-checked")).toBe("true");
    // menu stays open after choosing
    expect(screen.getByRole("menu")).toBeTruthy();
    await user.click(screen.getByRole("menuitemradio", { name: "System" }));
    expect(localStorage.getItem(COLOR_SCHEME_KEY)).toBeNull();
    expect(document.documentElement.dataset.colorScheme).toBe("light");
  });

  it("calls the logout handler", async () => {
    const user = userEvent.setup();
    const onLogout = vi.fn();
    render(<Harness onLogout={onLogout} />);
    await user.click(screen.getByRole("button", { name: "Profile menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<Harness onLogout={() => {}} />);
    const trigger = screen.getByRole("button", { name: "Profile menu" });
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("shows the 'More links' group above the divider before log out", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <UserMenu
          name="Asha Rao"
          email="asha@example.com"
          preference="system"
          onPreferenceChange={() => {}}
          onLogout={() => {}}
          moreLinks={[
            { id: "more-shared", label: "Shared with me", href: "/shared" },
            { id: "more-team", label: "Team", href: "/team" },
            { id: "more-admin", label: "Admin", href: "/admin" },
          ]}
        />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: "Profile menu" }));
    // Each more link is a menuitem linking to its route.
    expect(screen.getByRole("menuitem", { name: "Shared with me" }).getAttribute("href")).toBe("/shared");
    expect(screen.getByRole("menuitem", { name: "Team" }).getAttribute("href")).toBe("/team");
    expect(screen.getByRole("menuitem", { name: "Admin" }).getAttribute("href")).toBe("/admin");
    // Account settings and log out are still present.
    expect(screen.getByRole("menuitem", { name: "Account settings" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Log out" })).toBeTruthy();
    // The more-links group sits above the log-out divider: Shared with me comes
    // before Log out in DOM order.
    const items = Array.from(document.querySelectorAll('[role="menuitem"], [role="menuitemradio"]'));
    const sharedIdx = items.findIndex((el) => el.textContent === "Shared with me");
    const logoutIdx = items.findIndex((el) => el.textContent === "Log out");
    expect(sharedIdx).toBeGreaterThanOrEqual(0);
    expect(logoutIdx).toBeGreaterThan(sharedIdx);
  });
});