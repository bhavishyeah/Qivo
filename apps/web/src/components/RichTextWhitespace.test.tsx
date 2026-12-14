// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RichText from "./RichText";
import { parseRichText, stripRichText } from "../lib/richText";
import { fitToContent } from "../lib/useAutoGrow";

const TEXT = "Official Registration & Contribution Form\n\nAn evening for every course\n    - indented line\n\tTabbed  two  spaces";

describe("descriptions keep spaces, new lines and indentation", () => {
  it("parse and strip keep newlines and runs of spaces", () => {
    expect(stripRichText(TEXT)).toBe(TEXT);
    const tokens = parseRichText(`**Bold**\n\n    [link](https://example.com)  end`);
    expect(tokens[0]).toMatchObject({ type: "bold" });
    expect(tokens[1]).toEqual({ type: "text", text: "\n\n    " });
    expect(tokens[2]).toMatchObject({ type: "link", href: "https://example.com" });
    expect(tokens[3]).toEqual({ type: "text", text: "  end" });
  });

  it("RichText renders newline characters as text (no <br>), formatting still works", () => {
    const html = renderToStaticMarkup(
      <p className="public-form-description">
        <RichText text={"Line one\n\n    **two**"} />
      </p>,
    );
    expect(html).toBe('<p class="public-form-description">Line one\n\n    <strong>two</strong></p>');
  });

  it("the description classes render with white-space: pre-wrap and wrap long URLs", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const css = readFileSync(resolve(here, "../App.css"), "utf8");
    const rule = /\.rich-text-pre,\s*\.public-form-description,\s*\.question-description,\s*\.question-block-title,\s*\.question-block-text,\s*\.editor-form-header-desc-btn\s*\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/white-space:\s*pre-wrap/);
    expect(rule![1]).toMatch(/overflow-wrap:\s*anywhere/);
  });
});

describe("auto-growing description field", () => {
  function area(scrollHeight: number) {
    const el = document.createElement("textarea");
    el.style.lineHeight = "20px";
    el.style.paddingTop = "4px";
    el.style.paddingBottom = "4px";
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => scrollHeight });
    document.body.appendChild(el);
    return el;
  }

  it("grows to fit the content with no inner scroll", () => {
    const el = area(300);
    fitToContent(el, 600);
    expect(el.style.height).toBe("300px");
    expect(el.style.overflowY).toBe("hidden");
  });

  it("never shrinks below two lines", () => {
    const el = area(10);
    fitToContent(el, 600);
    expect(el.style.height).toBe("48px");
  });

  it("caps at the max height and scrolls inside beyond it", () => {
    const el = area(2000);
    fitToContent(el, 600);
    expect(el.style.height).toBe("600px");
    expect(el.style.overflowY).toBe("auto");
  });
});
