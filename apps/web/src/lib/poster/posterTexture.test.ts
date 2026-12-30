import { describe, expect, it } from "vitest";
import {
  FIBRE_MAX_ALPHA,
  HALFTONE_STEP,
  TEXTURE_LEVELS,
  fibres,
  halftoneGrid,
  hashString,
  mulberry32,
  noiseTile,
  paintTexture,
  textureParams,
  type TextureOp,
} from "./posterTexture";

describe("seeded generators", () => {
  it("the same seed gives the same sequence and different seeds differ", () => {
    const a = mulberry32(hashString("plum:story"));
    const b = mulberry32(hashString("plum:story"));
    const c = mulberry32(hashString("wine:story"));
    const sa = [a(), a(), a()];
    expect(sa).toEqual([b(), b(), b()]);
    expect(sa).not.toEqual([c(), c(), c()]);
    for (const v of sa) expect(v >= 0 && v < 1).toBe(true);
  });
});

describe("noise tile", () => {
  it("is deterministic, differs per layout and tone, and respects the alpha cap", () => {
    const a = noiseTile("plum:story", "dark", 0);
    const b = noiseTile("plum:story", "dark", 0);
    const other = noiseTile("wine:story", "dark", 0);
    const same = (x: Uint8ClampedArray, y: Uint8ClampedArray) => x.length === y.length && x.every((v, i) => v === y[i]);
    expect(same(a.data, b.data)).toBe(true);
    expect(same(a.data, other.data)).toBe(false);
    const light = noiseTile("plum:story", "light", 0);
    expect(a.data[0]).toBe(255);
    expect(light.data[0]).toBe(0);
    const alphas = new Set<number>();
    for (let i = 3; i < a.data.length; i += 4) alphas.add(a.data[i]!);
    expect(alphas.size).toBeLessThanOrEqual(4);
    expect(Math.max(...alphas)).toBeLessThanOrEqual(Math.round(0.05 * 255));
  });
  it("each fallback level is allowed to lose detail but never gains alpha", () => {
    expect(TEXTURE_LEVELS.length).toBe(5);
    const maxAlpha = (level: number) => {
      const t = noiseTile("x", "dark", level);
      let m = 0;
      for (let i = 3; i < t.data.length; i += 4) m = Math.max(m, t.data[i]!);
      return m;
    };
    expect(maxAlpha(2)).toBeLessThanOrEqual(maxAlpha(0));
    expect(textureParams(1).alphaLevels).toBe(3);
    expect(textureParams(2).maxAlpha).toBe(0.035);
    expect(textureParams(3).fibres).toBe(false);
    expect(textureParams(4).tile).toBe(96);
    expect(textureParams(4).cell).toBe(2);
    expect(noiseTile("x", "dark", 4).size).toBe(96);
    expect(textureParams(99)).toBe(TEXTURE_LEVELS[4]);
    expect(textureParams(-3)).toBe(TEXTURE_LEVELS[0]);
  });
});

describe("fibres and halftone", () => {
  it("fibres are seeded, short, faint and inside the region", () => {
    const region = { x: 100, y: 200, w: 300, h: 400 };
    const list = fibres("plum:story", "light", region, 200);
    expect(list).toEqual(fibres("plum:story", "light", region, 200));
    for (const f of list) {
      expect(f.alpha).toBeGreaterThanOrEqual(0.03);
      expect(f.alpha).toBeLessThanOrEqual(FIBRE_MAX_ALPHA);
      expect(Math.hypot(f.x2 - f.x1, f.y2 - f.y1)).toBeLessThanOrEqual(28.01);
      expect(f.x1 >= region.x && f.x1 <= region.x + region.w).toBe(true);
    }
  });
  it("halftone dots sit on a 14 px grid inside the circle and the canvas", () => {
    const dots = halftoneGrid(500, 100, 300, 1080, 1920);
    expect(dots.length).toBeGreaterThan(100);
    for (const d of dots) {
      expect(d.x % HALFTONE_STEP).toBe(0);
      expect(d.y % HALFTONE_STEP).toBe(0);
      expect((d.x - 500) ** 2 + (d.y - 100) ** 2).toBeLessThanOrEqual(300 * 300);
      expect(d.x >= 0 && d.y >= 0 && d.x <= 1080 && d.y <= 1920).toBe(true);
    }
  });
});

describe("paintTexture", () => {
  const op: TextureOp = {
    kind: "texture",
    seed: "plum:story",
    level: 0,
    regions: [{ rect: { x: 0, y: 0, w: 1080, h: 1920 }, radius: 0, tone: "dark", holes: [{ rect: { x: 0, y: 0, w: 100, h: 100 }, radius: 10 }] }],
    halftone: [{ cx: 1000, cy: 0, r: 600, tone: "dark" }],
  };
  function recorder() {
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (_t, p: string) => (...args: unknown[]) => {
        calls.push(p);
        return p === "createPattern" ? {} : args;
      },
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    return { ctx, calls };
  }
  it("clips with evenodd, fills the grain pattern and never throws without a document", () => {
    const { ctx, calls } = recorder();
    expect(() => paintTexture(ctx, op, 1080, 1920)).not.toThrow();
    expect(calls).toContain("clip");
    expect(calls).toContain("stroke");
  });
  it("uses a pattern built from an injected canvas", () => {
    const { ctx, calls } = recorder();
    const tctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => undefined };
    const fake = { getContext: () => tctx } as unknown as HTMLCanvasElement;
    paintTexture(ctx, op, 1080, 1920, () => fake);
    expect(calls).toContain("createPattern");
    expect(calls).toContain("fillRect");
  });
  it("skips fibres at the fallback level that drops them", () => {
    const { ctx, calls } = recorder();
    paintTexture(ctx, { ...op, level: 3, halftone: [] }, 1080, 1920);
    expect(calls).not.toContain("quadraticCurveTo");
  });
});
