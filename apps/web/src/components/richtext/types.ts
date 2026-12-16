import type { Align } from "../../lib/richText";

export type ToolbarState = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  link: boolean;
  canLink: boolean;
  canClear: boolean;
  list: "ul" | "ol" | null;
  align: Align;
};

export const EMPTY_TOOLBAR: ToolbarState = {
  bold: false,
  italic: false,
  underline: false,
  link: false,
  canLink: false,
  canClear: false,
  list: null,
  align: "left",
};

export type EditorAttrs = {
  className: string;
  placeholder?: string;
  ariaLabel?: string;
  labelledBy?: string;
  describedBy?: string;
  id?: string;
  invalid?: boolean;
};

