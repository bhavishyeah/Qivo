import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RichTextToolbar from "./RichTextToolbar";
import type { RichTextToolbarState } from "../lib/useRichTextField";

function field(over: Partial<RichTextToolbarState> = {}): RichTextToolbarState {
  return {
    setRoot: () => undefined,
    active: true,
    onBlur: () => undefined,
    pressed: { bold: false, italic: false, underline: false },
    hasMarkup: false,
    toggle: () => undefined,
    clear: () => undefined,
    linkOpen: false,
    openLink: () => undefined,
    closeLink: () => undefined,
    submitLink: () => true,
    ...over,
  };
}

describe("RichTextToolbar", () => {
  it("renders nothing while the field is not focused", () => {
    expect(renderToStaticMarkup(<RichTextToolbar field={field({ active: false })} value="" />)).toBe("");
  });

  it("has labelled buttons for bold, italic, underline, link and clear", () => {
    const out = renderToStaticMarkup(<RichTextToolbar field={field()} value="" />);
    for (const name of ["Bold", "Italic", "Underline", "Link", "Clear formatting"]) {
      expect(out).toContain(`aria-label="${name}"`);
    }
    expect(out).toContain('role="toolbar"');
    expect(out).not.toContain("rt-preview");
  });

  it("reflects the current selection in aria-pressed", () => {
    const out = renderToStaticMarkup(
      <RichTextToolbar field={field({ pressed: { bold: true, italic: false, underline: false } })} value="**x**" />,
    );
    expect(out).toMatch(/aria-label="Bold"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Bold"/);
    expect(out).toMatch(/aria-label="Italic"[^>]*aria-pressed="false"|aria-pressed="false"[^>]*aria-label="Italic"/);
  });

  it("shows a live preview once markup exists", () => {
    const out = renderToStaticMarkup(<RichTextToolbar field={field({ hasMarkup: true })} value="Hello **world**" />);
    expect(out).toContain("Preview");
    expect(out).toContain("<strong>world</strong>");
  });

  it("shows the link box when the link tool is open", () => {
    const out = renderToStaticMarkup(<RichTextToolbar field={field({ linkOpen: true })} value="" />);
    expect(out).toContain('aria-label="Link URL"');
  });
});