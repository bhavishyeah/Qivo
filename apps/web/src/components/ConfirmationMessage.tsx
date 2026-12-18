import type { ReactNode } from "react";
import { allowedUrl, isV2, parseRichText, type RichToken } from "../lib/richText";
import RichText from "./RichText";

const URL_RE = /https:\/\/[^\s<>"']+/g;
const TRAILING = /[.,;:!?)\]]+$/;

/** Splits plain text into text and https links. Anything else stays text. */
function autolink(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const raw = m[0].replace(TRAILING, "");
    const href = allowedUrl(raw);
    if (!href) continue;
    if (start > last) out.push(text.slice(last, start));
    out.push(
      <a key={`${keyBase}-${start}`} href={href} target="_blank" rel="noopener noreferrer">
        {raw}
      </a>,
    );
    last = start + raw.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function render(tokens: RichToken[], base: string): ReactNode[] {
  return tokens.map((t, i) => {
    const key = `${base}-${i}`;
    switch (t.type) {
      case "text":
        return <span key={key}>{autolink(t.text, key)}</span>;
      case "bold":
        return <strong key={key}>{render(t.children, key)}</strong>;
      case "italic":
        return <em key={key}>{render(t.children, key)}</em>;
      case "underline":
        return <u key={key}>{render(t.children, key)}</u>;
      case "link":
        if (!/^https:/i.test(t.href)) return <span key={key}>{render(t.children, key)}</span>;
        return (
          <a key={key} href={t.href} target="_blank" rel="noopener noreferrer">
            {render(t.children, key)}
          </a>
        );
    }
  });
}

/**
 * The owner's custom completion message. Same rich-text rules as descriptions, shown with
 * white-space: pre-wrap so newlines, repeated spaces and indentation stay exactly as typed.
 */
export default function ConfirmationMessage({ text }: { text: string }) {
  return (
    <div className="pf-message" data-testid="confirmation-message">
      {isV2(text) ? <RichText text={text} block /> : render(parseRichText(text), "m")}
    </div>
  );
}
