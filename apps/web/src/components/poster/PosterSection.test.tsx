// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }));
vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return { ...actual, api };
});

import { PosterSection } from "./PosterSection";
import type { FormRecord } from "../../types";

function makeForm(over: Partial<FormRecord> = {}, settings: Record<string, unknown> = {}): FormRecord {
  return {
    id: "form_1",
    workspaceId: "ws_1",
    title: "Spring Fest",
    slug: "spring-fest",
    status: "PUBLISHED",
    createdAt: "",
    updatedAt: "",
    schema: { version: 1, sections: [], settings: { collectEmail: false, allowMultipleResponses: true, ...settings } },
    ...over,
  } as FormRecord;
}

function stubCanvas() {
  const ctx = new Proxy(
    {},
    {
      get: (_t, prop) => (prop === "measureText" ? (s: string) => ({ width: s.length * 10 }) : () => undefined),
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => cb(new Blob(["x"], { type: "image/png" })));
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
}

function renderSection(form: FormRecord) {
  return render(
    <MemoryRouter>
      <PosterSection form={form} publicUrl="https://qivo.test/f/spring-fest" />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  api.get.mockReset();
  api.patch.mockReset();
  api.get.mockRejectedValue(new Error("no event"));
  api.patch.mockResolvedValue({});
  stubCanvas();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.assign(navigator, { share: undefined, canShare: undefined });
});

describe("PosterSection", () => {
  it("renders the preview, size and layout radios and the details form", async () => {
    renderSection(makeForm());
    expect(screen.getByRole("img", { name: /poster preview/i })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(9);
    expect(screen.getByLabelText("Venue")).toBeTruthy();
    expect(screen.getByLabelText("Tagline")).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: "Download PNG" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("autosaves a typed venue once, with the whole poster object", async () => {
    renderSection(makeForm());
    fireEvent.change(screen.getByLabelText("Venue"), { target: { value: "Main Hall" } });
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(api.patch).toHaveBeenCalledWith("/api/forms/form_1/poster", { venue: "Main Hall", layout: "plum", size: "story" });
  });

  it("saves a layout change and sends no blank fields", async () => {
    renderSection(makeForm());
    fireEvent.click(screen.getByRole("radio", { name: /Forest/ }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(api.patch.mock.calls[0]![1]).toEqual({ layout: "forest", size: "story" });
  });

  it("drops corrupt stored values and sends nothing on mount", async () => {
    renderSection(makeForm({}, { poster: { venue: "v".repeat(200), layout: "neon" } }));
    expect((screen.getByLabelText("Venue") as HTMLInputElement).value).toBe("");
    await new Promise((r) => setTimeout(r, 1000));
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("shows a Retry button when saving fails", async () => {
    api.patch.mockRejectedValue(new Error("Server down"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    renderSection(makeForm());
    fireEvent.change(screen.getByLabelText("Tagline"), { target: { value: "Join us" } });
    expect(await screen.findByRole("button", { name: "Retry" }, { timeout: 3000 })).toBeTruthy();
  });

  it("makes Share primary only when file sharing is supported", async () => {
    renderSection(makeForm());
    expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    cleanup();
    Object.assign(navigator, { share: vi.fn(), canShare: () => true });
    renderSection(makeForm());
    expect(screen.getByRole("button", { name: "Share" })).toBeTruthy();
  });

  it("warns when the form is not published", () => {
    renderSection(makeForm({ status: "DRAFT" }));
    expect(screen.getByText(/not published/i)).toBeTruthy();
  });

  it("uses the linked event name", async () => {
    api.get.mockResolvedValue({ event: { name: "Grand Gala", startDate: null } });
    renderSection(makeForm({ eventId: "ev_1" }));
    expect(await screen.findByText("Grand Gala")).toBeTruthy();
  });
});
