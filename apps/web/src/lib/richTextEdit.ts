/**
 * Pure editing helpers for the rich text toolbar. They work on the raw marker string and a
 * selection ({ value, start, end }) and return a new state. Fields stay plain inputs.
 *
 * Every transform is checked: when the result would change the visible text (for example two
 * marker runs that cannot be told apart), the original state is returned unchanged.
 */
import { allowedUrl, escapeRichText, parseRichText, stripRichText, type RichToken } from "./richText";

export type EditState = { value: string; start: number; end: number };
export type MarkKind = "bold" | "italic" | "underline";
export type ActiveMarkers = Record<MarkKind, boolean>;

const MARK: Record<MarkKind, string> = { bold: "**", italic: "*", underline: "__" };
const SENTINEL = "\uE000";

function ordered(state: EditState): EditState {
  const a = Math.max(0, Math.min(state.start, state.end, state.value.length));
  const b = Math.max(0, Math.min(Math.max(state.start, state.end), state.value.length));
  return { value: state.value, start: a, end: b };
}

/** Leading and trailing whitespace of the selection stays outside the markers. */
export function trimSelection(state: EditState): EditState {
  const s0 = ordered(state);
  let { start, end } = s0;
  while (start < end && /\s/.test(s0.value[start]!)) start++;
  while (end > start && /\s/.test(s0.value[end - 1]!)) end--;
  if (start === end) return { value: s0.value, start: s0.start, end: s0.start };
  return { value: s0.value, start, end };
}

function serialize(tokens: RichToken[], drop: { kind?: MarkKind; link?: boolean }): string {
  let out = "";
  for (const t of tokens) {
    if (t.type === "text") out += escapeRichText(t.text);
    else {
      const inner = serialize(t.children, drop);
      if (t.type === "link") out += drop.link ? inner : `[${inner}](${t.href})`;
      else if (t.type === drop.kind) out += inner;
      else out += `${MARK[t.type]}${inner}${MARK[t.type]}`;
    }
  }
  return out;
}

function kindsAtSentinel(tokens: RichToken[], kinds: Set<MarkKind>): boolean {
  for (const t of tokens) {
    if (t.type === "text") {
      if (t.text.includes(SENTINEL)) return true;
    } else {
      const added = t.type !== "link" ? t.type : null;
      if (added) kinds.add(added);
      if (kindsAtSentinel(t.children, kinds)) return true;
      if (added) kinds.delete(added);
    }
  }
  return false;
}

/** Which formats apply at the start of the selection (or at the caret). */
export function activeMarkers(state: EditState): ActiveMarkers {
  const { value, start } = trimSelection(state);
  const marked = value.slice(0, start) + SENTINEL + value.slice(start);
  const kinds = new Set<MarkKind>();
  const caretIn = (kind: MarkKind) => {
    const m = MARK[kind];
    return value.slice(start - m.length, start) === m && value.slice(start, start + m.length) === m;
  };
  const found = kindsAtSentinel(parseRichText(marked), kinds);
  const empty = state.start === state.end;
  // An empty pair at the caret (**|**) is not parsed as formatting yet; show it as active.
  return {
    bold: (found && kinds.has("bold")) || (empty && caretIn("bold")),
    italic: found && kinds.has("italic"),
    underline: (found && kinds.has("underline")) || (empty && caretIn("underline")),
  };
}
function runBefore(value: string, index: number, ch: string): number {
  let n = 0;
  while (index - n - 1 >= 0 && value[index - n - 1] === ch) n++;
  return n;
}

function runAfter(value: string, index: number, ch: string): number {
  let n = 0;
  while (value[index + n] === ch) n++;
  return n;
}

function kindActiveForRuns(kind: MarkKind, k: number): boolean {
  if (kind === "underline") return k >= 2;
  if (kind === "bold") return k >= 2;
  return k === 1 || k === 3;
}

function wrapKeepSpace(text: string, m: string): string {
  const lead = /^\s*/.exec(text)![0];
  const trail = /\s*$/.exec(text.slice(lead.length))![0];
  const core = text.slice(lead.length, text.length - trail.length);
  return core ? `${lead}${m}${core}${m}${trail}` : text;
}

function verified(before: EditState, after: EditState): EditState {
  return stripRichText(before.value) === stripRichText(after.value) ? after : before;
}

/** Toggle bold, italic or underline on the selection (or insert an empty pair at the caret). */
export function toggleMarker(state: EditState, kind: MarkKind): EditState {
  const original = ordered(state);
  const m = MARK[kind];
  const ch = m[0]!;
  const { value } = original;
  const sel = trimSelection(original);
  const { start: s, end: e } = sel;

  // No selection: an empty pair at the caret, or remove the pair the caret sits in.
  if (s === e) {
    const c = original.start === original.end ? original.start : s;
    if (value.slice(c - m.length, c) === m && value.slice(c, c + m.length) === m) {
      const next = value.slice(0, c - m.length) + value.slice(c + m.length);
      return { value: next, start: c - m.length, end: c - m.length };
    }
    return { value: value.slice(0, c) + m + m + value.slice(c), start: c + m.length, end: c + m.length };
  }

  // Selection already wrapped just outside it.
  const a = runBefore(value, s, ch);
  const b = runAfter(value, e, ch);
  if (kindActiveForRuns(kind, Math.min(a, b, 3)) && a >= m.length && b >= m.length) {
    const next = value.slice(0, s - m.length) + value.slice(s, e) + value.slice(e + m.length);
    return verified(original, { value: next, start: s - m.length, end: e - m.length });
  }

  // Selection includes its own markers.
  const t = value.slice(s, e);
  const la = runAfter(t, 0, ch);
  const lb = runBefore(t, t.length, ch);
  if (t.length > 2 * m.length && kindActiveForRuns(kind, Math.min(la, lb, 3)) && la >= m.length && lb >= m.length) {
    const inner = t.slice(m.length, t.length - m.length);
    return verified(original, { value: value.slice(0, s) + inner + value.slice(e), start: s, end: s + inner.length });
  }

  // Selection sits inside a span of this kind: split the span around it.
  if (activeMarkers({ value, start: s, end: e })[kind]) {
    const o = value.lastIndexOf(m, s - m.length);
    const c = value.indexOf(m, e);
    if (o >= 0 && c >= 0) {
      const x = value.slice(o + m.length, s);
      const y = value.slice(e, c);
      const mid = value.slice(s, e);
      const left = value.slice(0, o) + wrapKeepSpace(x, m);
      const next = left + mid + wrapKeepSpace(y, m) + value.slice(c + m.length);
      const out: EditState = { value: next, start: left.length, end: left.length + mid.length };
      const ok = !activeMarkers(out)[kind];
      return ok ? verified(original, out) : original;
    }
    return original;
  }

  // Wrap. Existing markup of this kind inside the selection is folded in; literals are escaped.
  const body = serialize(parseRichText(t), { kind });
  const next = value.slice(0, s) + m + body + m + value.slice(e);
  return verified(original, { value: next, start: s + m.length, end: s + m.length + body.length });
}

/** "example.com" gets https://, "a@b.co" gets mailto:. Null when the result is not an allowed link. */
export function normalizeLinkUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  let url = raw;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    url = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(raw) ? `mailto:${raw}` : `https://${raw.replace(/^\/+/, "")}`;
  }
  const allowed = allowedUrl(url);
  if (!allowed) return null;
  // The markdown must read back as one link (rejects unbalanced parentheses).
  const probe = parseRichText(`[x](${allowed})`);
  return probe.length === 1 && probe[0]!.type === "link" ? allowed : null;
}

/** Turn the selection into a link (or insert [url](url) when nothing is selected). Null for a bad URL. */
export function applyLink(state: EditState, urlInput: string): EditState | null {
  const url = normalizeLinkUrl(urlInput);
  if (!url) return null;
  const original = ordered(state);
  const { value } = original;
  const { start: s, end: e } = trimSelection(original);
  if (s === e) {
    const c = original.start === original.end ? original.start : s;
    const md = `[${escapeRichText(url)}](${url})`;
    const pos = c + md.length;
    return { value: value.slice(0, c) + md + value.slice(c), start: pos, end: pos };
  }
  const text = serialize(parseRichText(value.slice(s, e)), { link: true });
  const md = `[${text}](${url})`;
  const pos = s + md.length;
  return verified(original, { value: value.slice(0, s) + md + value.slice(e), start: pos, end: pos });
}

/** Remove all markers in the selection (the whole field when nothing is selected) and unescape. */
export function clearFormatting(state: EditState): EditState {
  const original = ordered(state);
  const { value } = original;
  if (original.start === original.end) {
    const plain = stripRichText(value);
    return { value: plain, start: plain.length, end: plain.length };
  }
  let s = original.start;
  let e = original.end;
  const plain = stripRichText(value.slice(s, e));
  let before = value.slice(0, s);
  let after = value.slice(e);
  // Also drop markers that wrap the selection from outside.
  for (let i = 0; i < 6; i++) {
    const star = Math.min(runBefore(before, before.length, "*"), runAfter(after, 0, "*"));
    if (star > 0) {
      before = before.slice(0, before.length - star);
      after = after.slice(star);
      continue;
    }
    const under = Math.min(runBefore(before, before.length, "_"), runAfter(after, 0, "_"));
    if (under >= 2) {
      before = before.slice(0, before.length - 2);
      after = after.slice(2);
      continue;
    }
    break;
  }
  s = before.length;
  e = s + plain.length;
  return { value: before + plain + after, start: s, end: e };
}
