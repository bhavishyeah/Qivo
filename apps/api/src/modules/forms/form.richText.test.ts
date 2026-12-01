import { describe, expect, it } from "vitest";
import { buildConfirmationAnswerList, validateSubmission } from "./form.service.js";
import { createQuestionSchema } from "./form.schemas.js";
import { buildResponseCreatedPayload } from "../../services/webhookDelivery.js";

const FORMATTED = "**Your name** [help](https://a.com)";

function schemaWith(questions: Array<Record<string, unknown>>) {
  return {
    version: 1,
    sections: [{ id: "s1", title: "S", questions }],
    settings: { collectEmail: false, allowMultipleResponses: true },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe("rich text in question labels: plain output", () => {
  it("confirmation email lists the plain label, not the markers", () => {
    const list = buildConfirmationAnswerList(
      [
        { id: "q1", label: FORMATTED, type: "SHORT_TEXT", required: false },
        { id: "q2", label: "Rate (1*5)", type: "SHORT_TEXT", required: false },
      ] as never,
      { q1: "Ann", q2: "4" },
    );
    expect(list).toEqual([
      { label: "Your name help", value: "Ann" },
      { label: "Rate (1*5)", value: "4" },
    ]);
  });

  it("piped tokens in a confirmation label resolve to the referenced PLAIN label", () => {
    const list = buildConfirmationAnswerList(
      [
        { id: "question_a", label: "**Team**", type: "SHORT_TEXT", required: false },
        { id: "question_b", label: "Size of {{question_a}}", type: "SHORT_TEXT", required: false },
      ] as never,
      { question_b: "5" },
    );
    expect(list[0]!.label).toBe("Size of [Team]");
  });

  it("required-answer errors name the plain label", () => {
    const schema = schemaWith([{ id: "q1", label: FORMATTED, type: "SHORT_TEXT", required: true }]);
    expect(() => validateSubmission(schema, {})).toThrow("Answer required for question: Your name help");
  });

  it("invalid-answer errors name the plain label", () => {
    const schema = schemaWith([{ id: "q1", label: "**Score**", type: "RATING", required: false, settings: { min: 1, max: 5 } }]);
    expect(() => validateSubmission(schema, { q1: 9 })).toThrow(/Invalid answer for "Score"/);
  });
});

describe("webhook payload", () => {
  it("questions carries plain labels and questionsRaw the stored markup", () => {
    const payload = buildResponseCreatedPayload({
      formId: "f",
      formTitle: "t",
      responseId: "r",
      submittedAt: new Date(0),
      answers: { q1: "x" },
      questions: [
        { id: "q1", label: "**Bold** [x](https://a.com)" },
        { id: "q2", label: "Rate (1*5)" },
      ],
    });
    expect(payload.questions).toEqual({ q1: "Bold x", q2: "Rate (1*5)" });
    expect(payload.questionsRaw).toEqual({ q1: "**Bold** [x](https://a.com)", q2: "Rate (1*5)" });
    expect(payload.answersLabeled).toEqual({ q1: "x" });
  });
});

describe("length limits count the raw string", () => {
  const base = { type: "SHORT_TEXT", required: false };
  it("accepts a 500 character label made of markers and rejects 501", () => {
    expect(createQuestionSchema.safeParse({ ...base, label: "*".repeat(500) }).success).toBe(true);
    expect(createQuestionSchema.safeParse({ ...base, label: "*".repeat(501) }).success).toBe(false);
  });
  it("stores markup as typed (no stripping, no new rejections)", () => {
    const parsed = createQuestionSchema.safeParse({
      ...base,
      label: FORMATTED,
      description: "__u__ *i* \\*literal\\*",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.label).toBe(FORMATTED);
      expect(parsed.data.description).toBe("__u__ *i* \\*literal\\*");
    }
  });
});
