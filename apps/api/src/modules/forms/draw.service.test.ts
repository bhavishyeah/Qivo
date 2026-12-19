import { describe, expect, it } from "vitest";
import {
  assertDrawAllowed,
  createDrawSchema,
  drawCapabilities,
  drawModeOf,
  drawSettingsSchema,
  drawFiltersQuerySchema,
  pickRandom,
  MAX_DRAW_WINNERS,
} from "./draw.service.js";

/** Deterministic RNG (mulberry32) for repeatable distribution checks. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return (max: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(r * max);
  };
}

describe("pickRandom (partial Fisher-Yates)", () => {
  it("returns distinct items from the pool, in draw order, without touching the input", () => {
    const items = Array.from({ length: 50 }, (_, i) => `r${i}`);
    const copy = items.slice();
    const picked = pickRandom(items, 6, seeded(1));
    expect(picked).toHaveLength(6);
    expect(new Set(picked).size).toBe(6);
    for (const p of picked) expect(items).toContain(p);
    expect(items).toEqual(copy);
  });

  it("is uniform: every item wins about equally often (seeded)", () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    const wins = new Array(10).fill(0);
    const rng = seeded(42);
    const rounds = 20_000;
    for (let i = 0; i < rounds; i++) for (const w of pickRandom(items, 3, rng)) wins[w]++;
    const expected = (rounds * 3) / 10;
    for (const w of wins) expect(Math.abs(w - expected) / expected).toBeLessThan(0.05);
  });

  it("first pick position is uniform too (no order bias)", () => {
    const counts = new Array(5).fill(0);
    const rng = seeded(7);
    for (let i = 0; i < 10_000; i++) counts[pickRandom([0, 1, 2, 3, 4], 2, rng)[0]!]++;
    for (const c of counts) expect(Math.abs(c - 2000) / 2000).toBeLessThan(0.06);
  });

  it("uses crypto by default and caps at the pool size", () => {
    expect(pickRandom(["a", "b"], 5).sort()).toEqual(["a", "b"]);
  });

  it("handles a large set quickly", () => {
    const items = Array.from({ length: 200_000 }, (_, i) => i);
    const started = Date.now();
    expect(pickRandom(items, 1000)).toHaveLength(1000);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("draw schemas", () => {
  it("winnerCount is 1..1000", () => {
    expect(createDrawSchema.safeParse({ winnerCount: 0 }).success).toBe(false);
    expect(createDrawSchema.safeParse({ winnerCount: MAX_DRAW_WINNERS + 1 }).success).toBe(false);
    expect(createDrawSchema.parse({ winnerCount: 6 }).filters).toEqual({});
    expect(createDrawSchema.safeParse({ winnerCount: 6, filters: { bogus: true } }).success).toBe(false);
  });

  it("parses query-string filters", () => {
    expect(drawFiltersQuerySchema.parse({ oneEntryPerEmail: "1", excludePreviousWinners: "false" })).toEqual({ oneEntryPerEmail: true });
  });

  it("capabilities follow the form settings", () => {
    expect(drawCapabilities({ sections: [], settings: { collectEmail: true } })).toEqual({ collectsEmail: true, collectsPayment: false });
    expect(drawCapabilities({ sections: [{ questions: [{ id: "q", type: "EMAIL" }] }], settings: { manualUpi: { enabled: true } } })).toEqual({
      collectsEmail: true,
      collectsPayment: true,
    });
  });
});

describe("per-form draw mode", () => {
  it("defaults to multiple for a missing, empty or unknown setting", () => {
    expect(drawModeOf({ settings: {} })).toBe("multiple");
    expect(drawModeOf({})).toBe("multiple");
    expect(drawModeOf(null)).toBe("multiple");
    expect(drawModeOf({ settings: { luckyDraw: { mode: "weird" } } })).toBe("multiple");
    expect(drawModeOf({ settings: { luckyDraw: { mode: "once" } } })).toBe("once");
  });
  it("validates the settings body strictly", () => {
    expect(drawSettingsSchema.safeParse({ mode: "once" }).success).toBe(true);
    expect(drawSettingsSchema.safeParse({ mode: "multiple" }).success).toBe(true);
    expect(drawSettingsSchema.safeParse({ mode: "twice" }).success).toBe(false);
    expect(drawSettingsSchema.safeParse({ mode: "once", extra: 1 }).success).toBe(false);
  });
  it("multiple mode never blocks", () => {
    expect(() => assertDrawAllowed(3, "multiple")).not.toThrow();
  });
  it("once mode rejects a second draw with a friendly 409", () => {
    expect(() => assertDrawAllowed(0, "once")).not.toThrow();
    try {
      assertDrawAllowed(1, "once");
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({ status: 409, code: "DRAW_ALREADY_DONE" });
      expect((err as Error).message).toMatch(/only one draw/i);
    }
  });
});
