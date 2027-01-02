import { describe, expect, it } from "vitest";
import { createQuestionSchema } from "./form.schemas.js";
import { QUESTIONS_PER_FORM_MAX, SECTION_TITLE_MAX } from "./limits.js";
import { sanitizePoster } from "./poster.js";
import { TEMPLATES, buildTemplatePreview } from "./templates.js";
describe("built-in templates", () => {
  it("has six templates with unique ids", () => {
    expect(TEMPLATES).toHaveLength(6);
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(6);
  });
  for (const t of TEMPLATES) {
    describe(t.id, () => {
      const questions = t.schema.sections.flatMap((s) => s.questions);
      it("has at least one section and stays inside the limits", () => {
        expect(t.schema.sections.length).toBeGreaterThan(0);
        expect(questions.length).toBeGreaterThan(0);
        expect(questions.length).toBeLessThanOrEqual(QUESTIONS_PER_FORM_MAX);
        for (const s of t.schema.sections) {
          expect(s.title.length).toBeGreaterThan(0);
          expect(s.title.length).toBeLessThanOrEqual(SECTION_TITLE_MAX);
        }
      });
      it("uses unique static section and question ids", () => {
        const ids = [...t.schema.sections.map((s) => s.id), ...questions.map((q) => q.id)];
        expect(new Set(ids).size).toBe(ids.length);
      });
      it("has questions that pass the create-question schema", () => {
        for (const q of questions) {
          const parsed = createQuestionSchema.safeParse({
            label: q.label,
            description: q.description,
            type: q.type,
            required: q.required,
            options: q.options,
            settings: q.settings,
          });
          expect(parsed.success, `${t.id}: ${q.label}`).toBe(true);
          expect(q.label.trim().length).toBeGreaterThan(0);
        }
      });
      it("gives choice questions at least two options", () => {
        for (const q of questions) {
          if (["SINGLE_CHOICE", "MULTIPLE_CHOICE", "DROPDOWN"].includes(q.type)) {
            expect(q.options?.length ?? 0).toBeGreaterThanOrEqual(2);
          }
        }
      });
      it("has a poster tagline that survives sanitizing, and no event date", () => {
        const poster = t.schema.settings.poster;
        expect(poster?.tagline).toBeTruthy();
        expect(sanitizePoster(poster)).toEqual(poster);
        expect(poster?.startsAt).toBeUndefined();
      });
      it("keeps hasPayment in step with the payment config", () => {
        expect(t.hasPayment).toBe(t.schema.settings.payment?.enabled === true);
        if (t.hasPayment) {
          expect(t.paymentNote).toBeTruthy();
          expect(t.schema.settings.payment?.mode).toBe("fixed");
        }
      });
      it("previews without internal ids", () => {
        const preview = buildTemplatePreview({
          id: t.id,
          name: t.name,
          description: t.description,
          category: t.category,
          custom: false,
          paymentNote: t.paymentNote,
          schema: t.schema,
        });
        expect(preview.questionCount).toBe(questions.length);
        expect(JSON.stringify(preview)).not.toContain(questions[0]?.id ?? "__none__");
      });
    });
  }
  it("includes a roll number question in event-attendance", () => {
    const t = TEMPLATES.find((x) => x.id === "event-attendance");
    const labels = t?.schema.sections.flatMap((s) => s.questions.map((q) => q.label)) ?? [];
    expect(labels).toContain("Roll number");
  });
});
