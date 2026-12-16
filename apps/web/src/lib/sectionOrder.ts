import { JUMP_TARGET_SUBMIT } from "../types";
import type { Question, SectionJumpRule } from "../types";
import { normalizeConditions, ruleIssue } from "./conditions";
import { moveItem } from "./editorSelection";

export type EditorSection = { id: string; title: string; jumpRules?: SectionJumpRule[] };

/** Move one section to a new index; the section objects (titles, jump rules) are untouched. */
export function moveSection<T extends { id: string }>(sections: T[], from: number, to: number): T[] {
  return moveItem(sections, from, to);
}

/**
 * Questions regrouped in section order. Each section keeps its questions in their
 * current relative order and the question objects are the same references (ids
 * unchanged). Questions without a section belong to the first section.
 */
export function orderQuestionsBySections<Q extends { sectionId?: string | undefined }>(
  questions: Q[],
  sections: Array<{ id: string }>,
): Q[] {
  const first = sections[0]?.id;
  const known = new Set(sections.map((s) => s.id));
  const groups = new Map<string, Q[]>(sections.map((s) => [s.id, []]));
  for (const q of questions) {
    const key = q.sectionId && known.has(q.sectionId) ? q.sectionId : first;
    if (key) groups.get(key)?.push(q);
  }
  return sections.flatMap((s) => groups.get(s.id) ?? []);
}

/**
 * Ids of sections that carry a skip rule jumping to their own or an earlier
 * section. Such a rule is ignored when the form runs and blocks publishing.
 * Unknown targets and the submit sentinel are not reported.
 */
export function sectionsWithBackwardJumps(sections: EditorSection[]): Set<string> {
  const flagged = new Set<string>();
  sections.forEach((section, index) => {
    for (const rule of section.jumpRules ?? []) {
      if (rule.target === JUMP_TARGET_SUBMIT) continue;
      const targetIndex = sections.findIndex((s) => s.id === rule.target);
      if (targetIndex !== -1 && targetIndex <= index) {
        flagged.add(section.id);
        break;
      }
    }
  });
  return flagged;
}

/** Ids of questions whose condition refers to a question that now comes later in the form. */
export function questionsWithLaterConditions(questions: Question[]): Set<string> {
  const flagged = new Set<string>();
  questions.forEach((q, index) => {
    const group = normalizeConditions(q);
    if (!group) return;
    if (group.rules.some((rule) => ruleIssue(rule, index, questions) === "later")) flagged.add(q.id);
  });
  return flagged;
}

/**
 * Sections arranged by a saved id order (for undo/redo). Ids that no longer exist
 * are skipped and sections missing from the list keep their relative order at the end.
 */
export function applySectionOrder<T extends { id: string }>(sections: T[], order: string[]): T[] {
  const byId = new Map(sections.map((s) => [s.id, s]));
  const listed = order.flatMap((id) => {
    const section = byId.get(id);
    byId.delete(id);
    return section ? [section] : [];
  });
  return [...listed, ...sections.filter((s) => byId.has(s.id))];
}

/**
 * Final index of the dragged section when it is dropped before or after the section at
 * `overIndex` (indices refer to the list before the move).
 */
export function dropTargetIndex(from: number, overIndex: number, after: boolean): number {
  const slot = after ? overIndex + 1 : overIndex;
  return slot > from ? slot - 1 : slot;
}

/** Screen-reader text after a section move, e.g. `Section Venue Selection moved to position 2 of 3.` */
export function sectionMoveAnnouncement(title: string, position: number, total: number): string {
  const name = title.trim() || `${position}`;
  return `Section ${name} moved to position ${position} of ${total}.`;
}
