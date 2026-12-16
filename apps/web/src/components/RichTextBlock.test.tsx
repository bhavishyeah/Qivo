// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RichText from "./RichText";
import RichTextToolbar from "./richtext/RichTextToolbar";
import { EMPTY_TOOLBAR } from "./richtext/types";

const V2 = "::rt2\nIntro **b**\n- one\n- [two](https://a.com)\n1. x\n::center mid\n::right r";
const block = (t: string) => renderToStaticMarkup(<RichText text={t} block />);

describe("RichText block mode", () => {
  it("renders lists, aligned paragraphs and safe links without innerHTML", () => {
    const out = block(V2);
    expect(out).toContain('<div class="rt-p rt-align-left">Intro <strong>b</strong></div>');
    expect(out).toContain('<ul class="rt-list"><li>one</li><li><a href="https://a.com" target="_blank" rel="noopener noreferrer nofollow">two</a></li></ul>');
    expect(out).toContain('<ol class="rt-list"><li>x</li></ol>');
    expect(out).toContain('rt-align-center">mid');
    expect(out).toContain('rt-align-right">r');
  });

  it("legacy strings render identically in block and inline mode", () => {
    const legacy = "1. **Anonymous Survey**: a\n\n- not a list";
    expect(block(legacy)).toBe(renderToStaticMarkup(<RichText text={legacy} />));
    expect(block(legacy)).not.toContain("<ol");
  });

  it("inline mode of a v2 label has no block elements or header", () => {
    const out = renderToStaticMarkup(<RichText text={"::rt2\nun\\^**believ**\\^able"} />);
    expect(out).toBe("un<strong>believ</strong>able");
  });

  it("is valid inside a div wrapper: no ul/ol/div under p or span", () => {
    const html = renderToStaticMarkup(
      <div className="public-form-description">
        <RichText text={V2} block />
      </div>,
    );
    const root = document.createElement("div");
    root.innerHTML = html;
    for (const el of root.querySelectorAll("ul, ol, div.rt-p")) {
      expect(el.closest("p, span")).toBeNull();
    }
  });

  it("applies the piping transform to text only", () => {
    const out = renderToStaticMarkup(<RichText text={"::rt2\n- a {{x}}"} block transform={(s) => s.replace("{{x}}", "**no**")} />);
    expect(out).toContain("a **no**");
    expect(out).not.toContain("<strong>");
  });
});

describe("RichTextToolbar", () => {
  const props = {
    state: EMPTY_TOOLBAR,
    linkOpen: false,
    linkHref: "",
    setRoot: () => undefined,
    onBlur: () => undefined,
    onToggleMark: vi.fn(),
    onClear: vi.fn(),
    onList: vi.fn(),
    onAlign: vi.fn(),
    onLink: vi.fn(),
    onSubmitLink: () => true,
    onCloseLink: vi.fn(),
  };

  it("title variant has five labelled buttons and no preview", () => {
    const out = renderToStaticMarkup(<RichTextToolbar {...props} lists={false} align={false} />);
    for (const n of ["Bold", "Italic", "Underline", "Link", "Clear formatting"]) expect(out).toContain(`aria-label="${n}"`);
    expect(out).not.toContain("Numbered list");
    expect(out).toContain('role="toolbar"');
    expect(out).not.toContain("rt-preview");
  });

  it("description variant adds lists and alignment; pressed state and disabled align in a list", () => {
    const out = renderToStaticMarkup(
      <RichTextToolbar {...props} lists align state={{ ...EMPTY_TOOLBAR, bold: true, list: "ul" }} />,
    );
    for (const n of ["Numbered list", "Bulleted list", "Align left", "Align center", "Align right"]) expect(out).toContain(`aria-label="${n}"`);
    expect(out).toMatch(/aria-label="Bold"[^>]*aria-pressed="true"/);
    expect(out).toMatch(/aria-label="Bulleted list"[^>]*aria-pressed="true"/);
    expect(out).toMatch(/aria-label="Align center"[^>]*aria-disabled="true"/);
  });
});
