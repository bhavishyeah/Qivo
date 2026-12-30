import { describe, expect, it } from "vitest";
import { layoutPoster, type MeasureFn } from "./layoutPoster";
import { paintPlan } from "./paintPlan";
import { LAYOUT_IDS, SIZE_IDS } from "./posterTypes";

const measure: MeasureFn = (font, text) => text.length * Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? "16") * 0.55;

function recordingCtx() {
  const calls: string[] = [];
  const sets: string[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(_t, prop: string) {
      if (prop in target) return target[prop];
      return (...args: unknown[]) => {
        calls.push(`${prop}:${args.length}`);
      };
    },
    set(_t, prop: string, value) {
      sets.push(prop);
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, sets };
}

describe("paintPlan", () => {
  it("paints every layout and size, draws the QR image and the brand mark, never sets letterSpacing", () => {
    for (const layout of LAYOUT_IDS) {
      for (const size of SIZE_IDS) {
        const plan = layoutPoster(
          { size, layout, title: "Spring Fest", tagline: "Join us", dateText: "Sat", venue: "Hall", fee: "Free", seatsText: "Limited seats" },
          measure,
        );
        const { ctx, calls, sets } = recordingCtx();
        const fakeQr = {} as CanvasImageSource;
        const texts: string[] = [];
        (ctx as unknown as { fillText: (t: string) => void }).fillText = (t: string) => texts.push(t);
        paintPlan(ctx, plan, fakeQr);
        expect(calls).toContain("fillRect:4");
        expect(calls.some((c) => c.startsWith("drawImage"))).toBe(true);
        expect(texts).toContain("Made with ");
        expect(texts).toContain("Qivo");
        expect(sets).not.toContain("letterSpacing");
      }
    }
  });
  it("still paints the plate when no QR canvas is available", () => {
    const plan = layoutPoster({ size: "square", layout: "plum", title: "A" }, measure);
    const { ctx, calls } = recordingCtx();
    paintPlan(ctx, plan, null);
    expect(calls.some((c) => c.startsWith("drawImage"))).toBe(false);
  });

  it("paints the grain before every text and the QR image, and the marquee text after it", () => {
    const tctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: () => undefined };
    const fakeCanvas = { getContext: () => tctx } as unknown as HTMLCanvasElement;
    for (const layout of LAYOUT_IDS) {
      const plan = layoutPoster({ size: "square", layout, title: "Gala", fee: "Free", seatsText: "Limited seats" }, measure);
      const order: string[] = [];
      const target: Record<string, unknown> = {};
      const ctx = new Proxy(target, {
        get(_t, prop: string) {
          if (prop in target) return target[prop];
          return (...args: unknown[]) => {
            if (prop === "createPattern" || prop === "drawImage") order.push(prop);
            if (prop === "fillText") order.push(`text:${String(args[0])}`);
            return prop === "createPattern" ? {} : undefined;
          };
        },
        set(_t, prop: string, value) {
          target[prop] = value;
          return true;
        },
      }) as unknown as CanvasRenderingContext2D;
      paintPlan(ctx, plan, {} as CanvasImageSource, undefined, { makeCanvas: () => fakeCanvas });
      const grain = order.indexOf("createPattern");
      expect(grain, layout).toBeGreaterThanOrEqual(0);
      expect(grain).toBeLessThan(order.indexOf("drawImage"));
      expect(grain).toBeLessThan(order.findIndex((o) => o.startsWith("text:")));
      expect(order.some((o) => o === "text:REGISTER NOW")).toBe(true);
    }
  });

  it("paints no grain when the texture is off", () => {
    const plan = layoutPoster({ size: "link", layout: "wine", title: "Gala", texture: false }, measure);
    const { ctx, calls } = recordingCtx();
    paintPlan(ctx, plan, null);
    expect(calls).not.toContain("createPattern:2");
    expect(plan.ops.some((o) => o.kind === "texture")).toBe(false);
  });

  it("clips the marquee text to the band and draws separators as paths, not glyphs", () => {
    const plan = layoutPoster({ size: "story", layout: "plum", title: "Gala" }, measure);
    const { ctx, calls } = recordingCtx();
    const texts: string[] = [];
    (ctx as unknown as { fillText: (t: string) => void }).fillText = (t: string) => texts.push(t);
    paintPlan(ctx, plan, null);
    expect(calls).toContain("quadraticCurveTo:4");
    expect(texts.join("")).not.toMatch(/[\u2726\u2605\u25C6]/);
    expect(plan.ops.some((o) => o.kind === "text" && o.clip)).toBe(true);
  });
});