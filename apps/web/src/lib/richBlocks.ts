/**
 * Neutral block model for rich text (paragraphs with alignment, bullet and numbered lists)
 * and its lossless conversion to and from the stored string. Pure TypeScript: no DOM, no
 * ProseMirror. Legacy strings (no `::rt2` header) are read exactly like the legacy inline
 * parser reads them; v2 strings add line syntax (see lib/richText.ts `classifyV2Line`).
 *
 * The writer is "minimal v2": a document with only left-aligned plain paragraphs is written as a
 * legacy string whenever that reads back identically; otherwise it is written with the header.
 */
import {
  isV2,
  parseRichText,
  readV2Lines,
  stripRichBlocks,
  V2_HEADER,
  type Align,
  type RichToken,
} from "./richText";

export type Run = { text: string; bold?: true; italic?: true; underline?: true; href?: string };
export type Block =
  | { t: "p"; align: Align; runs: Run[] }
  | { t: "ul" | "ol"; items: Run[][] };
export type Variant = "inline" | "block";

type Marks = { bold?: true; italic?: true; underline?: true; href?: string };
type Mark = "link" | "bold" | "italic" | "underline";

const KINDS: Mark[] = ["link", "bold", "italic", "underline"];

function has(run: Run, mark: Mark): boolean {
  return mark === "link" ? run.href !== undefined : run[mark] === true;
}

function sameMarks(a: Run, b: Run): boolean {
  return a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.href === b.href;
}

function mkRun(text: string, marks: Marks): Run {
  const run: Run = { text };
  if (marks.bold) run.bold = true;
  if (marks.italic) run.italic = true;
  if (marks.underline) run.underline = true;
  if (marks.href !== undefined) run.href = marks.href;
  return run;
}

/** Flatten a token tree into runs (marks inherited down the tree). */
export function tokensToRuns(tokens: RichToken[], marks: Marks = {}): Run[] {
  const out: Run[] = [];
  for (const t of tokens) {
    if (t.type === "text") {
      if (t.text) out.push(mkRun(t.text, marks));
    } else if (t.type === "link") out.push(...tokensToRuns(t.children, { ...marks, href: t.href }));
    else out.push(...tokensToRuns(t.children, { ...marks, [t.type]: true }));
  }
  return out;
}

const NEST: Mark[] = ["link", "bold", "italic", "underline"];

/** Rebuild a nested token tree (link > bold > italic > underline) from runs, for rendering. */
export function runsToTokens(runs: Run[], level = 0): RichToken[] {
  if (level >= NEST.length) return runs.map((r) => ({ type: "text", text: r.text }));
  const mark = NEST[level]!;
  const keyOf = (r: Run) => (mark === "link" ? r.href : has(r, mark) ? "1" : undefined);
  const out: RichToken[] = [];
  let i = 0;
  while (i < runs.length) {
    const key = keyOf(runs[i]!);
    let j = i + 1;
    while (j < runs.length && keyOf(runs[j]!) === key) j++;
    const group = runs.slice(i, j);
    const children = runsToTokens(group, level + 1);
    if (key === undefined) out.push(...children);
    else if (mark === "link") out.push({ type: "link", href: key, children });
    else out.push({ type: mark, children });
    i = j;
  }
  return out;
}

function splitLines(runs: Run[]): Run[][] {
  const lines: Run[][] = [[]];
  for (const run of runs) {
    const parts = run.text.split("\n");
    parts.forEach((part, idx) => {
      if (idx > 0) lines.push([]);
      if (part) lines[lines.length - 1]!.push({ ...run, text: part });
    });
  }
  return lines;
}

function normRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (last && sameMarks(last, r)) last.text += r.text;
    else out.push(mkRun(r.text, r));
  }
  return out;
}

/** Merge adjacent equal runs, drop empty runs, merge adjacent lists of the same type. */
export function norm(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.t === "p") {
      out.push({ t: "p", align: b.align, runs: normRuns(b.runs) });
      continue;
    }
    const items = b.items.map(normRuns);
    const last = out[out.length - 1];
    if (last && last.t === b.t) last.items.push(...items);
    else out.push({ t: b.t, items });
  }
  return out;
}

function plainRun(text: string, href: string | undefined): Run {
  return href === undefined ? { text } : { text, href };
}

/** Whitespace at the edge of a bold/italic/underline run moves outside the delimiters. */
function prepRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const run of runs) {
    const r: Run = run.href === undefined ? run : { ...run, href: hrefForLink(run.href) };
    if (!(r.bold || r.italic || r.underline)) {
      out.push(r);
      continue;
    }
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.text)!;
    const lead = m[1]!;
    const core = m[2]!;
    const trail = m[3]!;
    if (!core) {
      out.push(plainRun(r.text, r.href));
      continue;
    }
    if (lead) out.push(plainRun(lead, r.href));
    out.push({ ...r, text: core });
    if (trail) out.push(plainRun(trail, r.href));
  }
  // A link whose whole text is whitespace cannot be written as [text](url): it becomes plain text.
  const merged = normRuns(out);
  for (let i = 0; i < merged.length; ) {
    const href = merged[i]!.href;
    let j = i;
    let text = "";
    while (j < merged.length && merged[j]!.href === href) text += merged[j++]!.text;
    if (href !== undefined && !text.trim()) for (let k = i; k < j; k++) delete merged[k]!.href;
    i = j;
  }
  return normRuns(merged);
}

/** Canonical form that the serializer reproduces exactly (norm plus edge-whitespace rule). */
export function canon(blocks: Block[]): Block[] {
  return norm(blocks).map((b): Block =>
    b.t === "p"
      ? { t: "p", align: b.align, runs: prepRuns(b.runs) }
      : { t: b.t, items: b.items.map(prepRuns) },
  );
}

function sameBlocks(a: Block[], b: Block[]): boolean {
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/** Collapse any block list into one paragraph (single-line fields such as question labels). */
function collapseInline(blocks: Block[]): Block[] {
  const runs: Run[] = [];
  const add = (r: Run[]) => {
    if (runs.length > 0 && r.length > 0) runs.push({ text: " " });
    runs.push(...r);
  };
  for (const b of norm(blocks)) {
    if (b.t === "p") add(b.runs);
    else for (const item of b.items) add(item);
  }
  return [{ t: "p", align: "left", runs: normRuns(runs) }];
}

/** Stored string to blocks. Cannot throw. */
export function parseBlocks(text: string, variant: Variant = "block"): Block[] {
  let blocks: Block[];
  if (isV2(text)) {
    blocks = [];
    for (const line of readV2Lines(text)) {
      const runs = tokensToRuns(parseRichText(line.text, true));
      if (line.kind === "p") blocks.push({ t: "p", align: line.align, runs });
      else {
        const last = blocks[blocks.length - 1];
        if (last && last.t === line.kind) last.items.push(runs);
        else blocks.push({ t: line.kind, items: [runs] });
      }
    }
  } else {
    // Legacy: the whole string goes through the legacy inline parser, then the token tree is
    // cut at each newline (marks are duplicated onto each line), so the editor shows what the
    // display shows.
    blocks = splitLines(tokensToRuns(parseRichText(text))).map((runs) => ({ t: "p", align: "left", runs }));
  }
  return variant === "inline" ? collapseInline(blocks) : norm(blocks);
}

// ---------------------------------------------------------------------------------------------
// Serialization

function escapeText(text: string, v2: boolean): string {
  let s = v2 ? text.replace(/\\/g, "\\\\") : text;
  s = s.replace(/[*_[\]]/g, (c) => `\\${c}`);
  return s;
}

function isLetterOrNumber(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

function lastChar(text: string): string | undefined {
  return Array.from(text).pop();
}

function firstChar(text: string): string | undefined {
  return Array.from(text)[0];
}

/** Parentheses that would not read back as one link are percent-encoded; others stay as they are. */
function hrefForLink(href: string): string {
  let depth = 0;
  let max = 0;
  let ok = true;
  for (const c of href) {
    if (c === "(") {
      depth++;
      max = Math.max(max, depth);
    } else if (c === ")") {
      depth--;
      if (depth < 0) ok = false;
    }
  }
  if (depth !== 0 || !ok || max >= 3) return href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  return href;
}

type Ev =
  | { k: "open" | "close"; mark: Mark; id: number; href?: string }
  | { k: "text"; text: string };
type Tok = { k: "d"; str: string; family: string; role: "open" | "close" } | { k: "t"; text: string };

function delimOf(ev: Extract<Ev, { k: "open" | "close" }>): Tok {
  const role = ev.k;
  switch (ev.mark) {
    case "bold":
      return { k: "d", str: "**", family: "*", role };
    case "italic":
      return { k: "d", str: "*", family: "*", role };
    case "underline":
      return { k: "d", str: "__", family: "_", role };
    case "link":
      return role === "open"
        ? { k: "d", str: "[", family: "[", role }
        : { k: "d", str: `](${hrefForLink(ev.href ?? "")})`, family: "]", role };
  }
}

/** Serialize the inline runs of one paragraph or list item. */
function serializeRuns(runsIn: Run[], v2: boolean): string {
  const runs = prepRuns(runsIn);
  const n = runs.length;
  // segment end per mark and run index (last run of the contiguous stretch)
  const segEnd: Record<Mark, number[]> = { link: [], bold: [], italic: [], underline: [] };
  for (const mark of KINDS) {
    for (let i = n - 1; i >= 0; i--) {
      const r = runs[i]!;
      if (!has(r, mark)) segEnd[mark][i] = -1;
      else {
        const next = runs[i + 1];
        const cont = next && has(next, mark) && (mark !== "link" || next.href === r.href);
        segEnd[mark][i] = cont ? segEnd[mark][i + 1]! : i;
      }
    }
  }

  const events: Ev[] = [];
  const stack: { mark: Mark; id: number; href?: string }[] = [];
  let nextId = 0;
  const closeTop = () => {
    const top = stack.pop()!;
    events.push({ k: "close", mark: top.mark, id: top.id, href: top.href });
  };
  for (let i = 0; i < n; i++) {
    const r = runs[i]!;
    let j = 0;
    while (
      j < stack.length &&
      has(r, stack[j]!.mark) &&
      (stack[j]!.mark !== "link" || stack[j]!.href === r.href)
    )
      j++;
    while (stack.length > j) closeTop();
    const opening = KINDS.filter((m) => has(r, m) && !stack.some((s) => s.mark === m));
    opening.sort((a, b) => segEnd[b][i]! - segEnd[a][i]! || KINDS.indexOf(a) - KINDS.indexOf(b));
    for (const mark of opening) {
      const entry = { mark, id: nextId++, href: mark === "link" ? r.href : undefined };
      stack.push(entry);
      events.push({ k: "open", mark, id: entry.id, href: entry.href });
    }
    events.push({ k: "text", text: r.text });
  }
  while (stack.length > 0) closeTop();

  // Index of each instance's close event, to find bold+italic pairs that can share `***`.
  const closeAt = new Map<number, number>();
  events.forEach((e, idx) => {
    if (e.k === "close") closeAt.set(e.id, idx);
  });
  return assemble(events, v2, closeAt);
}

/** Final assembly. Kept separate so the pair detection above stays readable. */
function assemble(events: Ev[], v2: boolean, closeAt: Map<number, number>): string {
  const toks: Tok[] = [];
  const skip = new Set<number>();
  const mergedClose = new Set<number>();
  for (let idx = 0; idx < events.length; idx++) {
    if (skip.has(idx)) continue;
    const ev = events[idx]!;
    if (ev.k === "text") {
      toks.push({ k: "t", text: ev.text });
      continue;
    }
    if (ev.k === "open") {
      const nxt = events[idx + 1];
      if (
        nxt &&
        nxt.k === "open" &&
        (ev.mark === "bold" || ev.mark === "italic") &&
        (nxt.mark === "bold" || nxt.mark === "italic") &&
        nxt.mark !== ev.mark &&
        closeAt.get(nxt.id)! + 1 === closeAt.get(ev.id)!
      ) {
        toks.push({ k: "d", str: "***", family: "*", role: "open" });
        skip.add(idx + 1);
        mergedClose.add(closeAt.get(nxt.id)!);
        skip.add(closeAt.get(ev.id)!);
        continue;
      }
    } else if (mergedClose.has(idx)) {
      toks.push({ k: "d", str: "***", family: "*", role: "close" });
      continue;
    }
    toks.push(delimOf(ev));
  }

  let out = "";
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i]!;
    if (tok.k === "t") {
      out += escapeText(tok.text, v2);
      continue;
    }
    if (v2 && (tok.family === "*" || tok.family === "_")) {
      const prev = toks[i - 1];
      if (prev && prev.k === "d" && prev.family === tok.family) out += "\\^";
      else if (tok.role === "open" && prev && prev.k === "t" && isLetterOrNumber(lastChar(prev.text))) out += "\\^";
    }
    out += tok.str;
    if (v2 && tok.role === "close" && (tok.family === "*" || tok.family === "_")) {
      const next = toks[i + 1];
      if (next && next.k === "t" && isLetterOrNumber(firstChar(next.text))) out += "\\^";
    }
  }
  return out;
}

function lineNeedsEscape(s: string): boolean {
  return /^(-(?: |$)|\d{1,9}\.(?: |$)|::)/.test(s);
}

function serializeLegacy(blocks: Block[]): string {
  return blocks.map((b) => (b.t === "p" ? serializeRuns(b.runs, false) : "")).join("\n");
}

function serializeV2(blocks: Block[]): string {
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.t === "p") {
      const s = serializeRuns(b.runs, true);
      if (b.align !== "left") lines.push(s ? `::${b.align} ${s}` : `::${b.align}`);
      else lines.push(lineNeedsEscape(s) ? `\\${s}` : s);
    } else {
      b.items.forEach((item, idx) => {
        const s = serializeRuns(item, true);
        const marker = b.t === "ul" ? "-" : `${idx + 1}.`;
        lines.push(s ? `${marker} ${s}` : marker);
      });
    }
  }
  return V2_HEADER + lines.join("\n");
}

function stripMarks(blocks: Block[]): Block[] {
  const plain = (runs: Run[]): Run[] => [{ text: runs.map((r) => r.text).join("") }];
  return norm(blocks).map((b): Block =>
    b.t === "p" ? { t: "p", align: b.align, runs: plain(b.runs) } : { t: b.t, items: b.items.map(plain) },
  );
}

let warned = false;

/**
 * Blocks to the stored string. Tries the legacy form first (only when nothing needs v2), then v2,
 * and keeps the first one that parses back to the same document. If neither does (a serializer
 * bug), the text is written without inline marks so it is never lost.
 */
export function serializeBlocks(blocks: Block[]): string {
  const target = canon(blocks);
  const needsV2 = target.some((b) => b.t !== "p" || b.align !== "left");
  const candidates: string[] = [];
  if (!needsV2) candidates.push(serializeLegacy(target));
  candidates.push(serializeV2(target));
  for (const c of candidates) {
    if (sameBlocks(parseBlocks(c), target)) return c;
  }
  if (!warned) {
    warned = true;
    console.warn("rich text serializer mismatch; writing without inline formatting");
  }
  const plain = stripMarks(target);
  return needsV2 ? serializeV2(plain) : serializeLegacy(plain);
}

/** Plain text of blocks (lists as bullet or numbered lines), same as stripRichBlocks on the string. */
export function blocksToPlain(blocks: Block[]): string {
  return stripRichBlocks(serializeBlocks(blocks));
}
