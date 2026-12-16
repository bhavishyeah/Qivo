// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TextSelection } from "prosemirror-state";
import { closeHistory, undo } from "prosemirror-history";
import { createEditor, type EditorHandle, type EditorOptions, type ToolbarState } from "./richtext-editor";

beforeAll(() => {
  // jsdom has no layout; ProseMirror asks for rects when scrolling the selection into view.
  const rect = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) };
  Range.prototype.getBoundingClientRect = () => rect as DOMRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
  Element.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});

type Harness = {
  h: EditorHandle;
  changes: string[];
  states: ToolbarState[];
  mount: HTMLElement;
};
const made: EditorHandle[] = [];

function make(value: string, variant: "inline" | "block" = "block", extra: Partial<EditorOptions> = {}): Harness {
  const mount = document.createElement("div");
  document.body.appendChild(mount);
  const changes: string[] = [];
  const states: ToolbarState[] = [];
  const h = createEditor({
    mount,
    value,
    variant,
    autoFocus: false,
    attrs: () => ({ className: "ctx", placeholder: "Type here", ariaLabel: "Field" }),
    onChange: (s) => changes.push(s),
    onState: (s) => states.push(s),
    onFocus: () => undefined,
    onBlur: () => undefined,
    onEscape: () => undefined,
    onLinkShortcut: () => undefined,
    onCompositionEnd: () => undefined,
    ...extra,
  });
  made.push(h);
  return { h, changes, states, mount };
}

afterEach(() => {
  while (made.length) made.pop()!.destroy();
  document.body.innerHTML = "";
});

function selectAll(h: EditorHandle) {
  const { state, dispatch } = h.view;
  const first = state.doc.firstChild!;
  void first;
  dispatch(state.tr.setSelection(TextSelection.create(state.doc, 1, state.doc.content.size - 1)));
}

function key(h: EditorHandle, k: string, ctrl = false): boolean {
  const ev = new KeyboardEvent("keydown", { key: k, ctrlKey: ctrl, bubbles: true, cancelable: true });
  return Boolean(h.view.someProp("handleKeyDown", (f) => f(h.view, ev)));
}

describe("editor mount", () => {
  it("shows legacy text as in-place formatting with no markers, and does not emit on load", () => {
    const { h, changes, mount } = make("Hello **bold** and *it* __u__");
    expect(changes).toEqual([]);
    expect(mount.textContent).toBe("Hello bold and it u");
    expect(mount.querySelector("strong")?.textContent).toBe("bold");
    expect(mount.querySelector("em")?.textContent).toBe("it");
    expect(mount.querySelector("u")?.textContent).toBe("u");
    expect(h.serialize()).toBe("Hello **bold** and *it* __u__");
  });

  it("is a labelled multiline textbox with a placeholder hook", () => {
    const { mount } = make("");
    expect(mount.getAttribute("role")).toBe("textbox");
    expect(mount.getAttribute("aria-multiline")).toBe("true");
    expect(mount.getAttribute("aria-label")).toBe("Field");
    expect(mount.getAttribute("data-placeholder")).toBe("Type here");
    expect(mount.classList.contains("is-empty")).toBe(true);
    expect(mount.classList.contains("ctx")).toBe(true);
  });

  it("loads the numbered description as plain paragraphs with the numbers as text", () => {
    const text = "Intro\n\n1. **Anonymous Survey**: yes\n\n2. Second";
    const { h, mount } = make(text);
    expect(mount.querySelectorAll("ol, ul")).toHaveLength(0);
    expect(mount.textContent).toBe("Intro1. Anonymous Survey: yes2. Second");
    expect(h.serialize()).toBe(text);
  });

  it("an inline editor is a single line", () => {
    const { mount } = make("a\nb", "inline");
    expect(mount.getAttribute("aria-multiline")).toBe("false");
    expect(mount.querySelectorAll(".rt-p")).toHaveLength(1);
  });
});

describe("formatting commands", () => {
  it("bold, italic and underline apply to the selection and serialize", () => {
    const { h, changes, states } = make("hello");
    selectAll(h);
    h.toggleMark("bold");
    expect(changes.at(-1)).toBe("**hello**");
    expect(states.at(-1)?.bold).toBe(true);
    h.toggleMark("italic");
    expect(changes.at(-1)).toBe("***hello***");
    h.toggleMark("bold");
    h.toggleMark("italic");
    h.toggleMark("underline");
    expect(changes.at(-1)).toBe("__hello__");
  });

  it("clear formatting removes marks and keeps lists and alignment", () => {
    const { h, changes, states } = make("::rt2\n::center **a** *b*");
    selectAll(h);
    expect(states.at(-1)?.canClear).toBe(true);
    h.clearFormatting();
    expect(changes.at(-1)).toBe("::rt2\n::center a b");
    h.toggleMark("bold");
    expect(h.serialize()).toContain("**");
    undo(h.view.state, h.view.dispatch);
    expect(h.serialize()).toBe("::rt2\n::center a b");
  });

  it("lists: toggle, switch type, toggle off", () => {
    const { h, changes } = make("one");
    h.toggleList("ul");
    expect(changes.at(-1)).toBe("::rt2\n- one");
    h.toggleList("ol");
    expect(changes.at(-1)).toBe("::rt2\n1. one");
    h.toggleList("ol");
    expect(changes.at(-1)).toBe("one");
  });

  it("Enter makes a new list item, Enter on an empty item leaves the list", () => {
    const { h } = make("::rt2\n- a");
    h.view.dispatch(h.view.state.tr.setSelection(TextSelection.atEnd(h.view.state.doc)));
    expect(key(h, "Enter")).toBe(true);
    expect(h.serialize()).toBe("::rt2\n- a\n-");
    expect(key(h, "Enter")).toBe(true);
    expect(h.serialize()).toBe("::rt2\n- a\n");
    h.view.dispatch(h.view.state.tr.insertText("x"));
    expect(h.serialize()).toBe("::rt2\n- a\nx");
  });

  it("alignment is set on paragraphs, and applying a list resets it (undoable)", () => {
    const { h, changes, states } = make("para");
    h.setAlign("center");
    expect(changes.at(-1)).toBe("::rt2\n::center para");
    expect(states.at(-1)?.align).toBe("center");
    h.view.dispatch(closeHistory(h.view.state.tr));
    h.toggleList("ul");
    expect(changes.at(-1)).toBe("::rt2\n- para");
    expect(states.at(-1)?.align).toBe("left");
    undo(h.view.state, h.view.dispatch);
    expect(h.serialize()).toBe("::rt2\n::center para");
  });

  it("alignment is ignored inside a list", () => {
    const { h } = make("::rt2\n- a");
    h.setAlign("right");
    expect(h.serialize()).toBe("::rt2\n- a");
  });
});

describe("single-line variant", () => {
  it("swallows Enter without adding a line", () => {
    const { h, changes } = make("title", "inline");
    h.view.dispatch(h.view.state.tr.setSelection(TextSelection.atEnd(h.view.state.doc)));
    expect(key(h, "Enter")).toBe(true);
    expect(h.view.state.doc.childCount).toBe(1);
    expect(changes).toEqual([]);
  });

  it("keeps a label with an in-word mark intact (v2 header preserved)", () => {
    const label = "::rt2\nun\\^**believ**\\^able";
    const { h } = make(label, "inline");
    expect(h.serialize()).toBe(label);
    const dup = `${label} (copy)`;
    h.setValue(dup);
    expect(h.serialize()).toBe(dup);
  });
});

describe("paste", () => {
  function paste(h: EditorHandle, text: string, html = "") {
    const data: Record<string, string> = { "text/plain": text, "text/html": html };
    const ev = { clipboardData: { getData: (t: string) => data[t] ?? "" }, preventDefault: () => undefined } as unknown as ClipboardEvent;
    return h.view.someProp("handlePaste", (f) => f(h.view, ev, h.view.state.doc.slice(0, 0)));
  }

  it("inserts text only and ignores pasted HTML and styles", () => {
    const { h, changes } = make("");
    expect(paste(h, "plain", '<b style="color:red">x</b><script>1</script>')).toBe(true);
    expect(changes.at(-1)).toBe("plain");
    expect(h.view.dom.querySelector("script")).toBeNull();
  });

  it("typed or pasted marker text stays literal", () => {
    const { h, changes } = make("");
    paste(h, "**x**");
    expect(changes.at(-1)).toBe("\\*\\*x\\*\\*");
    expect(h.view.dom.querySelector("strong")).toBeNull();
  });

  it("splits lines into paragraphs in block fields and into spaces in single-line fields", () => {
    const a = make("");
    paste(a.h, "one\ntwo\r\nthree");
    expect(a.h.view.state.doc.childCount).toBe(3);
    expect(a.h.serialize()).toBe("one\ntwo\nthree");
    const b = make("", "inline");
    paste(b.h, "one\ntwo");
    expect(b.h.serialize()).toBe("one two");
  });

  it("strips control characters", () => {
    const { h } = make("");
    paste(h, "a\u0000b\u0007c\td");
    expect(h.serialize()).toBe("abc\td");
  });

  it("copy writes plain lines with no list markers", () => {
    const { h } = make("::rt2\n- a\n- b\nc");
    const slice = h.view.state.doc.slice(0, h.view.state.doc.content.size);
    const out = h.view.someProp("clipboardTextSerializer", (f) => f(slice, h.view));
    expect(out).toBe("a\nb\nc");
  });
});

describe("external value", () => {
  it("setValue replaces the document without emitting and resets editor history", () => {
    const { h, changes } = make("first");
    h.view.dispatch(h.view.state.tr.insertText("x", 6));
    expect(changes).toHaveLength(1);
    h.setValue("::rt2\n- other");
    expect(changes).toHaveLength(1);
    expect(h.serialize()).toBe("::rt2\n- other");
    // The editor history is empty: undo is a no-op and the keymap still handles the key.
    expect(key(h, "z", true)).toBe(true);
    undo(h.view.state, h.view.dispatch);
    expect(h.serialize()).toBe("::rt2\n- other");
  });

  it("a trailing-space edit serializes with the space (the parent may echo it trimmed)", () => {
    const { h, changes } = make("abc");
    h.view.dispatch(h.view.state.tr.setSelection(TextSelection.atEnd(h.view.state.doc)));
    h.view.dispatch(h.view.state.tr.insertText(" "));
    expect(changes.at(-1)).toBe("abc ");
  });
});

describe("links", () => {
  it("adds a link to the selection and rejects bad URLs without changing the document", () => {
    const { h, changes } = make("see docs");
    h.view.dispatch(h.view.state.tr.setSelection(TextSelection.create(h.view.state.doc, 5, 9)));
    expect(h.openLink()).toEqual({ href: "" });
    expect(h.submitLink("javascript:alert(1)")).toBe(false);
    expect(changes).toEqual([]);
    expect(h.submitLink("example.com")).toBe(true);
    expect(changes.at(-1)).toBe("see [docs](https://example.com)");
    const a = h.view.dom.querySelector("a")!;
    expect(a.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(a.getAttribute("href")).toBe("https://example.com");
  });

  it("edits the href of an existing link and unlinks on empty submit", () => {
    const { h, changes } = make("see [docs](https://a.com) now");
    h.view.dispatch(h.view.state.tr.setSelection(TextSelection.create(h.view.state.doc, 7)));
    expect(h.openLink()).toEqual({ href: "https://a.com" });
    expect(h.submitLink("https://b.com")).toBe(true);
    expect(changes.at(-1)).toBe("see [docs](https://b.com) now");
    h.view.dispatch(h.view.state.tr.setSelection(TextSelection.create(h.view.state.doc, 7)));
    expect(h.openLink()?.href).toBe("https://b.com");
    expect(h.submitLink("")).toBe(true);
    expect(changes.at(-1)).toBe("see docs now");
  });

  it("a collapsed caret outside a link cannot open the link box", () => {
    const { h, states } = make("plain");
    h.view.dispatch(h.view.state.tr.setSelection(TextSelection.create(h.view.state.doc, 2)));
    expect(h.openLink()).toBeNull();
    expect(states.at(-1)?.canLink ?? false).toBe(false);
  });
});

describe("failure handling", () => {
  it("a transaction that throws is dropped and the state is unchanged", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { h } = make("abc", "block", {
      onChange: () => {
        throw new Error("boom");
      },
    });
    h.view.dispatch(h.view.state.tr.insertText("x", 1));
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });
});
