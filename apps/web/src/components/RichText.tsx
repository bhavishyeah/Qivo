import type { ReactNode } from "react";
import { isV2, parseRichText, type RichToken } from "../lib/richText";
import { parseBlocks, runsToTokens } from "../lib/richBlocks";

function render(tokens: RichToken[], transform?: (s: string) => string): ReactNode[] {
  return tokens.map((t, i) => {
    switch (t.type) {
      case "text":
        return transform ? transform(t.text) : t.text;
      case "bold":
        return <strong key={i}>{render(t.children, transform)}</strong>;
      case "italic":
        return <em key={i}>{render(t.children, transform)}</em>;
      case "underline":
        return <u key={i}>{render(t.children, transform)}</u>;
      case "link":
        return (
          <a
            key={i}
            href={t.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={(e) => e.stopPropagation()}
          >
            {render(t.children, transform)}
          </a>
        );
    }
  });
}

/**
 * Renders stored rich text (see lib/richText) as React nodes. Never uses innerHTML.
 * `transform` runs on text only (never on link URLs), e.g. to substitute answer-piping tokens
 * after parsing so an answer cannot inject formatting.
 *
 * `block` is for descriptions: a v2 string (lists, alignment) renders as div/ul/ol/li, so the
 * caller must not wrap it in a <p> or <span>. Legacy strings render as today in both modes, and
 * inline mode (labels) never produces block elements.
 */
export default function RichText({
  text,
  transform,
  block,
}: {
  text: string;
  transform?: (s: string) => string;
  block?: boolean;
}) {
  if (!isV2(text)) return <>{render(parseRichText(text), transform)}</>;
  const blocks = parseBlocks(text, block ? "block" : "inline");
  if (!block) {
    const first = blocks[0];
    return <>{first && first.t === "p" ? render(runsToTokens(first.runs), transform) : null}</>;
  }
  return (
    <>
      {blocks.map((b, i) => {
        if (b.t === "p") {
          return (
            <div key={i} className={`rt-p rt-align-${b.align}`}>
              {render(runsToTokens(b.runs), transform)}
            </div>
          );
        }
        const items = b.items.map((item, k) => <li key={k}>{render(runsToTokens(item), transform)}</li>);
        return b.t === "ul" ? (
          <ul key={i} className="rt-list">
            {items}
          </ul>
        ) : (
          <ol key={i} className="rt-list">
            {items}
          </ol>
        );
      })}
    </>
  );
}