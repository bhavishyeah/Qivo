/**
 * ProseMirror core of the in-place rich text editor. This is the ONLY module that imports
 * prosemirror-*, and it is only ever loaded with `import("./richtext-editor")`, so none of it
 * ships in the public form bundle. The stored value stays a plain string (see lib/richBlocks).
 */
import { Fragment, Mark, Schema, Slice, type MarkType, type Node as PmNode } from "prosemirror-model";
import { EditorState, Plugin, Selection, TextSelection, type Command, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { baseKeymap, chainCommands, toggleMark } from "prosemirror-commands";
import { liftListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import "prosemirror-view/style/prosemirror.css";
import "../../styles/richtext.css";
import { parseBlocks, serializeBlocks, type Block, type Run, type Variant } from "../../lib/richBlocks";
import { normalizeLinkUrl, type Align } from "../../lib/richText";
import { EMPTY_TOOLBAR, type EditorAttrs, type ToolbarState } from "./types";

export { EMPTY_TOOLBAR, type EditorAttrs, type ToolbarState, type Variant };

export type EditorOptions = {
  mount: HTMLElement;
  value: string;
  variant: Variant;
  autoFocus: boolean;
  attrs: () => EditorAttrs;
  onChange: (value: string) => void;
  onState: (state: ToolbarState) => void;
  onFocus: () => void;
  onBlur: (e: FocusEvent) => void;
  onEscape: () => void;
  onLinkShortcut: () => void;
  onCompositionEnd: () => void;
};

export type EditorHandle = {
  view: EditorView;
  serialize: () => string;
  setValue: (value: string) => void;
  composing: () => boolean;
  focus: () => void;
  toggleMark: (mark: "bold" | "italic" | "underline") => void;
  clearFormatting: () => void;
  toggleList: (kind: "ul" | "ol") => void;
  setAlign: (align: Align) => void;
  /** Captures the link target. `href` is prefilled when the selection is inside a link; null when no link can be made. */
  openLink: () => { href: string } | null;
  /** False for a bad URL (document unchanged). An empty value removes an existing link. */
  submitLink: (input: string) => boolean;
  refreshAttrs: () => void;
  destroy: () => void;
};

const schemas = new Map<Variant, Schema>();

function makeSchema(variant: Variant): Schema {
  const cached = schemas.get(variant);
  if (cached) return cached;
  const schema = new Schema({
    nodes: {
      doc: { content: variant === "inline" ? "paragraph" : "block+" },
      paragraph: {
        group: "block",
        content: "inline*",
        attrs: { align: { default: "left" } },
        parseDOM: [
          {
            tag: "div.rt-p",
            getAttrs: (dom) => {
              const el = dom as HTMLElement;
              return { align: el.classList.contains("rt-align-center") ? "center" : el.classList.contains("rt-align-right") ? "right" : "left" };
            },
          },
          { tag: "p" },
        ],
        toDOM: (node) => ["div", { class: `rt-p rt-align-${node.attrs.align as string}` }, 0],
      },
      bullet_list: { group: "block", content: "list_item+", parseDOM: [{ tag: "ul" }], toDOM: () => ["ul", { class: "rt-list" }, 0] },
      ordered_list: { group: "block", content: "list_item+", parseDOM: [{ tag: "ol" }], toDOM: () => ["ol", { class: "rt-list" }, 0] },
      list_item: { content: "paragraph", parseDOM: [{ tag: "li" }], toDOM: () => ["li", 0] },
      text: { group: "inline" },
    },
    marks: {
      link: {
        attrs: { href: {} },
        inclusive: false,
        parseDOM: [{ tag: "a[href]", getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute("href") }) }],
        toDOM: (mark) => ["a", { href: mark.attrs.href as string, target: "_blank", rel: "noopener noreferrer nofollow" }, 0],
      },
      bold: { parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
      italic: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
      underline: { parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] },
    },
  });
  schemas.set(variant, schema);
  return schema;
}

// ---------------------------------------------------------------------------------------------
// Block model <-> ProseMirror

function runsToNodes(schema: Schema, runs: Run[]): PmNode[] {
  const out: PmNode[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    let marks: readonly Mark[] = Mark.none;
    if (r.href !== undefined) marks = schema.marks.link!.create({ href: r.href }).addToSet(marks);
    if (r.bold) marks = schema.marks.bold!.create().addToSet(marks);
    if (r.italic) marks = schema.marks.italic!.create().addToSet(marks);
    if (r.underline) marks = schema.marks.underline!.create().addToSet(marks);
    out.push(schema.text(r.text, marks));
  }
  return out;
}

function paragraph(schema: Schema, runs: Run[], align: Align = "left"): PmNode {
  return schema.nodes.paragraph!.create({ align }, runsToNodes(schema, runs));
}

export function toPm(schema: Schema, blocks: Block[]): PmNode {
  const nodes: PmNode[] = blocks.map((b) => {
    if (b.t === "p") return paragraph(schema, b.runs, b.align);
    const items = b.items.map((item) => schema.nodes.list_item!.create(null, paragraph(schema, item)));
    return schema.nodes[b.t === "ul" ? "bullet_list" : "ordered_list"]!.create(null, items);
  });
  if (nodes.length === 0) nodes.push(paragraph(schema, []));
  return schema.nodes.doc!.create(null, nodes);
}

function runsOf(node: PmNode): Run[] {
  const runs: Run[] = [];
  node.forEach((child) => {
    if (!child.isText) return;
    const run: Run = { text: (child.text ?? "").replace(/\n/g, " ") };
    for (const m of child.marks) {
      if (m.type.name === "bold") run.bold = true;
      else if (m.type.name === "italic") run.italic = true;
      else if (m.type.name === "underline") run.underline = true;
      else if (m.type.name === "link") run.href = m.attrs.href as string;
    }
    runs.push(run);
  });
  return runs;
}

export function fromPm(doc: PmNode): Block[] {
  const blocks: Block[] = [];
  doc.forEach((node) => {
    if (node.type.name === "paragraph") {
      blocks.push({ t: "p", align: node.attrs.align as Align, runs: runsOf(node) });
    } else {
      const items: Run[][] = [];
      node.forEach((li) => items.push(runsOf(li.firstChild ?? li)));
      blocks.push({ t: node.type.name === "bullet_list" ? "ul" : "ol", items });
    }
  });
  return blocks;
}

export function docToString(doc: PmNode): string {
  return serializeBlocks(fromPm(doc));
}

export function stringToDoc(schema: Schema, value: string, variant: Variant): PmNode {
  return toPm(schema, parseBlocks(value, variant));
}

// ---------------------------------------------------------------------------------------------
// Toolbar state and commands

function markActive(state: EditorState, type: MarkType): boolean {
  const { from, $from, to, empty } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks || $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

type LinkRange = { from: number; to: number; href: string };

/** The link containing the selection (strictly inside for a caret), if any. */
function linkRangeAt(state: EditorState): LinkRange | null {
  const type = state.schema.marks.link!;
  const { $from, from, to, empty } = state.selection;
  const parent = $from.parent;
  const start = $from.start();
  let found: LinkRange | null = null;
  let current: LinkRange | null = null;
  const flush = () => {
    if (current && !found) {
      const c: LinkRange = current;
      if (empty ? c.from < from && from < c.to : c.from <= from && to <= c.to) found = c;
    }
    current = null;
  };
  let pos = start;
  parent.forEach((child) => {
    const link = child.marks.find((m) => m.type === type);
    const end = pos + child.nodeSize;
    if (link) {
      const href = link.attrs.href as string;
      const cur = current as LinkRange | null;
      if (cur && cur.href === href && cur.to === pos) cur.to = end;
      else {
        flush();
        current = { from: pos, to: end, href };
      }
    } else flush();
    pos = end;
  });
  flush();
  return found;
}

function computeToolbar(state: EditorState): ToolbarState {
  const { schema } = state;
  const { $from, from, to, empty } = state.selection;
  let list: ToolbarState["list"] = null;
  for (let d = $from.depth; d > 0; d--) {
    const name = $from.node(d).type.name;
    if (name === "bullet_list") list = "ul";
    else if (name === "ordered_list") list = "ol";
  }
  const parent = $from.parent;
  let canClear = false;
  if (empty) {
    parent.forEach((child) => {
      if (child.marks.length > 0) canClear = true;
    });
  } else {
    state.doc.nodesBetween(from, to, (node) => {
      if (node.isText && node.marks.length > 0) canClear = true;
    });
  }
  const link = linkRangeAt(state);
  return {
    bold: markActive(state, schema.marks.bold!),
    italic: markActive(state, schema.marks.italic!),
    underline: markActive(state, schema.marks.underline!),
    link: link !== null,
    canLink: !empty || link !== null,
    canClear,
    list,
    align: list ? "left" : parent.type.name === "paragraph" ? (parent.attrs.align as Align) : "left",
  };
}

/** A paragraph inside a list item is always left aligned (alignment applies to plain paragraphs). */
const listAlignPlugin = new Plugin({
  appendTransaction(_trs, _old, state) {
    let tr: Transaction | null = null;
    state.doc.descendants((node, pos, parent) => {
      if (node.type.name === "paragraph" && parent?.type.name === "list_item" && node.attrs.align !== "left") {
        tr = (tr ?? state.tr).setNodeMarkup(pos, undefined, { ...node.attrs, align: "left" });
      }
    });
    return tr;
  },
});

function sanitizePaste(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function createEditor(opts: EditorOptions): EditorHandle {
  const schema = makeSchema(opts.variant);
  const block = opts.variant === "block";
  const itemType = schema.nodes.list_item!;
  let linkTarget: { from: number; to: number; existing: boolean } | null = null;
  let lastToolbar = JSON.stringify(EMPTY_TOOLBAR);

  const enter: Command = (state, dispatch, view) => {
    if (!block) return true;
    const { $from } = state.selection;
    const inItem = $from.node(-1)?.type === itemType;
    if (inItem && $from.parent.content.size === 0) return liftListItem(itemType)(state, dispatch);
    return chainCommands(splitListItem(itemType), baseKeymap.Enter!)(state, dispatch, view);
  };
  const backspace: Command = (state, dispatch, view) => {
    const { $from, empty } = state.selection;
    if (empty && $from.parentOffset === 0 && $from.node(-1)?.type === itemType) {
      return liftListItem(itemType)(state, dispatch);
    }
    return baseKeymap.Backspace!(state, dispatch, view);
  };
  const guardedUndo: Command = (state, dispatch) => {
    undo(state, dispatch);
    return true;
  };
  const guardedRedo: Command = (state, dispatch) => {
    redo(state, dispatch);
    return true;
  };

  const plugins = [
    history(),
    listAlignPlugin,
    keymap({
      "Mod-b": toggleMark(schema.marks.bold!),
      "Mod-i": toggleMark(schema.marks.italic!),
      "Mod-u": toggleMark(schema.marks.underline!),
      "Mod-k": () => {
        opts.onLinkShortcut();
        return true;
      },
      "Mod-z": guardedUndo,
      "Mod-y": guardedRedo,
      "Shift-Mod-z": guardedRedo,
      Enter: enter,
      Backspace: backspace,
      Escape: (_state, _dispatch, view) => {
        opts.onEscape();
        view?.dom.blur();
        return true;
      },
    }),
    keymap(baseKeymap),
  ];

  const emptyDoc = (doc: PmNode) =>
    doc.childCount === 1 && doc.firstChild!.type.name === "paragraph" && doc.firstChild!.content.size === 0;

  const attributes = (state: EditorState): Record<string, string> => {
    const a = opts.attrs();
    const out: Record<string, string> = {
      role: "textbox",
      "aria-multiline": block ? "true" : "false",
      class: `${a.className} rt-editor${emptyDoc(state.doc) ? " is-empty" : ""}${a.invalid ? " is-over-limit" : ""}`,
      "data-placeholder": a.placeholder ?? "",
      enterkeyhint: block ? "enter" : "done",
      autocapitalize: "sentences",
      spellcheck: "true",
    };
    if (a.placeholder) out["aria-placeholder"] = a.placeholder;
    if (a.ariaLabel) out["aria-label"] = a.ariaLabel;
    if (a.labelledBy) out["aria-labelledby"] = a.labelledBy;
    if (a.describedBy) out["aria-describedby"] = a.describedBy;
    if (a.id) out.id = a.id;
    if (a.invalid) out["aria-invalid"] = "true";
    return out;
  };

  const initial = EditorState.create({ doc: stringToDoc(schema, opts.value, opts.variant), plugins });
  let errored = false;

  const view: EditorView = new EditorView(
    { mount: opts.mount },
    {
      state: initial,
      attributes,
      transformPastedHTML: () => "",
      clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "\n", "\n"),
      handlePaste: (v, event) => {
        const raw = event.clipboardData?.getData("text/plain") ?? "";
        const text = sanitizePaste(raw);
        if (!text) return true;
        if (!block || !text.includes("\n")) {
          v.dispatch(v.state.tr.insertText(text.replace(/\n/g, " ")).scrollIntoView());
          return true;
        }
        const paras = text.split("\n").map((line) => schema.nodes.paragraph!.create(null, line ? schema.text(line) : null));
        v.dispatch(v.state.tr.replaceSelection(new Slice(Fragment.from(paras), 1, 1)).scrollIntoView());
        return true;
      },
      handleDrop: () => true,
      handleDOMEvents: {
        focus: () => {
          opts.onFocus();
          return false;
        },
        blur: (_v, e) => {
          opts.onBlur(e as FocusEvent);
          return false;
        },
        compositionend: () => {
          setTimeout(opts.onCompositionEnd, 30);
          return false;
        },
      },
      dispatchTransaction(tr) {
        try {
          const next = view.state.apply(tr);
          const emit = tr.docChanged && !tr.getMeta("external") ? docToString(next.doc) : null;
          view.updateState(next);
          if (emit !== null) opts.onChange(emit);
          publish(next);
        } catch (err) {
          if (!errored) {
            errored = true;
            console.error("rich text editor transaction failed", err);
          }
        }
      },
    },
  );

  function publish(state: EditorState) {
    const next = computeToolbar(state);
    const key = JSON.stringify(next);
    if (key !== lastToolbar) {
      lastToolbar = key;
      opts.onState(next);
    }
  }

  const run = (cmd: Command) => {
    cmd(view.state, view.dispatch, view);
    view.focus();
  };

  if (opts.autoFocus) {
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
    view.focus();
  }
  publish(view.state);

  return {
    view,
    serialize: () => docToString(view.state.doc),
    composing: () => view.composing,
    focus: () => view.focus(),
    setValue(value) {
      const doc = stringToDoc(schema, value, opts.variant);
      const head = Math.min(view.state.selection.head, doc.content.size);
      const sel = Selection.near(doc.resolve(head));
      // A fresh state also resets the editor's own undo history.
      view.updateState(EditorState.create({ doc, selection: sel, plugins }));
      publish(view.state);
    },
    toggleMark: (mark) => run(toggleMark(schema.marks[mark]!)),
    clearFormatting() {
      const { from, to, empty, $from } = view.state.selection;
      const a = empty ? $from.start() : from;
      const b = empty ? $from.end() : to;
      const tr = view.state.tr.removeMark(a, b, null);
      if (empty) tr.setStoredMarks([]);
      view.dispatch(tr);
      view.focus();
    },
    toggleList(kind) {
      const type = schema.nodes[kind === "ul" ? "bullet_list" : "ordered_list"]!;
      const { $from } = view.state.selection;
      for (let d = $from.depth; d > 0; d--) {
        const node = $from.node(d);
        if (node.type === type) return run(liftListItem(itemType));
        if (node.type.name === "bullet_list" || node.type.name === "ordered_list") {
          view.dispatch(view.state.tr.setNodeMarkup($from.before(d), type));
          view.focus();
          return;
        }
      }
      run(wrapInList(type));
    },
    setAlign(align) {
      const { from, to } = view.state.selection;
      const tr = view.state.tr;
      view.state.doc.nodesBetween(from, to, (node, pos, parent) => {
        if (node.type.name === "paragraph" && parent?.type.name !== "list_item") {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, align });
        }
      });
      if (tr.docChanged) view.dispatch(tr);
      view.focus();
    },
    openLink() {
      const range = linkRangeAt(view.state);
      if (range) {
        linkTarget = { from: range.from, to: range.to, existing: true };
        return { href: range.href };
      }
      const { from, to, empty } = view.state.selection;
      if (empty) return null;
      linkTarget = { from, to, existing: false };
      return { href: "" };
    },
    submitLink(input) {
      const target = linkTarget;
      if (!target) return false;
      const size = view.state.doc.content.size;
      const from = Math.min(target.from, size);
      const to = Math.min(target.to, size);
      const type = schema.marks.link!;
      if (!input.trim()) {
        if (!target.existing) return false;
        view.dispatch(view.state.tr.removeMark(from, to, type));
      } else {
        const url = normalizeLinkUrl(input);
        if (!url) return false;
        const tr = view.state.tr.removeMark(from, to, type).addMark(from, to, type.create({ href: url }));
        tr.setSelection(TextSelection.create(tr.doc, to));
        view.dispatch(tr);
      }
      linkTarget = null;
      view.focus();
      return true;
    },
    refreshAttrs: () => view.setProps({ attributes }),
    destroy: () => view.destroy(),
  };
}
