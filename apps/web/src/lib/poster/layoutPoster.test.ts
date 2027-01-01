import { describe, expect, it } from "vitest";
import { contrastRatio } from "../editorTheme";
import {
  layoutPoster,
  layoutPosterExhaustive,
  planText,
  textOps,
  type MeasureFn,
  type PosterPlan,
  type PosterSpec,
  type Rect,
} from "./layoutPoster";
import { worstCaseBg } from "./posterColors";
import { LAYOUT_IDS, SIZE_IDS, SIZES } from "./posterTypes";
import { segmentGraphemes } from "./textLayout";

// Deterministic stub: every grapheme is 0.55 em wide, emoji clusters 1.0 em.
const measure: MeasureFn = (font, text) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? "16");
  let w = 0;
  for (const g of segmentGraphemes(text)) w += size * (/\p{Extended_Pictographic}/u.test(g) ? 1 : 0.55);
  return w;
};

const LONG_LATIN = "The International Conference on Distributed Systems, Cloud Native Computing and Applied Machine Learning ".repeat(2).trim().slice(0, 200);
const HINDI = "\u0905\u0902\u0924\u0930\u093E\u0937\u094D\u091F\u094D\u0930\u0940\u092F \u0924\u0915\u0928\u0940\u0915\u0940 \u0938\u092E\u094D\u092E\u0947\u0932\u0928 \u0914\u0930 \u0915\u093E\u0930\u094D\u092F\u0936\u093E\u0932\u093E ".repeat(6).trim().slice(0, 200);
const EMOJI = "Party \uD83C\uDF89 \uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67\u200D\uD83D\uDC66 night ".repeat(10).trim().slice(0, 200);

const FULL_DETAILS = {
  tagline: "Join us for an unforgettable evening of music, food and friends under the stars tonight",
  dateText: "Sat, 14 March \u00B7 6:00 PM",
  venue: "The Grand Convention Centre, Block C, Sector 62, Near Metro Station, Noida, Uttar Pradesh",
  fee: "\u20B91,500",
  seatsText: "Limited seats",
};

function spec(over: Partial<PosterSpec>): PosterSpec {
  return { size: "story", layout: "plum", title: "Spring Fest", ...over };
}

const inside = (b: Rect, outer: Rect, eps = 0.5) =>
  b.x >= outer.x - eps && b.y >= outer.y - eps && b.x + b.w <= outer.x + outer.w + eps && b.y + b.h <= outer.y + outer.h + eps;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function boxes(plan: PosterPlan): { id: string; box: Rect }[] {
  const out: { id: string; box: Rect }[] = [];
  for (const op of plan.ops) {
    if (op.kind === "text" && !op.block.startsWith("marquee:")) out.push({ id: op.block, box: op.box });
    if (op.kind === "mark") out.push({ id: "mark", box: op.box });
  }
  return out;
}

function checkPlan(plan: PosterPlan): void {
  const b = boxes(plan);
  for (const item of b) {
    expect(inside(item.box, plan.safe), `${item.id} inside safe area`).toBe(true);
  }
  for (let i = 0; i < b.length; i++) {
    for (let j = i + 1; j < b.length; j++) {
      const a = b[i]!;
      const c = b[j]!;
      expect(overlaps(a.box, c.box), `${a.id} overlaps ${c.id}`).toBe(false);
    }
  }
  const qr = plan.ops.find((o) => o.kind === "qr");
  expect(qr && qr.kind === "qr" ? inside(qr.rect, { x: 0, y: 0, w: plan.width, h: plan.height }) : false).toBe(true);
  if (qr && qr.kind === "qr") {
    for (const item of b) expect(overlaps(item.box, qr.rect), `${item.id} overlaps the QR plate`).toBe(false);
  }
}

describe("layoutPoster: every layout x size x stress input", () => {
  const inputs: [string, string][] = [
    ["200 Latin characters", LONG_LATIN],
    ["200 Devanagari characters", HINDI],
    ["emoji and ZWJ sequences", EMOJI],
  ];
  for (const layout of LAYOUT_IDS) {
    for (const size of SIZE_IDS) {
      for (const [label, title] of inputs) {
        it(`${layout} / ${size} / ${label}`, () => {
          const plan = layoutPoster(
            { ...FULL_DETAILS, size, layout, title, accent: "#6D28D9", tagline: label.includes("Devanagari") ? HINDI.slice(0, 80) : FULL_DETAILS.tagline },
            measure,
          );
          expect(plan.width).toBe(SIZES[size].w);
          expect(plan.height).toBe(SIZES[size].h);
          checkPlan(plan);
          // Title keeps at least 3 lines unless the text itself is shorter.
          const titleOp = textOps(plan).find((o) => o.block.endsWith(":title"));
          expect(titleOp).toBeDefined();
          expect(titleOp!.lines.length).toBeGreaterThanOrEqual(3);
        });
      }
    }
  }
});

describe("layoutPoster: fast path", () => {
  // The stub is pure, so memoising it here only saves test time; both paths see the same widths.
  const widths = new Map<string, number>();
  const memoMeasure: MeasureFn = (font, text) => {
    const key = `${font}\u0000${text}`;
    if (!widths.has(key)) widths.set(key, measure(font, text));
    return widths.get(key)!;
  };
  const titles: [string, string][] = [
    ["200 Latin characters", LONG_LATIN],
    ["200 Devanagari characters", HINDI],
    ["emoji and ZWJ sequences", EMOJI],
    ["a short title with no details", "Hack Night"],
  ];
  for (const layout of LAYOUT_IDS) {
    for (const size of SIZE_IDS) {
      it(`${layout} / ${size}: returns the same plan as building every level from scratch, for each stress input`, () => {
        for (const [label, title] of titles) {
          const s: PosterSpec = label.startsWith("a short")
            ? { size, layout, title }
            : { ...FULL_DETAILS, size, layout, title, accent: "#6D28D9" };
          const fast = JSON.stringify(layoutPoster(s, memoMeasure));
          expect(fast, label).toBe(JSON.stringify(layoutPosterExhaustive(s, memoMeasure)));
        }
      }, 30_000);
    }
  }
});

describe("layoutPoster: invariants", () => {
  it("always draws the Made with Qivo mark, readable, for every layout and size", () => {
    for (const layout of LAYOUT_IDS) {
      for (const size of SIZE_IDS) {
        for (const extra of [{}, { tagline: "x", venue: "y", dateText: "z", fee: "Free", seatsText: "Limited seats" }] as Partial<PosterSpec>[]) {
          const plan = layoutPoster(spec({ layout, size, ...extra }), measure);
          const marks = plan.ops.filter((o) => o.kind === "mark");
          expect(marks).toHaveLength(1);
          const mark = marks[0]!;
          if (mark.kind !== "mark") throw new Error("mark expected");
          expect(mark.lead + mark.brand).toBe("Made with Qivo");
          expect(contrastRatio(mark.color, mark.bg)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("every text colour reads at 4.5:1 on its background, and on the worst-case decor shade", () => {
    for (const layout of LAYOUT_IDS) {
      for (const size of SIZE_IDS) {
        const plan = layoutPoster({ ...FULL_DETAILS, layout, size, title: "Spring Fest", accent: "#777777" }, measure);
        for (const op of textOps(plan)) {
          expect(contrastRatio(op.color, op.bg), `${layout}/${size} ${op.block}`).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(op.color, worstCaseBg(op.bg, op.color, 0.1)), `${layout}/${size} ${op.block} on decor`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  }, 30_000);

  it("QR modules read at 7:1 on the plate", () => {
    for (const layout of LAYOUT_IDS) {
      const plan = layoutPoster(spec({ layout, accent: "#FFD400" }), measure);
      expect(contrastRatio(plan.qr.modules, plan.qr.plate)).toBeGreaterThanOrEqual(7);
    }
  });

  it("shows plain Limited seats text only when enabled, never a number", () => {
    const on = layoutPoster(spec({ ...FULL_DETAILS, title: "Gala", seatsText: "Limited seats" }), measure);
    const off = layoutPoster(spec({ ...FULL_DETAILS, title: "Gala", seatsText: undefined }), measure);
    expect(planText(on)).toContain("Limited seats");
    expect(planText(off)).not.toContain("Limited seats");
    expect(planText(on)).not.toMatch(/\b(250|100|47)\b/);
  });

  it("is deterministic", () => {
    const s = spec({ ...FULL_DETAILS, title: LONG_LATIN, layout: "indigo", size: "square" });
    expect(JSON.stringify(layoutPoster(s, measure))).toBe(JSON.stringify(layoutPoster(s, measure)));
  });

  it("reflows without holes when optional fields are missing", () => {
    const plan = layoutPoster(spec({ title: "Spring Fest", fee: null, marqueeEnabled: false }), measure);
    expect(textOps(plan).map((o) => o.block)).toEqual(["main:title", "qr:caption", "qr:cta"]);
    checkPlan(plan);
  });

  it("renders titles of 84 Latin characters in full, without an ellipsis, at every layout and size", () => {
    const title = "The Annual Inter College Technical And Cultural Festival Of Engineering Students 2026 Grand Finale!!".slice(0, 84);
    for (const layout of LAYOUT_IDS) {
      for (const size of SIZE_IDS) {
        const plan = layoutPoster({ ...FULL_DETAILS, layout, size, title }, measure);
        const op = textOps(plan).find((o) => o.block.endsWith(":title"))!;
        expect(op.lines.join(" ").includes("\u2026"), `${layout}/${size}`).toBe(false);
        expect(plan.titleTruncated).toBe(false);
      }
    }
  }, 30_000);

  it("records concessions when the stack is crowded and keeps the title at least 3 lines", () => {
    const wide: MeasureFn = (font, text) => measure(font, text) * 1.1;
    const plan = layoutPoster(
      { ...FULL_DETAILS, layout: "cherry", size: "square", title: HINDI, tagline: HINDI.slice(0, 80), venue: HINDI.slice(0, 120) },
      wide,
    );
    expect(plan.concessions.length).toBeGreaterThan(0);
    const t = textOps(plan).find((o) => o.block.endsWith(":title"))!;
    expect(t.lines.length).toBeGreaterThanOrEqual(3);
    checkPlan(plan);
  });

  it("never overflows even for absurd input (single 200 character word)", () => {
    for (const size of SIZE_IDS) {
      const plan = layoutPoster({ ...FULL_DETAILS, size, layout: "wine", title: "W".repeat(200) }, measure);
      checkPlan(plan);
    }
  }, 30_000);

  it("uses the accent palette only for the accent layout", () => {
    const a = layoutPoster(spec({ layout: "accent", accent: "#0B7A3B" }), measure);
    const p = layoutPoster(spec({ layout: "plum", accent: "#0B7A3B" }), measure);
    expect(a.bg).not.toBe(p.bg);
    expect(p.bg).toBe("#381932");
  });
});
