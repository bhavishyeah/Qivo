import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canon,
  parseBlocks,
  serializeBlocks,
  runsToTokens,
  tokensToRuns,
  type Block,
  type Run,
} from "./richBlocks";
import { parseRichText, stripRichBlocks, stripRichText } from "./richText";

type Vectors = {
  legacy: string[];
  blocks: { in: string; out: string }[];
  v2: { in: string; out: string }[];
  fixtures: { name: string; text: string }[];
};
const vectors = JSON.parse(
  readFileSync(new URL("../../../../test-vectors/richText.json", import.meta.url), "utf8"),
) as Vectors;

const p = (runs: Run[], align: "left" | "center" | "right" = "left"): Block => ({ t: "p", align, runs });
const r = (text: string, marks: Partial<Omit<Run, "text">> = {}): Run => ({ text, ...marks });
const B = { bold: true } as const;
const I = { italic: true } as const;
const U = { underline: true } as const;

function roundTrip(blocks: Block[]): string {
  const s = serializeBlocks(blocks);
  expect(canon(parseBlocks(s))).toEqual(canon(blocks));
  expect(serializeBlocks(parseBlocks(s))).toBe(s);
  return s;
}

describe("serializeBlocks: legacy form when possible", () => {
  it("writes plain paragraphs as plain text", () => {
    expect(roundTrip([p([r("hello")]), p([]), p([r("world")])])).toBe("hello\n\nworld");
  });
  it("writes nested bold and italic", () => {
    expect(roundTrip([p([r("x", { ...B, ...I })])])).toBe("***x***");
    expect(roundTrip([p([r("a "), r("b", B), r(" "), r("c", I)])])).toBe("a **b** *c*");
    expect(roundTrip([p([r("a", B), r("b", { ...B, ...I }), r("c", I)])]).startsWith("::rt2")).toBe(true);
  });
  it("bold plus underline and links", () => {
    expect(roundTrip([p([r("x", { ...B, ...U })])])).toMatch(/^(\*\*__x__\*\*|__\*\*x\*\*__)$/);
    expect(roundTrip([p([r("see "), r("Qivo", { href: "https://qivo.app", ...B })])])).toBe("see [**Qivo**](https://qivo.app)");
    expect(roundTrip([p([r("a", { href: "https://a.com" }), r("b", { ...B, href: "https://a.com" })])])).toBe(
      "::rt2\n[a\\^**b**](https://a.com)",
    );
  });
  it("moves edge whitespace outside the delimiters", () => {
    const s = serializeBlocks([p([r(" a ", B), r("z")])]);
    expect(s).toBe(" **a** z");
  });
  it("escapes literal markers", () => {
    const s = roundTrip([p([r("a*b_c[d]e")])]);
    expect(s).toBe("a\\*b\\_c\\[d\\]e");
  });
  it("handles emoji, CJK and the rupee sign", () => {
    roundTrip([p([r("\u20B9", B), r(" ok \uD83D\uDE00 ", {}), r("\u{1F468}\u200D\u{1F469}", I)])]);
    roundTrip([p([r("\u65E5\u672C", B), r(" x")])]);
  });
});

describe("serializeBlocks: v2 form", () => {
  it("writes in-word bold with the invisible separator", () => {
    const s = roundTrip([p([r("un"), r("believ", B), r("able")])]);
    expect(s).toBe("::rt2\nun\\^**believ**\\^able");
  });
  it("round-trips literal backslashes", () => {
    expect(roundTrip([p([r("C:\\path")])])).toBe("C:\\path");
    const s = roundTrip([p([r("a\\", B), r("z")])]);
    expect(s.startsWith("::rt2\n")).toBe(true);
    roundTrip([p([r("a\\", { href: "https://x.y" })])]);
    roundTrip([p([r("\\*")])]);
  });
  it("link text with a trailing backslash or a separator", () => {
    expect(parseBlocks("::rt2\n[a\\\\](https://x.y)")).toEqual([p([r("a\\", { href: "https://x.y" })])]);
    expect(parseBlocks("::rt2\n[a\\^**b**](https://x.y)")[0]).toEqual(
      p([r("a", { href: "https://x.y" }), r("b", { href: "https://x.y", bold: true })]),
    );
    expect(parseBlocks("::rt2\n**a\\\\**")[0]).toEqual(p([r("a\\", B)]));
  });
  it("lists with inline marks, renumbering and empty items", () => {
    const s = roundTrip([
      { t: "ul", items: [[r("a", B)], [], [r("c")]] },
      p([]),
      { t: "ol", items: [[r("x")], [r("y", I)]] },
    ]);
    expect(s).toBe("::rt2\n- **a**\n-\n- c\n\n1. x\n2. *y*");
    expect(parseBlocks("::rt2\n5. a\n9. b")[0]).toEqual({ t: "ol", items: [[r("a")], [r("b")]] });
  });
  it("alignment, empty aligned paragraph, aligned marks", () => {
    expect(roundTrip([p([r("hi", B)], "center"), p([], "right"), p([r("x")])])).toBe("::rt2\n::center **hi**\n::right\nx");
  });
  it("line escapes on left paragraphs", () => {
    expect(roundTrip([p([r("- x")]), p([r("1. x")]), p([r("::center")]), p([r("::rt2")]), p([r("-")]), p([r("2.")]), p([r("c")], "center")])).toBe(
      "::rt2\n\\- x\n\\1. x\n\\::center\n\\::rt2\n\\-\n\\2.\n::center c",
    );
    expect(roundTrip([p([r("a")], "center"), p([r("::rt2")])])).toContain("\\::rt2");
  });
  it("no line escape after an alignment directive", () => {
    expect(roundTrip([p([r("- x")], "center")])).toBe("::rt2\n::center - x");
    expect(roundTrip([p([r("1. x")], "right")])).toBe("::rt2\n::right 1. x");
    expect(roundTrip([p([r("::right")], "center")])).toBe("::rt2\n::center ::right");
    expect(roundTrip([p([r("\\1")], "center")])).toBe("::rt2\n::center \\\\1");
  });
  it("escape versus literal backslash", () => {
    expect(parseBlocks("::rt2\n\\-x")[0]).toEqual(p([r("-x")]));
    expect(parseBlocks("::rt2\n\\\\-x")[0]).toEqual(p([r("\\-x")]));
    roundTrip([p([r("\\-x")]), p([r("-x")])]);
  });
  it("a first line that is literally ::rt2 in a legacy-looking document", () => {
    const s = roundTrip([p([r("::rt2")]), p([r("b")])]);
    expect(s.startsWith("::rt2\n\\::rt2")).toBe(true);
    expect(roundTrip([p([r("::rt2")])])).toBe("::rt2");
  });
  it("link hrefs: balanced parentheses unchanged, unbalanced encoded", () => {
    const wiki = "https://en.wikipedia.org/wiki/X_(y)";
    expect(roundTrip([p([r("w", { href: wiki })])])).toBe(`[w](${wiki})`);
    const s = serializeBlocks([p([r("w", { href: "https://a.com/x)y" })])]);
    expect(s).toBe("[w](https://a.com/x%29y)");
  });
  it("a 5000 character document", () => {
    const text = "word ".repeat(1000);
    roundTrip([p([r(text, B)]), { t: "ul", items: [[r(text.slice(0, 100))]] }]);
  });
});

describe("legacy parity", () => {
  it("the whole legacy corpus parses the same way and a no-op round trip keeps the display", () => {
    for (const s of vectors.legacy) {
      const blocks = parseBlocks(s);
      expect(blocks.every((b) => b.t === "p" && b.align === "left")).toBe(true);
      const plain = blocks.map((b) => (b.t === "p" ? b.runs.map((x) => x.text).join("") : "")).join("\n");
      expect(plain).toBe(stripRichText(s));
      const out = serializeBlocks(blocks);
      expect(canon(parseBlocks(out))).toEqual(canon(blocks));
      expect(out.startsWith("::rt2")).toBe(false);
    }
  });
  it("marks across a newline are split per line like the legacy display", () => {
    expect(parseBlocks("**a\nb**")).toEqual([p([r("a", B)]), p([r("b", B)])]);
    expect(parseBlocks("*x\n\ny*")).toEqual([p([r("*x")]), p([]), p([r("y*")])]);
  });
  it("vectors: blocks and v2 strip", () => {
    for (const v of [...vectors.blocks, ...vectors.v2]) {
      expect(stripRichBlocks(v.in)).toBe(v.out);
      expect(stripRichText(v.in)).toBe(v.out);
    }
  });
  it("runs and tokens convert both ways", () => {
    const tokens = parseRichText("a **b *c* [d](https://x.y)** __e__");
    const runs = tokensToRuns(tokens);
    expect(tokensToRuns(runsToTokens(runs))).toEqual(runs);
  });
});

describe("fixtures: the long numbered description", () => {
  for (const f of vectors.fixtures) {
    it(`${f.name}: strip, blocks and one-character edits`, () => {
      const blocks = parseBlocks(f.text);
      expect(stripRichText(f.text)).toBe((f as unknown as { plain: string }).plain);
      expect(blocks.every((b) => b.t === "p")).toBe(true);
      expect(blocks.length).toBe(f.text.split("\n").length);
      expect(serializeBlocks(blocks)).toBe(f.text);
      // edit one plain character in the first long run
      const idx = blocks.findIndex((b) => b.t === "p" && b.runs.some((x) => !x.bold && !x.italic && !x.href && x.text.length > 20));
      const target = blocks[idx] as Extract<Block, { t: "p" }>;
      const ri = target.runs.findIndex((x) => !x.bold && !x.italic && !x.href && x.text.length > 20);
      const edited = structuredClone(blocks) as Block[];
      const run = (edited[idx] as Extract<Block, { t: "p" }>).runs[ri]!;
      const pos = 10;
      run.text = run.text.slice(0, pos) + "Z" + run.text.slice(pos);
      const out = serializeBlocks(edited);
      const orig = f.text;
      // the only difference is the inserted character
      let i = 0;
      while (i < orig.length && orig[i] === out[i]) i++;
      expect(out.slice(0, i) + out.slice(i + 1)).toBe(orig);
      expect(out[i]).toBe("Z");
    });
    it(`${f.name}: adding a list elsewhere writes the numbered lines escaped but renders the same`, () => {
      const blocks = parseBlocks(f.text);
      const s = serializeBlocks([...blocks, { t: "ul", items: [[r("extra")]] }]);
      expect(s.startsWith("::rt2\n")).toBe(true);
      const back = parseBlocks(s);
      expect(back.slice(0, blocks.length)).toEqual(blocks);
      expect(stripRichText(s).startsWith(stripRichText(f.text))).toBe(true);
    });
  }
});

describe("seeded random documents", () => {
  function prng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }
  const WORDS = ["a", "bc", "x*y", "un", "able", "\\", "_", "[k]", "\u20B9", "\uD83D\uDE00", "\u65E5", " ", "  ", "-", "1.", "::", "(p)"];
  it("500 random documents satisfy the contract", () => {
    const rand = prng(12345);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
    for (let n = 0; n < 500; n++) {
      const blocks: Block[] = [];
      const nb = 1 + Math.floor(rand() * 4);
      for (let b = 0; b < nb; b++) {
        const runsOf = () => {
          const runs: Run[] = [];
          const nr = Math.floor(rand() * 5);
          for (let k = 0; k < nr; k++) {
            const m: Partial<Run> = {};
            if (rand() < 0.3) m.bold = true;
            if (rand() < 0.3) m.italic = true;
            if (rand() < 0.2) m.underline = true;
            if (rand() < 0.15) m.href = "https://example.com/a";
            runs.push(r(pick(WORDS) + (rand() < 0.5 ? pick(WORDS) : ""), m));
          }
          return runs;
        };
        const kind = rand();
        if (kind < 0.6) blocks.push(p(runsOf(), pick(["left", "left", "center", "right"] as const)));
        else blocks.push({ t: rand() < 0.5 ? "ul" : "ol", items: [runsOf(), runsOf()] });
      }
      const s = serializeBlocks(blocks);
      expect(canon(parseBlocks(s)), JSON.stringify(s)).toEqual(canon(blocks));
      expect(serializeBlocks(parseBlocks(s))).toBe(s);
    }
  });
});
