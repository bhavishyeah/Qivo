import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createFormSchema,
  createQuestionSchema,
  reorderQuestionsSchema,
  updateFormSchema,
  updateQuestionSchema,
  updateSectionSchema,
} from "./form.schemas.js";
import { zodErrorMessage, zodIssueDetails } from "../../utils/zodMessage.js";
import { stripRichText } from "../../utils/stripRichText.js";
import { parseGridConfig } from "./questionTypes.js";

const opt = (label: string) => ({ value: label.toLowerCase().replace(/\s+/g, "_"), label });

function fail(schema: z.ZodType, input: unknown) {
  const r = schema.safeParse(input);
  if (r.success) throw new Error("expected a validation failure");
  return r.error;
}

describe("raised form-builder caps", () => {
  it("accepts a 500-character option (value derived from the label) and rejects 501", () => {
    const long = "I agree to the terms ".repeat(30).slice(0, 500);
    expect(updateQuestionSchema.safeParse({ options: [opt(long)] }).success).toBe(true);
    const err = fail(updateQuestionSchema, { options: [opt("a"), opt("b"), opt(`${long}x`)] });
    const detail = zodIssueDetails(err)[0]!;
    expect(detail.path.slice(0, 2)).toEqual(["options", 2]);
    expect(detail).toMatchObject({ code: "too_big", limit: 500, kind: "string" });
  });

  it("friendly messages never echo raw zod text", () => {
    const err = fail(updateQuestionSchema, { options: [opt("x".repeat(600))] });
    const message = zodErrorMessage(err);
    expect(message).toBe("Option 1 text is too long (max 500 characters).");
    expect(message).not.toMatch(/Too big|expected string/);
    expect(zodIssueDetails(err)[0]!.message).toBe(message);
  });

  it("question label 500, hint 2000, text block body 5000", () => {
    expect(createQuestionSchema.safeParse({ type: "SHORT_TEXT", label: "l".repeat(500) }).success).toBe(true);
    expect(createQuestionSchema.safeParse({ type: "SHORT_TEXT", label: "l".repeat(501) }).success).toBe(false);
    expect(updateQuestionSchema.safeParse({ type: "SHORT_TEXT", description: "d".repeat(2000) }).success).toBe(true);
    const hint = fail(updateQuestionSchema, { type: "SHORT_TEXT", description: "d".repeat(2001) });
    expect(zodIssueDetails(hint)[0]).toMatchObject({ path: ["description"], limit: 2000 });
    expect(updateQuestionSchema.safeParse({ type: "TEXT_BLOCK", description: "d".repeat(5000) }).success).toBe(true);
    expect(updateQuestionSchema.safeParse({ type: "TEXT_BLOCK", description: "d".repeat(5001) }).success).toBe(false);
  });

  it("up to 200 options and 500 questions in a reorder", () => {
    const many = Array.from({ length: 200 }, (_, i) => opt(`Option ${i}`));
    expect(updateQuestionSchema.safeParse({ options: many }).success).toBe(true);
    expect(updateQuestionSchema.safeParse({ options: [...many, opt("one more")] }).success).toBe(false);
    const ids = Array.from({ length: 500 }, (_, i) => `q_${i}`);
    expect(reorderQuestionsSchema.safeParse({ questionIds: ids }).success).toBe(true);
    const tooMany = fail(reorderQuestionsSchema, { questionIds: [...ids, "q_x"] });
    expect(zodErrorMessage(tooMany)).toBe("Question list has too many items (max 500).");
  });

  it("form title 200, description 5000, section title 200", () => {
    expect(createFormSchema.safeParse({ workspaceId: "w", title: "t".repeat(200), description: "d".repeat(5000) }).success).toBe(true);
    expect(updateFormSchema.safeParse({ description: "d".repeat(5001) }).success).toBe(false);
    expect(updateFormSchema.safeParse({ title: "t".repeat(201) }).success).toBe(false);
    expect(updateSectionSchema.safeParse({ title: "s".repeat(200) }).success).toBe(true);
    expect(updateSectionSchema.safeParse({ title: "s".repeat(201) }).success).toBe(false);
  });

  it("grid row/column labels up to 200", () => {
    const rows = [{ value: "row_1", label: "r".repeat(200) }];
    const columns = [{ value: "col_1", label: "c".repeat(200) }];
    expect(parseGridConfig({ rows, columns })).not.toBeNull();
    expect(parseGridConfig({ rows: [{ value: "row_1", label: "r".repeat(201) }], columns })).toBeNull();
  });
});

describe("whitespace in descriptions", () => {
  const text = "Official Registration & Contribution Form\n\nAn evening for every course\n    - indented line\n\tTabbed  two  spaces";

  it("zod trims only the ends and keeps inner newlines, tabs and runs of spaces", () => {
    const parsed = updateFormSchema.parse({ description: `\n${text}\n\n` });
    expect(parsed.description).toBe(text);
    const q = updateQuestionSchema.parse({ type: "SHORT_TEXT", description: `  ${text}  ` });
    expect(q.description).toBe(text);
  });

  it("stripRichText keeps newlines and multiple spaces (CSV, webhooks, email)", () => {
    expect(stripRichText(text)).toBe(text);
    expect(stripRichText("**Bold**\n\n    _x_  __u__")).toBe("Bold\n\n    _x_  u");
  });
});
