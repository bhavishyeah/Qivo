// Mirrors JUMP_TARGET_SUBMIT in form.service.ts and the web types.
const JUMP_TARGET_SUBMIT_ID = "__submit__";

type JumpSection = {
  id: string;
  title: string;
  jumpRules?: Array<{ target: string }>;
};

/**
 * Sections in the order given by `sectionIds`, or null when the list is not
 * exactly the existing section ids (each once). Pure: the caller owns the lock.
 */
export function orderSectionsByIds<T extends { id: string }>(
  sections: T[],
  sectionIds: string[],
): T[] | null {
  if (sectionIds.length !== sections.length || new Set(sectionIds).size !== sectionIds.length) {
    return null;
  }
  const byId = new Map(sections.map((s) => [s.id, s]));
  const ordered: T[] = [];
  for (const id of sectionIds) {
    const section = byId.get(id);
    if (!section) return null;
    ordered.push(section);
  }
  return ordered;
}

/**
 * Publish gate for skip logic. A rule that jumps to its own or an earlier
 * section is ignored when the form runs (it would loop), so after a section
 * reorder it is reported instead of silently doing nothing. Throws FORM_NOT_READY.
 */
export function assertSectionJumpsPublishable(schema: { sections: JumpSection[] }): void {
  const problems: string[] = [];
  schema.sections.forEach((section, index) => {
    for (const rule of section.jumpRules ?? []) {
      if (rule.target === JUMP_TARGET_SUBMIT_ID) continue;
      const targetIndex = schema.sections.findIndex((s) => s.id === rule.target);
      if (targetIndex === -1 || targetIndex > index) continue;
      const name = section.title.trim() || `Section ${index + 1}`;
      problems.push(`"${name}" has a skip rule that goes back to an earlier section.`);
      break;
    }
  });
  if (problems.length === 0) return;
  const list = problems.slice(0, 5).join(" ");
  const error = new Error(
    `${list}${problems.length > 5 ? ` and ${problems.length - 5} more.` : ""} Change or remove the rule before publishing.`,
  );
  error.name = "FORM_NOT_READY";
  throw error;
}
