/**
 * Restricted inline markup stored inside plain string fields (question label/description,
 * form description, text blocks):  **bold**  *italic*  __underline__  [text](https://url)
 * with backslash escapes \* \_ \[ \]. Pure and dependency free; never throws.
 *
 * KEEP IN SYNC with apps/web/src/lib/richText.ts (line-for-line port; shared vectors in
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
function readLink(src: string, start: number): { end: number; text: string; href: string } | null {
  let j = start + 1;
  for (; j < src.length; j++) {
    const c = src[j]!;
    if (c === "\\" && ESCAPABLE.includes(src[j + 1] ?? "")) {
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

function scan(src: string, allowLinks: boolean): Item[] {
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
      const link = readLink(src, i);
      if (link) {
        flush();
        items.push({
          k: "token",
          token: { type: "link", href: link.href, children: parseInner(link.text) },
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

function parseInner(text: string): RichToken[] {
  return resolve(scan(text, false));
}

function needsParse(text: string): boolean {
  return /[*_[\\]/.test(text);
}

/** Parse stored text into tokens. Text without any marker character is a single text token. */
export function parseRichText(text: string): RichToken[] {
  if (!text) return [];
  if (!needsParse(text)) return [{ type: "text", text }];
  return resolve(scan(text, true));
}

/** Plain text of a rich string: markers removed, escapes undone, links reduced to their text. */
export function stripRichText(text: string): string {
  if (!text || !needsParse(text)) return text;
  return plainOf(resolve(scan(text, true)));
}

/** Escape characters that would otherwise read as markup. */
export function escapeRichText(text: string): string {
  return text.replace(/[*_[\]]/g, (c) => `\\${c}`);
}

/** True when the text contains any formatting or link markup. */
export function hasRichMarkup(text: string): boolean {
  return parseRichText(text).some((t) => t.type !== "text");
}

/** Plain question label for emails, webhooks and errors: an empty (draft) label reads "Untitled question". */
export function plainQuestionLabel(label: string | null | undefined): string {
  return stripRichText(label ?? '').trim() || 'Untitled question';
}
