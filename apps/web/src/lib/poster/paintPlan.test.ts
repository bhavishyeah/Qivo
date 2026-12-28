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
          { size, layout, title: "Spring Fest", tagline: "Join us", dateText: "Sat", venue: "Hall", fee: "Free", limitedSeats: true, host: "qivo.app/f/x" },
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
    const plan = layoutPoster({ size: "square", layout: "plum", title: "A", host: "h", limitedSeats: false }, measure);
    const { ctx, calls } = recordingCtx();
    paintPlan(ctx, plan, null);
    expect(calls.some((c) => c.startsWith("drawImage"))).toBe(false);
  });
});
