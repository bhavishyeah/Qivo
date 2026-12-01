import type { ReactNode } from "react";
import { parseRichText, type RichToken } from "../lib/richText";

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
 */
export default function RichText({ text, transform }: { text: string; transform?: (s: string) => string }) {
  return <>{render(parseRichText(text), transform)}</>;
}
