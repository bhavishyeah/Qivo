import type { Question, SectionJumpRule } from "../types";

/** Local safety net for the form editor: the whole in-memory form, saved to localStorage. */

export const DRAFT_MAX_BYTES = 2 * 1024 * 1024;
export const DRAFT_KEEP = 3;

export type DraftLabel = "Last saved" | "Unsaved changes";

export type DraftPayload = {
  title: string;
  description: string;
  questions: Question[];
  sections: Array<{ id: string; title: string; jumpRules?: SectionJumpRule[] }>;
};

export type Checkpoint = {
  label: DraftLabel;
  /** Epoch ms when the checkpoint was written. */
  savedAt: number;
  /** The server's form.updatedAt the editor had when this was written. */
  serverUpdatedAt: string | null;
  payload: DraftPayload;
};

type Stored = { v: 1; checkpoints: Checkpoint[] };

export function draftKey(userId: string, formId: string): string {
  return `qivo:editor-draft:v1:${userId || "anon"}:${formId}`;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readCheckpoints(key: string, storage: StorageLike | null = defaultStorage()): Checkpoint[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<Stored> | null;
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.checkpoints)) return [];
    return parsed.checkpoints.filter(
      (c) => c && (c.label === "Last saved" || c.label === "Unsaved changes") && typeof c.savedAt === "number" && c.payload,
    );
  } catch {
    return [];
  }
}

/**
 * Adds a checkpoint (newest first, last DRAFT_KEEP kept). Skips and logs when the serialized
 * draft is over DRAFT_MAX_BYTES or storage is full. Returns whether it was stored.
 */
export function writeCheckpoint(
  key: string,
  checkpoint: Checkpoint,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  const size = new TextEncoder().encode(JSON.stringify(checkpoint.payload)).length;
  if (size > DRAFT_MAX_BYTES) {
    console.warn(`[editor-draft] skipped: draft is ${size} bytes (limit ${DRAFT_MAX_BYTES}).`);
    return false;
  }
  // A new checkpoint of the same label replaces the previous one of that label, so repeated
  // autosaves do not push the older, different restore points out.
  const existing = readCheckpoints(key, storage).filter((c) => c.label !== checkpoint.label);
  const next = [checkpoint, ...existing].slice(0, DRAFT_KEEP);
  try {
    storage.setItem(key, JSON.stringify({ v: 1, checkpoints: next } satisfies Stored));
    return true;
  } catch (err) {
    console.warn("[editor-draft] could not store draft:", err instanceof Error ? err.name : "error");
    return false;
  }
}

/** Removes the "Unsaved changes" checkpoint(s), keeping "Last saved". */
export function clearUnsaved(key: string, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  const keep = readCheckpoints(key, storage).filter((c) => c.label !== "Unsaved changes");
  try {
    if (keep.length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify({ v: 1, checkpoints: keep } satisfies Stored));
  } catch {
    /* nothing useful to do */
  }
}

/** Removes every stored editor draft (all forms, all users). Called on log out so a shared device keeps none. */
export function clearAllDrafts(storage: StorageLike & Partial<Pick<Storage, "key" | "length">> | null = defaultStorage()): void {
  try {
    if (!storage || typeof storage.length !== "number" || typeof storage.key !== "function") return;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith("qivo:editor-draft:")) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    /* ignore */
  }
}

export function clearDraft(key: string, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** Only the fields the editor saves, so unrelated server-side extras never count as a difference. */
export function questionFingerprint(q: Question): string {
  return JSON.stringify(questionShape(q));
}

function questionShape(q: Question) {
  return {
    id: q.id,
    label: q.label,
    description: q.description ?? null,
    type: q.type,
    required: q.required,
    options: q.options ?? null,
    settings: q.settings ?? null,
    conditions: q.conditions ?? null,
    conditionGroup: q.conditionGroup ?? null,
    imageUrl: q.imageUrl ?? null,
    imageCaption: q.imageCaption ?? null,
    imageAlign: q.imageUrl ? (q.imageAlign ?? null) : null,
    imageWidth: q.imageUrl ? (q.imageWidth ?? null) : null,
  };
}

export function payloadFingerprint(p: DraftPayload): string {
  return JSON.stringify({
    title: p.title,
    description: p.description.trim(),
    questions: p.questions.map(questionShape),
    sections: p.sections.map((s) => ({ id: s.id, title: s.title })),
  });
}

/** The newest "Unsaved changes" checkpoint that is newer than the server copy and differs from it. */
export function findRestorable(
  checkpoints: Checkpoint[],
  server: { updatedAt: string; payload: DraftPayload },
): Checkpoint | null {
  const serverTime = Date.parse(server.updatedAt);
  const serverPrint = payloadFingerprint(server.payload);
  const candidates = checkpoints
    .filter((c) => c.label === "Unsaved changes")
    .sort((a, b) => b.savedAt - a.savedAt);
  for (const c of candidates) {
    // Written against this exact server copy (a failed save leaves updatedAt unchanged), or later
    // than it. Either way the local copy holds work the server never received.
    const sameBase = c.serverUpdatedAt !== null && c.serverUpdatedAt === server.updatedAt;
    if (!sameBase && Number.isFinite(serverTime) && c.savedAt <= serverTime) continue;
    if (payloadFingerprint(c.payload) === serverPrint) continue;
    return c;
  }
  return null;
}

/** True when an "Unsaved changes" checkpoint is newer than the server's updatedAt. */
export function hasNewerUnsavedDraft(key: string, serverUpdatedAt: string, storage: StorageLike | null = defaultStorage()): boolean {
  const serverTime = Date.parse(serverUpdatedAt);
  return readCheckpoints(key, storage).some(
    (c) => c.label === "Unsaved changes" && (!Number.isFinite(serverTime) || c.savedAt > serverTime),
  );
}
