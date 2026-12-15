/** Focus an option field by id inside the current user gesture (keeps the mobile keyboard open). */
export function focusField(id: string, selectText = false): void {
  const el = document.getElementById(id) as HTMLTextAreaElement | HTMLInputElement | null;
  if (!el) return;
  el.focus();
  if (selectText) el.select();
  else el.setSelectionRange(el.value.length, el.value.length);
}
