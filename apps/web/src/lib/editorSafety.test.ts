// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "./api";
import { flushBatch } from "./autosaveQueue";
import {
  DRAFT_KEEP,
  DRAFT_MAX_BYTES,
  clearAllDrafts,
  clearUnsaved,
  draftKey,
  findRestorable,
  hasNewerUnsavedDraft,
  readCheckpoints,
  writeCheckpoint,
  type Checkpoint,
  type DraftPayload,
} from "./editorDraft";
import { counterText, describeIssue, nearLimit, validateHeader, validateQuestion } from "./editorValidation";
import { describeSaveError } from "./friendlyErrors";
import { FORM_DESCRIPTION_MAX, OPTION_LABEL_MAX, QUESTION_DESCRIPTION_MAX, TEXT_BLOCK_DESCRIPTION_MAX } from "./limits";
import type { Question } from "../types";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const q = (over: Partial<Question> = {}): Question => ({
  id: "q1",
  label: "Consent",
  type: "MULTIPLE_CHOICE",
  required: false,
  options: [{ value: "a", label: "A" }],
  ...over,
});

const payload = (questions: Question[]): DraftPayload => ({ title: "T", description: "", questions, sections: [{ id: "s1", title: "S" }] });

describe("validateQuestion (pre-save pass)", () => {
  it("flags the exact over-limit option", () => {
    const long = "x".repeat(OPTION_LABEL_MAX + 12);
    const issues = validateQuestion(q({ options: [{ value: "a", label: "A" }, { value: "b", label: "B" }, { value: "c", label: long }] }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ field: "option", index: 2, kind: "too_long", length: 512, limit: 500 });
    expect(describeIssue([q()], issues[0]!)).toBe("Question 1: Option 3 is too long (max 500 characters).");
  });

  it("accepts a 500-character option and a 2000-character hint", () => {
    expect(validateQuestion(q({ options: [{ value: "a", label: "y".repeat(500) }], description: "d".repeat(QUESTION_DESCRIPTION_MAX) }))).toEqual([]);
  });

  it("gives text blocks the longer body limit", () => {
    const body = "b".repeat(QUESTION_DESCRIPTION_MAX + 1);
    expect(validateQuestion(q({ type: "TEXT_BLOCK", options: [], description: body }))).toEqual([]);
    expect(validateQuestion(q({ type: "TEXT_BLOCK", options: [], description: "b".repeat(TEXT_BLOCK_DESCRIPTION_MAX + 1) }))[0]?.field).toBe("description");
  });

  it("flags an over-long form description", () => {
    expect(validateHeader({ description: "z".repeat(FORM_DESCRIPTION_MAX + 1) })[0]?.field).toBe("description");
  });

  it("counter text and threshold", () => {
    expect(counterText("Option", 512, 500)).toBe("Option is too long: 512/500");
    expect(counterText("Option", 420, 500)).toBe("420/500");
    expect(nearLimit(399, 500)).toBe(false);
    expect(nearLimit(400, 500)).toBe(true);
  });
});

describe("describeSaveError (friendly server errors)", () => {
  const questions = [q({ id: "a", type: "SHORT_TEXT" }), q({ id: "t", type: "TEXT_BLOCK" }), q({ id: "b" })];
  const tooBig = new ApiRequestError("VALIDATION_ERROR", "Value: Too big: expected string to have <=100 characters", {
    issues: [{ path: ["options", 2, "value"], code: "too_big", limit: 500, kind: "string" }],
  });

  it("names the question number and option", () => {
    expect(describeSaveError(tooBig, { questions, questionId: "b" })).toBe("Question 2, option 3 is too long (max 500 characters).");
  });

  it("never shows raw zod text, even without details", () => {
    const raw = new ApiRequestError("VALIDATION_ERROR", "Value: Too big: expected string to have <=100 characters");
    const message = describeSaveError(raw, { questions, questionId: "b" });
    expect(message).not.toMatch(/Too big|expected string/);
    expect(message).toContain("Question 2");
  });

  it("maps too_small and network failures", () => {
    const small = new ApiRequestError("VALIDATION_ERROR", "x", { issues: [{ path: ["label"], code: "too_small", limit: 1 }] });
    expect(describeSaveError(small, { questions, questionId: "a" })).toBe("Question 1, text cannot be empty.");
    expect(describeSaveError(new TypeError("fetch failed"))).toMatch(/kept on this device/);
  });
});

describe("flushBatch (autosave never blocks or loops on a rejected question)", () => {
  it("saves the questions after a rejected one and reports the failure", async () => {
    const saved: string[] = [];
    const result = await flushBatch([q({ id: "1" }), q({ id: "2" }), q({ id: "3" })], {
      validate: () => null,
      describe: () => "Question 2, option 1 is too long (max 500 characters).",
      save: async (question) => {
        if (question.id === "2") throw new ApiRequestError("VALIDATION_ERROR", "bad");
        saved.push(question.id);
      },
    });
    expect(saved).toEqual(["1", "3"]);
    expect(result.saved).toEqual(["1", "3"]);
    expect([...result.failed.keys()]).toEqual(["2"]);
    expect(result.requeue).toEqual([]);
  });

  it("does not send an over-limit question at all", async () => {
    const save = vi.fn();
    const result = await flushBatch([q({ id: "1", options: [{ value: "a", label: "x".repeat(501) }] })], {
      validate: (question) => (validateQuestion(question).length ? "too long" : null),
      describe: () => "",
      save,
    });
    expect(save).not.toHaveBeenCalled();
    expect(result.failed.get("1")?.message).toBe("too long");
  });

  it("re-queues from the first network failure", async () => {
    const result = await flushBatch([q({ id: "1" }), q({ id: "2" })], {
      validate: () => null,
      describe: () => "",
      save: async () => {
        throw new TypeError("offline");
      },
    });
    expect(result.requeue.map((x) => x.id)).toEqual(["1", "2"]);
  });
});

describe("editor draft checkpoints", () => {
  const key = draftKey("user1", "form1");
  const cp = (label: Checkpoint["label"], savedAt: number, questions: Question[]): Checkpoint => ({
    label,
    savedAt,
    serverUpdatedAt: "2026-12-10T10:00:00.000Z",
    payload: payload(questions),
  });

  it("keys drafts by user and form", () => {
    expect(draftKey("u", "f")).not.toBe(draftKey("v", "f"));
  });

  it("keeps the last 3 checkpoints and one per label", () => {
    const s = memoryStorage();
    writeCheckpoint(key, cp("Last saved", 1, [q()]), s);
    writeCheckpoint(key, cp("Unsaved changes", 2, [q()]), s);
    writeCheckpoint(key, cp("Unsaved changes", 3, [q()]), s);
    const list = readCheckpoints(key, s);
    expect(list.map((c) => c.savedAt)).toEqual([3, 1]);
    expect(list.length).toBeLessThanOrEqual(DRAFT_KEEP);
  });

  it("skips a draft over 2 MB", () => {
    const s = memoryStorage();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const huge = q({ description: "x".repeat(DRAFT_MAX_BYTES + 10) });
    expect(writeCheckpoint(key, cp("Unsaved changes", 1, [huge]), s)).toBe(false);
    expect(readCheckpoints(key, s)).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("counts bytes, not characters, for the 2 MB guard", () => {
    const s = memoryStorage();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // 900k characters of 3-byte text is about 2.7 MB: under 2M characters, over 2 MB.
    const wide = q({ description: "\u20AC".repeat(900_000) });
    expect(writeCheckpoint(key, cp("Unsaved changes", 1, [wide]), s)).toBe(false);
    warn.mockRestore();
  });

  it("clearAllDrafts removes every editor draft and nothing else", () => {
    const map = new Map<string, string>([
      [draftKey("u1", "f1"), "{}"],
      [draftKey("u2", "f2"), "{}"],
      ["other", "keep"],
    ]);
    const store = {
      get length() { return map.size; },
      key: (i: number) => Array.from(map.keys())[i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
    clearAllDrafts(store);
    expect(Array.from(map.keys())).toEqual(["other"]);
  });

  it("offers a newer, different unsaved draft and ignores an identical or older one", () => {
    const server = { updatedAt: "2026-12-10T10:00:00.000Z", payload: payload([q()]) };
    const later = Date.parse(server.updatedAt) + 60_000;
    const changed = cp("Unsaved changes", later, [q({ label: "Changed" })]);
    expect(findRestorable([changed], server)).toBe(changed);
    expect(findRestorable([cp("Unsaved changes", later, [q()])], server)).toBeNull();
    expect(findRestorable([cp("Unsaved changes", later - 120_000, [q({ label: "Old" })])], { ...server, updatedAt: "2026-12-10T10:05:00.000Z" })).toBeNull();
    expect(findRestorable([cp("Last saved", later, [q({ label: "Changed" })])], server)).toBeNull();
  });

  it("clearUnsaved keeps the Last saved checkpoint; preview detects a newer draft", () => {
    const s = memoryStorage();
    writeCheckpoint(key, cp("Last saved", 1, [q()]), s);
    writeCheckpoint(key, cp("Unsaved changes", Date.parse("2026-12-10T11:00:00.000Z"), [q()]), s);
    expect(hasNewerUnsavedDraft(key, "2026-12-10T10:00:00.000Z", s)).toBe(true);
    clearUnsaved(key, s);
    expect(readCheckpoints(key, s).map((c) => c.label)).toEqual(["Last saved"]);
    expect(hasNewerUnsavedDraft(key, "2026-12-10T10:00:00.000Z", s)).toBe(false);
  });
});
