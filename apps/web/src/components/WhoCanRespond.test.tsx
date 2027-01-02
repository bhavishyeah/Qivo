// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const apiMock = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: { ...actual.api, ...apiMock } };
});

import WhoCanRespond from "./WhoCanRespond";
import { ApiRequestError } from "../lib/api";
import { STRENGTH_LINES, type AccessConfig } from "../lib/formAccess";

function config(overrides: Partial<AccessConfig> = {}): AccessConfig {
  return {
    mode: "anyone",
    domains: [],
    codeSet: false,
    entries: { email: 0, roll: 0 },
    responded: { email: 0, roll: 0 },
    limits: { entriesMax: 5000, domainsMax: 20 },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.get.mockResolvedValue(config());
});
afterEach(() => cleanup());

async function mountLoaded(onModeChange = vi.fn()) {
  render(<WhoCanRespond formId="f1" onModeChange={onModeChange} />);
  await screen.findByTestId("who-can-respond");
  return onModeChange;
}

describe("WhoCanRespond", () => {
  it("shows the exact strength line for every mode", async () => {
    const user = userEvent.setup();
    await mountLoaded();
    const strength = () => screen.getByTestId("access-strength").textContent;
    expect(strength()).toBe(STRENGTH_LINES.anyone);
    expect(STRENGTH_LINES.anyone).toBe("Anyone with the link can respond.");
    await user.click(screen.getByRole("radio", { name: /Email domain/ }));
    expect(strength()).toBe(
      "Strong: only people signed in with Google on a listed domain can respond (password accounts are not accepted yet).",
    );
    await user.click(screen.getByRole("radio", { name: /Approved list/ }));
    expect(strength()).toBe("Strong: only the listed people, signed in with Google, and one response each.");
    await user.click(screen.getByRole("radio", { name: /Roll numbers/ }));
    expect(strength()).toBe(
      "Medium: stops outsiders and repeat responses, but a determined student can still use someone else's number.",
    );
    await user.click(screen.getByRole("radio", { name: /Access code/ }));
    expect(strength()).toBe("Medium: stops outsiders and repeat responses, but a forwarded code works for anyone.");
  });

  it("saves an email domain list", async () => {
    const user = userEvent.setup();
    const onModeChange = await mountLoaded();
    apiMock.put.mockResolvedValueOnce(config({ mode: "domain", domains: ["college.edu.in"] }));
    await user.click(screen.getByRole("radio", { name: /Email domain/ }));
    await user.type(screen.getByLabelText("Allowed email domains"), "@College.edu.in{Enter}");
    expect(screen.getByText("@college.edu.in")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save who can respond" }));
    await waitFor(() =>
      expect(apiMock.put).toHaveBeenCalledWith("/api/forms/f1/access", { mode: "domain", domains: ["college.edu.in"] }),
    );
    await waitFor(() => expect(onModeChange).toHaveBeenLastCalledWith("domain"));
  });

  it("rejects a bad domain without calling the server", async () => {
    const user = userEvent.setup();
    await mountLoaded();
    await user.click(screen.getByRole("radio", { name: /Email domain/ }));
    await user.type(screen.getByLabelText("Allowed email domains"), "not a domain{Enter}");
    expect(screen.getByRole("alert").textContent).toMatch(/domain like/);
    await user.click(screen.getByRole("button", { name: "Save who can respond" }));
    expect(apiMock.put).not.toHaveBeenCalled();
  });

  it("uploads a pasted roll list first, then sets the mode, and shows the counts", async () => {
    const user = userEvent.setup();
    await mountLoaded();
    apiMock.put
      .mockResolvedValueOnce({ total: 2, duplicates: 1, invalidCount: 0, invalid: [] })
      .mockResolvedValueOnce(config({ mode: "roll_list", entries: { email: 0, roll: 2 } }));
    await user.click(screen.getByRole("radio", { name: /Approved list/ }));
    await user.click(screen.getByRole("radio", { name: /Roll numbers/ }));
    await user.type(screen.getByLabelText(/Add the list/), "21CS1{Enter}21CS2{Enter}21CS1");
    expect(screen.getByText("3 entries ready")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save who can respond" }));
    await waitFor(() => expect(apiMock.put).toHaveBeenCalledTimes(2));
    expect(apiMock.put.mock.calls[0]).toEqual([
      "/api/forms/f1/access/entries",
      { kind: "roll", entries: ["21CS1", "21CS2", "21CS1"] },
    ]);
    expect(apiMock.put.mock.calls[1]).toEqual(["/api/forms/f1/access", { mode: "roll_list" }]);
    expect((await screen.findByRole("status")).textContent).toContain("2 roll numbers on the list, 1 duplicate skipped.");
    expect(screen.getByTestId("list-count").textContent).toContain("2 roll numbers saved");
  });

  it("refuses more than 5000 entries before calling the server", async () => {
    const user = userEvent.setup();
    await mountLoaded();
    await user.click(screen.getByRole("radio", { name: /Approved list/ }));
    const big = Array.from({ length: 5001 }, (_, i) => `R${i}`).join("\n");
    const area = screen.getByLabelText(/Add the list/) as HTMLTextAreaElement;
    await user.click(area);
    await user.paste(big);
    await user.click(screen.getByRole("button", { name: "Save who can respond" }));
    expect(screen.getByRole("alert").textContent).toContain("up to 5000");
    expect(apiMock.put).not.toHaveBeenCalled();
  });

  it("reads a CSV file into the paste box", async () => {
    const user = userEvent.setup();
    await mountLoaded();
    await user.click(screen.getByRole("radio", { name: /Approved list/ }));
    const file = new File(["name,Email\nAsha,asha@x.com\nRavi,ravi@x.com\n"], "people.csv", { type: "text/csv" });
    await user.upload(screen.getByLabelText("Upload a CSV file"), file);
    await waitFor(() => expect(screen.getByText("Read 2 entries from people.csv.")).toBeTruthy());
    expect((screen.getByLabelText(/Add the list/) as HTMLTextAreaElement).value).toBe("asha@x.com\nravi@x.com");
  });

  it("shows 'Code is set' with Change and Generate new, and sends a new code only when changed", async () => {
    const user = userEvent.setup();
    apiMock.get.mockResolvedValue(config({ mode: "code", codeSet: true }));
    await mountLoaded();
    expect(screen.getByTestId("code-set")).toBeTruthy();
    expect(screen.queryByLabelText(/Access code \(/)).toBeNull();
    apiMock.put.mockResolvedValue(config({ mode: "code", codeSet: true }));
    await user.click(screen.getByRole("button", { name: "Save who can respond" }));
    await waitFor(() => expect(apiMock.put).toHaveBeenCalledWith("/api/forms/f1/access", { mode: "code" }));
    await user.click(screen.getByRole("button", { name: "Generate new" }));
    const input = screen.getByLabelText(/Access code \(/) as HTMLInputElement;
    expect(input.value).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    await user.click(screen.getByRole("button", { name: "Save who can respond" }));
    await waitFor(() => expect(apiMock.put).toHaveBeenLastCalledWith("/api/forms/f1/access", { mode: "code", code: input.value }));
  });

  it("shows attendance for a saved roll list", async () => {
    const user = userEvent.setup();
    apiMock.get.mockImplementation(async (path: string) => {
      if (path.endsWith("/attendance")) return { total: 3, responded: 1, notResponded: [{ label: "21CS2" }, { label: "21CS3" }] };
      return config({ mode: "roll_list", entries: { email: 0, roll: 3 }, responded: { email: 0, roll: 1 } });
    });
    await mountLoaded();
    await user.click(screen.getByRole("button", { name: "Show" }));
    const box = await screen.findByTestId("attendance");
    expect(box.textContent).toContain("1 of 3 responded.");
    expect(box.textContent).toContain("21CS2");
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
  });

  it("shows the server message when saving fails", async () => {
    const user = userEvent.setup();
    await mountLoaded();
    apiMock.put.mockRejectedValueOnce(new ApiRequestError("ACCESS_LIST_EMPTY", "Add people to the list first."));
    await user.click(screen.getByRole("radio", { name: /Approved list/ }));
    await user.click(screen.getByRole("button", { name: "Save who can respond" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Add people to the list first.");
  });
});
