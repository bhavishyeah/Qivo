/**
 * Restricted inline markup stored inside plain string fields (question label/description,
 * form description, text blocks):  **bold**  *italic*  __underline__  [text](https://url)
 * with backslash escapes \* \_ \[ \]. Pure and dependency free; never throws.
 *
 * KEEP IN SYNC with apps/api/src/utils/stripRichText.ts (same state machine, shared vectors in
 * test-vectors/richText.json).
 */

export type RichToken =
  | { type: "text"; text: string }
  | { type: "bold" | "italic" | "underline"; children: RichToken[] }
  | { type: "link"; href: string; children: RichToken[] };

type Item =
  | { k: "token"; token: RichToken }
  | { k: "delim"; ch: "*" | "_"; len: number; raw: string; open: boolean; close: boolean };

type Frame = { delim: Extract<Item, { k: "delim" }> | null; children: RichToken[] };

const ESCAPABLE = "*_[]";
const MAX_URL = 2048;
const MAX_PAREN_DEPTH = 3;

function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && /\s/.test(ch);
}

function isAlnum(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

/** The first code point at or before `index` direction-wise (so "₹" or CJK count as one char). */
function charBefore(text: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const cp = Array.from(text.slice(Math.max(0, index - 2), index));
  return cp[cp.length - 1];
}

function charAt(text: string, index: number): string | undefined {
  if (index >= text.length) return undefined;
  return Array.from(text.slice(index, index + 2))[0];
}

function hasSpaceOrControl(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code <= 0x20 || code === 0x7f || /\s/.test(ch)) return true;
  }
  return false;
}

function pushText(list: RichToken[], text: string): void {
  if (!text) return;
  const last = list[list.length - 1];
  if (last && last.type === "text") last.text += text;
  else list.push({ type: "text", text });
}

/** http(s) with a host, or mailto. Returns the trimmed URL, else null. */
export function allowedUrl(raw: string): string | null {
  const url = raw.trim();
  if (!url || url.length > MAX_URL || hasSpaceOrControl(url)) return null;
  if (!/^(https?:|mailto:)/i.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!["http:", "https:", "mailto:"].includes(parsed.protocol)) return null;
  if (parsed.protocol !== "mailto:" && !parsed.hostname) return null;
  return url;
}

/** Try to read `[text](url)` at `start` (src[start] === "["). */
function readLink(src: string, start: number, v2 = false): { end: number; text: string; href: string } | null {
  let j = start + 1;
  for (; j < src.length; j++) {
    const c = src[j]!;
    if (c === "\\" && (ESCAPABLE.includes(src[j + 1] ?? "") || (v2 && (src[j + 1] === "\\" || src[j + 1] === "^")))) {
      j++;
      continue;
    }
    if (c === "[") return null;
    if (c === "]") break;
  }
  if (j >= src.length || src[j + 1] !== "(") return null;
  const text = src.slice(start + 1, j);
  if (!text.trim()) return null;
  let k = j + 2;
  let depth = 1;
  for (; k < src.length && depth > 0; k++) {
    const c = src[k]!;
    if (hasSpaceOrControl(c)) return null;
    if (c === "(") {
      depth++;
      if (depth > MAX_PAREN_DEPTH) return null;
    } else if (c === ")") depth--;
    if (k - (j + 2) > MAX_URL) return null;
  }
  if (depth !== 0) return null;
  const href = allowedUrl(src.slice(j + 2, k - 1));
  return href ? { end: k, text, href } : null;
}

function scan(src: string, allowLinks: boolean, v2 = false): Item[] {
  const items: Item[] = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      items.push({ k: "token", token: { type: "text", text: buf } });
      buf = "";
    }
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (v2 && c === "\\" && src[i + 1] === "\\") {
      buf += "\\";
      i += 2;
      continue;
    }
    if (v2 && c === "\\" && src[i + 1] === "^") {
      // Invisible mark-boundary separator (counts as punctuation for delimiter flanking).
      i += 2;
      continue;
    }
    if (c === "\\" && ESCAPABLE.includes(src[i + 1] ?? "")) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (c === "*" || c === "_") {
      let n = 1;
      while (src[i + n] === c) n++;
      const valid = c === "*" ? n >= 1 && n <= 3 : n === 2;
      if (!valid) {
        buf += src.slice(i, i + n);
        i += n;
        continue;
      }
      const prev = charBefore(src, i);
      const next = charAt(src, i + n);
      const open = next !== undefined && !isSpace(next) && !isAlnum(prev);
      const close = prev !== undefined && !isSpace(prev) && !isAlnum(next);
      flush();
      items.push({ k: "delim", ch: c, len: n, raw: src.slice(i, i + n), open, close });
      i += n;
      continue;
    }
    if (c === "[" && allowLinks) {
      const link = readLink(src, i, v2);
      if (link) {
        flush();
        items.push({
          k: "token",
          token: { type: "link", href: link.href, children: parseInner(link.text, v2) },
        });
        i = link.end;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return items;
}

function plainOf(tokens: RichToken[]): string {
  let out = "";
  for (const t of tokens) out += t.type === "text" ? t.text : plainOf(t.children);
  return out;
}

function spill(frame: Frame, parent: Frame): void {
  if (frame.delim) pushText(parent.children, frame.delim.raw);
  for (const t of frame.children) {
    if (t.type === "text") pushText(parent.children, t.text);
    else parent.children.push(t);
  }
}

function wrap(delim: { ch: "*" | "_"; len: number }, children: RichToken[]): RichToken {
  if (delim.ch === "_") return { type: "underline", children };
  if (delim.len === 1) return { type: "italic", children };
  if (delim.len === 2) return { type: "bold", children };
  return { type: "bold", children: [{ type: "italic", children }] };
}

function resolve(items: Item[]): RichToken[] {
  const stack: Frame[] = [{ delim: null, children: [] }];
  const top = () => stack[stack.length - 1]!;
  for (const item of items) {
    if (item.k === "token") {
      if (item.token.type === "text") pushText(top().children, item.token.text);
      else top().children.push(item.token);
      continue;
    }
    let matched = -1;
    if (item.close) {
      for (let d = stack.length - 1; d >= 1; d--) {
        const f = stack[d]!;
        if (f.delim!.ch === item.ch && f.delim!.len === item.len) {
          matched = d;
          break;
        }
      }
    }
    if (matched > 0) {
      while (stack.length - 1 > matched) {
        const f = stack.pop()!;
        spill(f, top());
      }
      const frame = stack.pop()!;
      const plain = plainOf(frame.children);
      if (!plain.trim() || plain.includes("\n\n")) {
        // Empty content or a blank line inside: not formatting.
        pushText(top().children, frame.delim!.raw);
        for (const t of frame.children) {
          if (t.type === "text") pushText(top().children, t.text);
          else top().children.push(t);
        }
        pushText(top().children, item.raw);
      } else {
        top().children.push(wrap(frame.delim!, frame.children));
      }
    } else if (item.open) {
      stack.push({ delim: item, children: [] });
    } else {
      pushText(top().children, item.raw);
    }
  }
  while (stack.length > 1) {
    const f = stack.pop()!;
    spill(f, top());
  }
  return stack[0]!.children;
}

function parseInner(text: string, v2 = false): RichToken[] {
  return resolve(scan(text, false, v2));
}

function needsParse(text: string): boolean {
  return /[*_[\\]/.test(text);
}

/**
 * Parse stored inline text into tokens. Text without any marker character is a single text token.
 * `v2` turns on the v2 inline additions (`\\` literal backslash, `\^` invisible separator); the
 * caller passes the body of a v2 string (header and line syntax already removed).
 */
export function parseRichText(text: string, v2 = false): RichToken[] {
  if (!text) return [];
  if (!needsParse(text)) return [{ type: "text", text }];
  return resolve(scan(text, true, v2));
}

/** First line of a v2 string. Everything without it is legacy and parsed exactly as before. */
export const V2_HEADER = "::rt2\n";

export function isV2(text: string): boolean {
  return text.startsWith(V2_HEADER);
}

export type Align = "left" | "center" | "right";
export type V2Line = { kind: "p" | "ul" | "ol"; align: Align; text: string };

/** Classify one line of a v2 string body (see design-richtext.md, line grammar). */
export function classifyV2Line(line: string): V2Line {
  const aligned = /^::(center|right)(?: (.*))?$/.exec(line);
  if (aligned) return { kind: "p", align: aligned[1] as Align, text: aligned[2] ?? "" };
  if (/^\\[-0-9:]/.test(line)) return { kind: "p", align: "left", text: line.slice(1) };
  const bullet = /^-(?: (.*))?$/.exec(line);
  if (bullet) return { kind: "ul", align: "left", text: bullet[1] ?? "" };
  const ordered = /^\d{1,9}\.(?: (.*))?$/.exec(line);
  if (ordered) return { kind: "ol", align: "left", text: ordered[1] ?? "" };
  return { kind: "p", align: "left", text: line };
}

/** The lines of a v2 string (header dropped), one block line each. */
export function readV2Lines(text: string): V2Line[] {
  const body = isV2(text) ? text.slice(V2_HEADER.length) : text;
  return body.split("\n").map(classifyV2Line);
}

function stripLegacy(text: string): string {
  if (!text || !needsParse(text)) return text;
  return plainOf(resolve(scan(text, true)));
}

/**
 * Plain text of a rich string with block structure: list items become "• item" / "1. item"
 * (renumbered), alignment directives vanish, one newline per block. Legacy strings are
 * returned exactly as stripRichText(legacy) does.
 */
export function stripRichBlocks(text: string): string {
  if (!text || !isV2(text)) return stripLegacy(text);
  const out: string[] = [];
  let n = 0;
  let prev: V2Line["kind"] | null = null;
  for (const line of readV2Lines(text)) {
    const plain = plainOf(parseRichText(line.text, true));
    if (line.kind === "ol") {
      n = prev === "ol" ? n + 1 : 1;
      out.push(`${n}. ${plain}`);
    } else if (line.kind === "ul") out.push(`\u2022 ${plain}`);
    else out.push(plain);
    prev = line.kind;
  }
  return out.join("\n");
}

/** Plain text of a rich string: markers removed, escapes undone, links reduced to their text. */
export function stripRichText(text: string): string {
  if (!text) return text;
  return isV2(text) ? stripRichBlocks(text) : stripLegacy(text);
}

/** Escape characters that would otherwise read as markup. */
export function escapeRichText(text: string): string {
  return text.replace(/[*_[\]]/g, (c) => `\\${c}`);
}

/** True when the text contains any formatting or link markup. */
export function hasRichMarkup(text: string): boolean {
  return parseRichText(text).some((t) => t.type !== "text");
}

/**
 * (Web only.) "example.com" gets https://, "a@b.co" gets mailto:. Null when the result is not an
 * allowed link or would not read back as one link (for example unbalanced parentheses).
 */
export function normalizeLinkUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let url = raw;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    url = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(raw) ? `mailto:${raw}` : `https://${raw.replace(/^\/+/, "")}`;
  }
  const allowed = allowedUrl(url);
  if (!allowed) return null;
  const probe = parseRichText(`[x](${allowed})`);
  return probe.length === 1 && probe[0]!.type === "link" ? allowed : null;
}
