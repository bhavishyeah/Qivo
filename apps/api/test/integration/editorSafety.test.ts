import { describe, expect, it } from "vitest";
import { as, BASE_SETTINGS, getPrisma, publicApi, signupUser } from "./helpers.js";

const opt = (label: string) => ({ value: label.toLowerCase().replace(/\s+/g, "_"), label });

async function draftForm() {
  const user = await signupUser();
  const api = await as(user);
  const created = await api.post("/api/forms", { workspaceId: user.workspaceId, title: "Registration" });
  expect(created.status).toBe(201);
  const formId = created.body.data.form.id as string;
  const ids: string[] = [];
  for (const label of ["Name", "Course", "Consent"]) {
    const res = await api.post(`/api/forms/${formId}/questions`, {
      label,
      type: label === "Name" ? "SHORT_TEXT" : "MULTIPLE_CHOICE",
      ...(label === "Name" ? {} : { options: [opt("Option 1")] }),
    });
    expect(res.status).toBe(201);
    ids.push(res.body.data.question.id as string);
  }
  return { user, api, formId, ids };
}

describe("form editor save safety", () => {
  it("a rejected option write stores nothing, returns a friendly message with details, and keeps every saved question", async () => {
    const { api, formId, ids } = await draftForm();
    const consentId = ids[2]!;
    const ok = await api.patch(`/api/forms/${formId}/questions/${consentId}`, {
      label: "Consent",
      options: [opt("I agree"), opt("I do not agree")],
    });
    expect(ok.status).toBe(200);

    const before = await getPrisma().then((p) => p.form.findUnique({ where: { id: formId } }));
    const tooLong = "I consent to the processing of my personal data for the purposes of this event. ".repeat(8);
    const rejected = await api.patch(`/api/forms/${formId}/questions/${consentId}`, {
      label: "Consent",
      options: [opt("I agree"), opt("I do not agree"), opt(tooLong)],
    });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error.message).toBe("Option 3 text is too long (max 500 characters).");
    expect(rejected.body.error.message).not.toMatch(/Too big|expected string/);
    const issue = rejected.body.error.details.issues[0];
    expect(issue.path.slice(0, 2)).toEqual(["options", 2]);
    expect(issue).toMatchObject({ code: "too_big", limit: 500 });

    // Nothing changed on the server: same schema, same updatedAt, all questions still there.
    const after = await getPrisma().then((p) => p.form.findUnique({ where: { id: formId } }));
    expect(after!.schema).toEqual(before!.schema);
    expect(after!.updatedAt.toISOString()).toBe(before!.updatedAt.toISOString());
    const list = await api.get(`/api/forms/${formId}/questions`);
    expect(list.status).toBe(200);
    expect(list.body.data.questions.map((q: { id: string }) => q.id)).toEqual(ids);
    const saved = list.body.data.questions[2];
    expect(saved.options.map((o: { label: string }) => o.label)).toEqual(["I agree", "I do not agree"]);

    // A 500-character option (the new cap) saves.
    const fits = await api.patch(`/api/forms/${formId}/questions/${consentId}`, {
      options: [opt(tooLong.slice(0, 500))],
    });
    expect(fits.status).toBe(200);
  });

  it("concurrent question edits and creation never lose each other (row lock)", async () => {
    const { api, formId, ids } = await draftForm();
    const results = await Promise.all([
      ...ids.map((id, i) => api.patch(`/api/forms/${formId}/questions/${id}`, { label: `Edited ${i}` })),
      api.post(`/api/forms/${formId}/questions`, { label: "Added", type: "SHORT_TEXT" }),
      api.post(`/api/forms/${formId}/questions`, { label: "Added 2", type: "SHORT_TEXT" }),
      api.patch(`/api/forms/${formId}/settings`, { ...BASE_SETTINGS }),
    ]);
    for (const r of results) expect([200, 201]).toContain(r.status);
    const list = await api.get(`/api/forms/${formId}/questions`);
    const labels = list.body.data.questions.map((q: { label: string }) => q.label);
    expect(labels).toEqual(expect.arrayContaining(["Edited 0", "Edited 1", "Edited 2", "Added", "Added 2"]));
    expect(labels).toHaveLength(5);
  });

  it("reads are lenient: values stored before a cap (or above it) still load in the editor, preview and live form", async () => {
    const { api, formId, ids } = await draftForm();
    const prisma = await getPrisma();
    const row = await prisma.form.findUnique({ where: { id: formId } });
    const schema = row!.schema as { sections: { questions: { id: string; options?: unknown; description?: string }[] }[] };
    const huge = "x".repeat(1200);
    for (const s of schema.sections) {
      for (const q of s.questions) {
        if (q.id === ids[2]) {
          q.options = [opt("ok"), { value: huge, label: huge }];
          q.description = "d".repeat(9000);
        }
      }
    }
    await prisma.form.update({ where: { id: formId }, data: { schema: schema as never, description: "z".repeat(9000) } });

    const form = await api.get(`/api/forms/${formId}`);
    expect(form.status).toBe(200);
    expect(form.body.data.form.description).toHaveLength(9000);
    const list = await api.get(`/api/forms/${formId}/questions`);
    expect(list.status).toBe(200);
    expect(list.body.data.questions[2].options[1].label).toBe(huge);

    // Editing another question of that form still works (no full-schema re-validation on write).
    const other = await api.patch(`/api/forms/${formId}/questions/${ids[0]}`, { label: "Full name" });
    expect(other.status).toBe(200);

    await api.patch(`/api/forms/${formId}/settings`, { ...BASE_SETTINGS });
    const published = await api.post(`/api/forms/${formId}/publish`);
    expect(published.status).toBe(200);
    const pub = await (await publicApi()).get(`/api/forms/public/${published.body.data.form.slug}`);
    expect(pub.status).toBe(200);
    const pubQuestions = pub.body.data.form.schema?.sections?.flatMap((s: { questions: unknown[] }) => s.questions)
      ?? pub.body.data.form.sections?.flatMap((s: { questions: unknown[] }) => s.questions);
    expect(JSON.stringify(pubQuestions)).toContain(huge);
  });

  it("round-trips a description with blank lines, tabs and 4-space indents unchanged", async () => {
    const { api, formId, ids } = await draftForm();
    const text = "Official Registration & Contribution Form\n\nAn evening for every course\n    - indented four\n\tTabbed  two  spaces\n\n\nEnd";
    const desc = await api.patch(`/api/forms/${formId}`, { description: `\n${text}\n` });
    expect(desc.status).toBe(200);
    const qd = await api.patch(`/api/forms/${formId}/questions/${ids[0]}`, { description: text });
    expect(qd.status).toBe(200);
    const block = await api.post(`/api/forms/${formId}/questions`, { label: "About", type: "TEXT_BLOCK", description: text });
    expect(block.status).toBe(201);

    const form = await api.get(`/api/forms/${formId}`);
    expect(form.body.data.form.description).toBe(text);
    const list = await api.get(`/api/forms/${formId}/questions`);
    expect(list.body.data.questions[0].description).toBe(text);
    expect(list.body.data.questions[3].description).toBe(text);

    await api.patch(`/api/forms/${formId}/settings`, { ...BASE_SETTINGS });
    const published = await api.post(`/api/forms/${formId}/publish`);
    const pub = await (await publicApi()).get(`/api/forms/public/${published.body.data.form.slug}`);
    expect(pub.status).toBe(200);
    expect(pub.body.data.form.description).toBe(text);
    expect(JSON.stringify(pub.body.data.form)).toContain(JSON.stringify(text).slice(1, -1));
  });
  it("enforces the 2000-char hint cap on a description-only PATCH and the sections-per-form cap", async () => {
    const { api, formId, ids } = await draftForm();
    const long = "x".repeat(2001);
    const rejected = await api.patch(`/api/forms/${formId}/questions/${ids[0]}`, { description: long });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error.details.issues[0]).toMatchObject({ path: ["description"], code: "too_big", limit: 2000 });
    const ok = await api.patch(`/api/forms/${formId}/questions/${ids[0]}`, { description: "x".repeat(2000) });
    expect(ok.status).toBe(200);
    let last = 201;
    for (let i = 0; i < 100 && last === 201; i++) {
      last = (await api.post(`/api/forms/${formId}/sections`, { title: `S${i}` })).status;
    }
    expect(last).toBe(400);
  });
});
