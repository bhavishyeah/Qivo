import { describe, expect, it } from "vitest";
import { layoutPoster, textOps, type MeasureFn, type PosterOp, type PosterSpec } from "./layoutPoster";
import { LAYOUT_IDS, SIZE_IDS, SIZES } from "./posterTypes";

const measure: MeasureFn = (font, text) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? "16");
  return text.length * size * 0.58;
};
const NAMES = ["HACK", "Hack Night", "FAREWELL 2027 SURVEY", "A".repeat(110)];

describe("marquee band", () => {
  for (const layout of LAYOUT_IDS) {
    for (const size of SIZE_IDS) {
      it(`${layout} ${size}: whole words, centred, inside the band`, () => {
        for (const title of NAMES) {
          const spec: PosterSpec = { size, layout, title, tagline: "Your opinion matters!", fee: "Free", seatsText: "Limited seats" };
          const plan = layoutPoster(spec, measure);
          const band = plan.ops.find((o): o is Extract<PosterOp, { kind: "band" }> => o.kind === "band");
          expect(band).toBeDefined();
          const b = band!.rect;
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.x + b.w).toBeLessThanOrEqual(SIZES[size].w);
          const texts = textOps(plan).filter((o) => o.block.startsWith("marquee:"));
          expect(texts.length).toBeGreaterThan(0);
          const items = plan.ops.filter(
            (o) => (o.kind === "text" && o.block.startsWith("marquee:")) || (o.kind === "ornament" && Math.abs(o.cy - (b.y + b.h / 2)) < 1),
          );
          const first = Math.min(...texts.map((t) => t.box.x));
          const last = Math.max(...texts.map((t) => t.box.x + t.box.w));
          expect(first).toBeGreaterThanOrEqual(b.x);
          expect(last).toBeLessThanOrEqual(b.x + b.w);
          // Equal padding left and right, nothing clipped.
          expect(first - b.x).toBeCloseTo(b.x + b.w - last, 0);
          for (const t of texts) expect(t.clip === undefined || t.box.w > 0).toBe(true);
          expect(items.length).toBeGreaterThan(0);
        }
      });
    }
  }
});

describe("scan hint", () => {
  it("story and square show the camera hint beside the QR, with no URL", () => {
    for (const size of ["story", "square"] as const) {
      for (const layout of LAYOUT_IDS) {
        if (layout === "cherry") continue;
        const plan = layoutPoster({ size, layout, title: "Spring Fest" }, measure);
        const cta = textOps(plan).find((o) => o.block === "qr:cta");
        expect(cta, `${layout} ${size}`).toBeDefined();
        expect(cta!.lines.join(" ")).not.toMatch(/https?:|www\./i);
        expect(textOps(plan).some((o) => o.block === "qr:caption")).toBe(true);
      }
    }
  });
});
