import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FULLY_BOOKED_TEXT,
  LIMITED_SEATS_TEXT,
  createSeatsReader,
  exportFailureNote,
  previewFailureNote,
  resolveSeatsText,
} from "./posterSeats";

describe("resolveSeatsText", () => {
  const base = { capacityEnabled: true, limit: 120, seatsLeft: 42 } as const;
  it("shows nothing without a seat limit, whatever the label", () => {
    for (const label of ["limited", "left", "total", "hide"] as const) {
      expect(resolveSeatsText({ ...base, label, capacityEnabled: false })).toBeUndefined();
    }
  });
  it("covers the four labels", () => {
    expect(resolveSeatsText({ ...base, label: "limited" })).toBe(LIMITED_SEATS_TEXT);
    expect(resolveSeatsText({ ...base, label: "left" })).toBe("Seats left: 42");
    expect(resolveSeatsText({ ...base, label: "total" })).toBe("Total seats: 120");
    expect(resolveSeatsText({ ...base, label: "hide" })).toBeUndefined();
  });
  it("says Fully booked at zero and falls back to Limited seats without a number", () => {
    expect(resolveSeatsText({ ...base, label: "left", seatsLeft: 0 })).toBe(FULLY_BOOKED_TEXT);
    expect(resolveSeatsText({ ...base, label: "left", seatsLeft: null })).toBe(LIMITED_SEATS_TEXT);
    expect(resolveSeatsText({ ...base, label: "total", limit: undefined })).toBe(LIMITED_SEATS_TEXT);
  });
});

describe("notes", () => {
  it("name the number that is used", () => {
    expect(previewFailureNote(null)).toContain("Limited seats");
    expect(previewFailureNote(9)).toContain("(9)");
    expect(exportFailureNote(null)).toContain("Limited seats");
    expect(exportFailureNote(9)).toContain("last number read (9)");
  });
});

describe("createSeatsReader", () => {
  afterEach(() => vi.useRealTimers());

  it("caches for 10 seconds and bypasses the cache when fresh", async () => {
    let t = 0;
    const fetchLeft = vi.fn().mockResolvedValueOnce(7).mockResolvedValueOnce(5).mockResolvedValue(3);
    const reader = createSeatsReader(fetchLeft, { now: () => t });
    expect(await reader.read(false)).toEqual({ ok: true, value: 7 });
    t = 9_000;
    expect(await reader.read(false)).toEqual({ ok: true, value: 7 });
    expect(fetchLeft).toHaveBeenCalledTimes(1);
    expect(await reader.read(true)).toEqual({ ok: true, value: 5 });
    t = 30_000;
    expect(await reader.read(false)).toEqual({ ok: true, value: 3 });
    expect(reader.last()).toBe(3);
  });

  it("reports a failure without throwing and keeps the last number", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchLeft = vi.fn().mockResolvedValueOnce(11).mockRejectedValueOnce(new Error("404"));
    const reader = createSeatsReader(fetchLeft);
    await reader.read(true);
    expect(await reader.read(true)).toEqual({ ok: false });
    expect(reader.last()).toBe(11);
    expect(console.warn).toHaveBeenCalled();
  });

  it("times out after 3 seconds even if the request ignores the abort signal", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const reader = createSeatsReader(() => new Promise<number>(() => undefined));
    const pending = reader.read(true);
    await vi.advanceTimersByTimeAsync(3_001);
    expect(await pending).toEqual({ ok: false });
  });

  it("rejects a response without a number", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const reader = createSeatsReader(() => Promise.resolve(Number.NaN));
    expect(await reader.read(true)).toEqual({ ok: false });
    expect(reader.last()).toBeNull();
  });
});
