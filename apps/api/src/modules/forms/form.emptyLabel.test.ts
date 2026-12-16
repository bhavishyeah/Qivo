import { describe, expect, it } from "vitest";
import { assertQuestionsTitled, labelForStatus } from "./questionTitles.js";
import { createQuestionSchema, updateQuestionSchema, updateSectionSchema } from "./form.schemas.js";
import { plainQuestionLabel } from "../../utils/stripRichText.js";
describe("empty question labels (drafts)", () => {
  it("allows an empty label on create and update", () => {
    expect(createQuestionSchema.safeParse({ label: "", type: "SHORT_TEXT" }).success).toBe(true);
    expect(createQuestionSchema.safeParse({ label: "   ", type: "SHORT_TEXT" }).success).toBe(true);
    expect(updateQuestionSchema.safeParse({ label: "" }).success).toBe(true);
    expect(updateSectionSchema.safeParse({ title: "" }).success).toBe(true);
  });
  it("still rejects labels over the limit", () => {
    expect(createQuestionSchema.safeParse({ label: "x".repeat(501), type: "SHORT_TEXT" }).success).toBe(false);
  });
  it("blocks publishing with a friendly list of untitled questions", () => {
    expect(() => assertQuestionsTitled([{ label: "A" }, { label: "" }])).toThrow("Question 2 has no title");
    expect(() => assertQuestionsTitled([{ label: "" }, { label: "ok" }, { label: " " }])).toThrow(
      "Question 1, Question 3 have no title",
    );
    try {
      assertQuestionsTitled([{ label: "" }]);
    } catch (e) {
      expect((e as Error).name).toBe("FORM_NOT_READY");
    }
  });
  it("does not touch existing forms whose label is the literal text Untitled question", () => {
    expect(() => assertQuestionsTitled([{ label: "Untitled question" }])).not.toThrow();
    expect(plainQuestionLabel("Untitled question")).toBe("Untitled question");
  });
  it("uses a plain fallback for empty labels in emails, webhooks and errors", () => {
    expect(plainQuestionLabel("")).toBe("Untitled question");
    expect(plainQuestionLabel(undefined)).toBe("Untitled question");
    expect(plainQuestionLabel("**Bold** name")).toBe("Bold name");
  });
  it("stores the fallback label instead of an empty one on published forms", () => {
    expect(labelForStatus("  ", "PUBLISHED")).toBe("Untitled question");
    expect(labelForStatus("", "DRAFT")).toBe("");
    expect(labelForStatus("", "PUBLISHED", "TEXT_BLOCK")).toBe("");
    expect(labelForStatus("", "PUBLISHED", "IMAGE_BLOCK")).toBe("");
    expect(labelForStatus("", "PUBLISHED", "SHORT_TEXT")).toBe("Untitled question");
    expect(labelForStatus(" Name ", "PUBLISHED")).toBe("Name");
  });
});