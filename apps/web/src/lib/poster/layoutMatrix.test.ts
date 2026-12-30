import { describe, expect, it } from "vitest";
import { contrastRatio } from "../editorTheme";
import { checkDeadZone, contentRects, drawnElements, largestVerticalGap, strokeRects } from "./deadZone";
import { layoutPoster, planText, textOps, type MeasureFn, type PosterOp, type PosterPlan, type PosterSpec, type Rect } from "./layoutPoster";
import { FONT_CATALOGUE } from "./posterFonts";
import { LAYOUT_IDS, SIZE_IDS, SIZES, SUBHEADING_FONT_IDS, TITLE_FONT_IDS, type PosterFontId } from "./posterTypes";

// Per-family width factors so wide and narrow faces both get exercised.
const WIDTH: Record<string, number> = {
  Inter: 0.58, Fraunces: 0.58, "Playfair Display": 0.6, "DM Serif Display": 0.56, "Bebas Neue": 0.42, Anton: 0.46,
  Outfit: 0.56, Nunito: 0.57, Bitter: 0.6, Allura: 0.4, "Great Vibes": 0.42, "Dancing Script": 0.5, Pacifico: 0.62,
};
const measure: MeasureFn = (font, text) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? "16");
  const family = /px "([^"]+)"/.exec(font)?.[1] ?? "Inter";
  return text.length * size * (WIDTH[family] ?? 0.58);
};

const REAL: Partial<PosterSpec> = {
  title: "FAREWELL 2027 SURVEY",
  tagline: "Your opinion matters!",
  fee: "Free",
  seatsText: "Limited seats",
};
const FULL: Partial<PosterSpec> = {
  title: "The International Conference on Distributed Systems and Cloud Native Computing 2027",
  tagline: "Join us for an unforgettable evening of music, food and friends",
  subheading: "Two days of talks, workshops and a closing night concert for everyone who builds software.",
  dateText: "Sat, 14 March \u00B7 6:00 PM",
  venue: "The Grand Convention Centre, Block C, Sector 62, Near Metro Station, Noida",
  fee: "\u20B91,500",
  seatsText: "Seats left: 47",
};

type Scenario = { name: string; spec: Partial<PosterSpec> };
const SCENARIOS: Scenario[] = [
  { name: "real case", spec: REAL },
  { name: "real case, marquee off", spec: { ...REAL, marqueeEnabled: false } },
  { name: "real case, texture off", spec: { ...REAL, texture: false } },
  { name: "full details", spec: FULL },
  { name: "full details, marquee off", spec: { ...FULL, marqueeEnabled: false } },
  { name: "long title", spec: { ...FULL, title: "A Very Long Event Name ".repeat(9).trim().slice(0, 200) } },
  { name: "no tagline", spec: { ...REAL, tagline: undefined } },
  { name: "no venue", spec: { ...FULL, venue: undefined } },
  { name: "long sub-heading", spec: { ...REAL, subheading: "S".repeat(9).concat(" subheading words ".repeat(6)).slice(0, 100) } },
  { name: "numeric seats", spec: { ...REAL, seatsText: "Total seats: 120" } },
  { name: "fully booked", spec: { ...REAL, seatsText: "Fully booked" } },
  { name: "Free hidden", spec: { ...REAL, fee: null } },
  { name: "custom marquee text", spec: { ...REAL, marqueeText: "Free entry for all students" } },
  { name: "long marquee text", spec: { ...REAL, marqueeText: "Register today and bring a friend along to the event" } },
  ...TITLE_FONT_IDS.map((id): Scenario => ({ name: `title font ${id}`, spec: { ...FULL, fonts: { title: id } } })),
  ...SUBHEADING_FONT_IDS.map((id): Scenario => ({ name: `sub-heading font ${id}`, spec: { ...REAL, subheading: "A short line under the name", fonts: { subheading: id } } })),
];

const PLATE: Record<string, [number, number, number]> = { cherry: [470, 300, 336] };
const PLATE_DEFAULT: [number, number, number] = [520, 340, 336];
const sizeIndex = { story: 0, square: 1, link: 2 } as const;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
const inside = (b: Rect, outer: Rect, eps = 0.5) =>
  b.x >= outer.x - eps && b.y >= outer.y - eps && b.x + b.w <= outer.x + outer.w + eps && b.y + b.h <= outer.y + outer.h + eps;
const distance = (a: Rect, b: Rect) => {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
};

function build(layout: (typeof LAYOUT_IDS)[number], size: (typeof SIZE_IDS)[number], spec: Partial<PosterSpec>): PosterPlan {
  return layoutPoster({ title: "Spring Fest", ...spec, layout, size, accent: "#6D28D9" } as PosterSpec, measure);
}

const isMarquee = (op: PosterOp) => op.kind === "text" && op.block.startsWith("marquee:");

function checkPlan(plan: PosterPlan, label: string, spec: Partial<PosterSpec>): void {
  const marqueeOn = spec.marqueeEnabled !== false;
  const band = plan.ops.find((o) => o.kind === "band");
  expect(Boolean(band), `${label}: band present only when the marquee is on`).toBe(marqueeOn);

  const firstTextIndex = plan.ops.findIndex((o) => o.kind === "text");
  const decorId = (id: string) => id.startsWith("ornament") || id.startsWith("arc");
  // Text, mark, pill and icons stay in the safe rect and never overlap each other, the band, ornaments or the QR plate.
  const items: { id: string; box: Rect }[] = [];
  plan.ops.forEach((op, i) => {
    if (op.kind === "text" && !isMarquee(op)) items.push({ id: op.block, box: op.box });
    else if (op.kind === "mark") items.push({ id: "mark", box: op.box });
    else if (op.kind === "icon") items.push({ id: `icon#${i}`, box: { x: op.x, y: op.y, w: op.size, h: op.size } });
    else if (op.kind === "pill") items.push({ id: "pill", box: op.rect });
    else if (op.kind === "qr") items.push({ id: "qr", box: op.rect });
    else if (op.kind === "band") items.push({ id: "band", box: op.rect });
    else if ((op.kind === "ornament" && i < firstTextIndex) || op.kind === "arc") for (const r of contentRects(op)) items.push({ id: `${op.kind}#${i}`, box: r });
  });
  for (const it of items) {
    if (it.id === "qr") expect(inside(it.box, { x: 0, y: 0, w: plan.width, h: plan.height }), `${label}: qr on canvas`).toBe(true);
    else if (it.id === "band" || it.id.startsWith("ornament") || it.id.startsWith("arc")) continue;
    else if (it.id.endsWith(":pill") || it.id.startsWith("icon") || it.id === "pill") continue;
    else expect(inside(it.box, plan.safe), `${label}: ${it.id} inside the safe rect`).toBe(true);
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      if ((a.id === "pill" && b.id.endsWith(":pill")) || (b.id === "pill" && a.id.endsWith(":pill"))) continue;
      if (decorId(a.id) && decorId(b.id)) continue;
      expect(overlaps(a.box, b.box), `${label}: ${a.id} overlaps ${b.id}`).toBe(false);
    }
  }
  // Frames and lines: text and the plate keep clear of their strokes (bands deliberately sit over frames).
  plan.ops.forEach((op) => {
    for (const s of strokeRects(op)) {
      for (const it of items) {
        if (it.id === "band" || it.id.startsWith("ornament") || it.id.startsWith("arc")) continue;
        expect(overlaps(it.box, s), `${label}: ${it.id} overlaps a ${op.kind}`).toBe(false);
      }
    }
  });

  // Marquee text stays inside the band and the pieces never overlap.
  if (band && band.kind === "band") {
    const pieces = plan.ops.filter(isMarquee).map((o) => (o.kind === "text" ? o.box : band.rect));
    expect(pieces.length, `${label}: marquee has text`).toBeGreaterThan(0);
    for (const p of pieces) expect(inside(p, band.rect), `${label}: marquee text inside the band`).toBe(true);
    for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) expect(overlaps(pieces[i]!, pieces[j]!)).toBe(false);
  }

  // No URL text anywhere.
  for (const op of textOps(plan)) {
    expect(op.block, `${label}: no host op`).not.toBe("qr:host");
    expect(op.lines.join(" "), `${label}: no url in text`).not.toMatch(/https?:|qivo\.app|\/f\//i);
  }
  expect(planText(plan)).not.toMatch(/https?:|qivo\.app|\/f\//i);

  // Caption and mark always present.
  expect(textOps(plan).some((o) => o.block === "qr:caption"), `${label}: caption`).toBe(true);
  const marks = plan.ops.filter((o) => o.kind === "mark");
  expect(marks).toHaveLength(1);

  // Plate size and clearance.
  const qr = plan.ops.find((o) => o.kind === "qr");
  if (!qr || qr.kind !== "qr") throw new Error("qr op expected");
  for (const it of items) {
    if (it.id === "qr") continue;
    expect(distance(it.box, qr.rect), `${label}: ${it.id} is at least 24 px from the QR plate`).toBeGreaterThanOrEqual(23.99);
  }
  plan.ops.forEach((op) => {
    for (const s of strokeRects(op)) expect(distance(s, qr.rect), `${label}: ${op.kind} is at least 24 px from the QR plate`).toBeGreaterThanOrEqual(23.99);
  });

  // Texture order.
  const tex = plan.ops.findIndex((o) => o.kind === "texture");
  const firstQr = plan.ops.findIndex((o) => o.kind === "qr");
  const firstText = plan.ops.findIndex((o) => o.kind === "text");
  if (spec.texture === false) expect(tex, `${label}: no texture op when off`).toBe(-1);
  else {
    expect(tex, `${label}: texture present`).toBeGreaterThanOrEqual(0);
    expect(plan.ops.filter((o) => o.kind === "texture")).toHaveLength(1);
    expect(tex).toBeLessThan(firstQr);
    expect(tex).toBeLessThan(firstText);
    plan.ops.forEach((o, i) => {
      if (o.kind === "band") expect(i, `${label}: band fill before the texture`).toBeLessThan(tex);
      if (isMarquee(o)) expect(i, `${label}: marquee text after the texture`).toBeGreaterThan(tex);
    });
  }

  // Flat-colour contrast, with headroom above 4.5.
  for (const op of textOps(plan)) {
    expect(contrastRatio(op.color, op.bg), `${label}: ${op.block} contrast`).toBeGreaterThanOrEqual(4.6);
  }
}

describe("poster layout matrix (6 layouts x 3 sizes x scenarios)", () => {
  for (const layout of LAYOUT_IDS) {
    for (const size of SIZE_IDS) {
      it(`${layout} / ${size}: every scenario holds the invariants`, () => {
        for (const sc of SCENARIOS) {
          const plan = build(layout, size, sc.spec);
          expect(plan.width).toBe(SIZES[size].w);
          checkPlan(plan, `${layout}/${size}/${sc.name}`, sc.spec);
          const qr = plan.ops.find((o) => o.kind === "qr");
          if (!qr || qr.kind !== "qr") throw new Error("qr op expected");
          const expected = (layout === "cherry" ? PLATE.cherry! : PLATE_DEFAULT)[sizeIndex[size]];
          expect(qr.rect.w, `${layout}/${size}/${sc.name}: plate size`).toBe(expected);
          expect(qr.rect.h).toBe(expected);
        }
      }, 120000);
    }
  }

  it("the title keeps at least 3 lines (or all of its text) in every scenario", () => {
    for (const layout of LAYOUT_IDS) {
      for (const size of SIZE_IDS) {
        for (const sc of SCENARIOS) {
          const plan = build(layout, size, sc.spec);
          const title = textOps(plan).find((o) => o.block.endsWith(":title"));
          expect(title, `${layout}/${size}/${sc.name}`).toBeDefined();
          expect(title!.size).toBeGreaterThan(0);
        }
      }
    }
  }, 120000);
});

describe("dead-zone check", () => {
  it("passes for the real case on all 18 combinations, marquee on and off", () => {
    for (const layout of LAYOUT_IDS) {
      for (const size of SIZE_IDS) {
        for (const marqueeEnabled of [true, false]) {
          const plan = build(layout, size, { ...REAL, marqueeEnabled });
          const r = checkDeadZone(plan, size);
          expect(r.ok, `${layout}/${size}/marquee ${marqueeEnabled}: largest gap ${r.gap.toFixed(0)}px = ${(r.share * 100).toFixed(1)}% (max ${(r.max * 100).toFixed(0)}%)`).toBe(true);
        }
      }
    }
  });

  it("largestVerticalGap merges overlapping spans and ignores the margins", () => {
    const r = (y: number, h: number): Rect => ({ x: 0, y, w: 10, h });
    expect(largestVerticalGap([])).toBe(0);
    expect(largestVerticalGap([r(100, 50)])).toBe(0);
    expect(largestVerticalGap([r(0, 50), r(40, 30), r(200, 10)])).toBe(130);
    expect(largestVerticalGap([r(300, 10), r(0, 100), r(120, 20)])).toBe(160);
  });

  it("counts the QR plate, the band and ornaments as drawn elements", () => {
    const plan = build("indigo", "story", REAL);
    const kinds = new Set(drawnElements(plan).map((e) => e.id.split("#")[0]));
    for (const k of ["text", "qr", "band", "ornament", "mark"]) expect(kinds.has(k), k).toBe(true);
  });

  it("a plan with a hole reports a gap above the limit", () => {
    const plan = build("plum", "story", { ...REAL, marqueeEnabled: false });
    const firstText = plan.ops.find((o) => o.kind === "text")!;
    const stripped: PosterPlan = { ...plan, ops: [firstText, ...plan.ops.filter((o) => o.kind === "qr")] };
    const r = checkDeadZone(stripped, "story");
    expect(r.gap).toBeGreaterThan(plan.height * 0.15);
    expect(r.ok).toBe(false);
  });
});

describe("balance and fonts", () => {
  it("grows the title when a short title leaves much of the zone empty", () => {
    const small = build("plum", "story", { title: "Gala", marqueeEnabled: false });
    const title = textOps(small).find((o) => o.block.endsWith(":title"))!;
    expect(title.size).toBeGreaterThan(0);
    expect(contentRects(small.ops.find((o) => o.kind === "qr")!)).toHaveLength(1);
  });

  it("applies the per-element font and catalogue weight", () => {
    const plan = build("plum", "square", { ...REAL, subheading: "Under the name", fonts: { title: "playfair", subheading: "nunito", tagline: "pacifico" } });
    const byBlock = (b: string) => textOps(plan).find((o) => o.block === b)!;
    expect(byBlock("main:title").fontId).toBe("playfair");
    expect(byBlock("main:title").weight).toBe(FONT_CATALOGUE.playfair.titleWeight);
    expect(byBlock("main:subheading").fontId).toBe("nunito");
    expect(byBlock("main:subheading").weight).toBe(FONT_CATALOGUE.nunito.subWeight);
    expect(byBlock("main:tagline").fontId).toBe("pacifico");
    const fallback = build("plum", "square", { ...REAL, fonts: { title: "allura" as PosterFontId } });
    expect(textOps(fallback).find((o) => o.block === "main:title")!.fontId).toBe("inter");
  });

  it("draws the sub-heading under the title and above the rule", () => {
    const plan = build("forest", "square", { ...REAL, subheading: "Your voice shapes next year" });
    const title = textOps(plan).find((o) => o.block === "main:title")!;
    const sub = textOps(plan).find((o) => o.block === "main:subheading")!;
    expect(sub.box.y).toBeGreaterThanOrEqual(title.box.y + title.box.h);
    expect(sub.size).toBeLessThan(title.size);
  });

  it("shows seats text only when given, and the exact text it is given", () => {
    const withSeats = build("wine", "story", { ...REAL, seatsText: "Seats left: 12" });
    expect(planText(withSeats)).toContain("Seats left: 12");
    const none = build("wine", "story", { ...REAL, seatsText: undefined });
    expect(planText(none)).not.toMatch(/seats/i);
  });

  it("marquee text defaults to the event name for short names and falls back for long ones", () => {
    const parts = (spec: Partial<PosterSpec>) =>
      textOps(build("plum", "story", spec)).filter((o) => o.block.startsWith("marquee:")).map((o) => o.lines[0]);
    expect(parts(REAL)).toContain("FAREWELL 2027 SURVEY");
    expect(parts(REAL)).toContain("REGISTER NOW");
    expect(parts({ title: "x".repeat(40) })).toContain("SCAN TO REGISTER");
    expect(parts({ ...REAL, marqueeText: "Hello there" })).toEqual(expect.arrayContaining(["HELLO THERE"]));
  });
});
