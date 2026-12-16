import type { SelectOption } from "./selectNav";
import { fontStack, GOOGLE_FONT_LIST, SELF_HOSTED_FONT_LIST } from "./theme";

/** Google fonts show in their own face only once the browser has them; self-hosted ones always do (the file loads when the list opens, with a fallback until then). */
function previewStyle(family: string, selfHosted: boolean): Record<string, string> | undefined {
  const stack = fontStack(family);
  if (!stack) return undefined;
  if (selfHosted) return { fontFamily: stack };
  if (typeof document === "undefined" || !document.fonts?.check(`16px "${family}"`)) return undefined;
  return { fontFamily: stack };
}

export function buildFontOptions(query: string, selected: string): SelectOption[] {
  const q = query.trim().toLowerCase();
  const keep = (f: string) => !q || f.toLowerCase().includes(q) || f === selected;
  const options: SelectOption[] = [{ value: "", label: "Default" }];
  for (const f of SELF_HOSTED_FONT_LIST) {
    if (keep(f)) options.push({ value: f, label: f, group: "Self-hosted", labelStyle: previewStyle(f, true) });
  }
  for (const f of GOOGLE_FONT_LIST) {
    if (keep(f)) options.push({ value: f, label: f, group: "Google", labelStyle: previewStyle(f, false) });
  }
  return options;
}
