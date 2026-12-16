import { describe, expect, it } from "vitest";
import { as, signupUser, BASE_SETTINGS } from "./helpers.js";

async function twoSectionForm() {
  const user = await signupUser();
  const api = await as(user);
  const created = await api.post("/api/forms", { workspaceId: user.workspaceId, title: "Sections" });
  const id = created.body.data.form.id as string;
  const q1 = await api.post(`/api/forms/${id}/questions`, {
    label: "Pick",
    type: "SINGLE_CHOICE",
    options: [{ value: "a", label: "A" }, { value: "b", label: "B" }],
  });
  expect(q1.status, JSON.stringify(q1.body)).toBe(201);
  const s2 = await api.post(`/api/forms/${id}/sections`, { title: "Venue" });
  expect(s2.status, JSON.stringify(s2.body)).toBe(201);
  const section2 = s2.body.data.section.id as string;
  const q2 = await api.post(`/api/forms/${id}/questions`, { label: "Follow up", type: "SHORT_TEXT", sectionId: section2 });
  expect(q2.status, JSON.stringify(q2.body)).toBe(201);
  await api.patch(`/api/forms/${id}/settings`, BASE_SETTINGS);
  const load = async () => {
    const res = await api.get(`/api/forms/${id}`);
    return res.body.data.form.schema.sections as Array<{
      id: string;
      title: string;
      questions: Array<{ id: string }>;
      jumpRules?: unknown[];
    }>;
  };
  const sections = await load();
  return { api, id, load, s1: sections[0]!.id, s2: section2, q1: q1.body.data.question.id as string, q2: q2.body.data.question.id as string };
}

describe("section reorder (real database)", () => {
  it("moves whole sections with their questions and ids intact", async () => {
    const { api, id, load, s1, s2, q1, q2 } = await twoSectionForm();
    const res = await api.post(`/api/forms/${id}/sections/reorder`, { sectionIds: [s2, s1] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const sections = await load();
    expect(sections.map((s) => s.id)).toEqual([s2, s1]);
    expect(sections[0]!.questions.map((q) => q.id)).toEqual([q2]);
    expect(sections[1]!.questions.map((q) => q.id)).toEqual([q1]);
    expect(sections.map((s) => s.title)).toEqual(["Venue", "Default section"]);
  });

  it("rejects a list that is not every section exactly once", async () => {
    const { api, id, load, s1, s2 } = await twoSectionForm();
    for (const sectionIds of [[s1], [s1, s1], [s1, "ghost"], [s1, s2, "extra"]]) {
      const res = await api.post(`/api/forms/${id}/sections/reorder`, { sectionIds });
      expect(res.status, JSON.stringify(sectionIds)).toBe(400);
    }
    expect((await load()).map((s) => s.id)).toEqual([s1, s2]);
  });

  it("blocks publishing while a skip rule goes back, then allows it once fixed", async () => {
    const { api, id, s1, s2, q1 } = await twoSectionForm();
    const rule = await api.patch(`/api/forms/${id}/sections/${s1}`, {
      title: "Section 1",
      jumpRules: [{ questionId: q1, operator: "equals", value: "a", target: s2 }],
    });
    expect(rule.status, JSON.stringify(rule.body)).toBe(200);
    expect((await api.post(`/api/forms/${id}/sections/reorder`, { sectionIds: [s2, s1] })).status).toBe(200);
    const blocked = await api.post(`/api/forms/${id}/publish`);
    expect(blocked.status).toBe(400);
    expect(JSON.stringify(blocked.body)).toContain("skip rule that goes back");
    expect((await api.post(`/api/forms/${id}/sections/reorder`, { sectionIds: [s1, s2] })).status).toBe(200);
    const published = await api.post(`/api/forms/${id}/publish`);
    expect(published.status, JSON.stringify(published.body)).toBe(200);
  });

  it("blocks publishing while a condition refers to a question that now comes later", async () => {
    const { api, id, s1, s2, q1, q2 } = await twoSectionForm();
    const set = await api.patch(`/api/forms/${id}/questions/${q2}`, {
      conditionGroup: { match: "any", rules: [{ questionId: q1, operator: "in", value: ["a"] }] },
      conditions: null,
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect((await api.post(`/api/forms/${id}/sections/reorder`, { sectionIds: [s2, s1] })).status).toBe(200);
    const blocked = await api.post(`/api/forms/${id}/publish`);
    expect(blocked.status).toBe(400);
    expect(JSON.stringify(blocked.body)).toContain("earlier");
    // The rule is kept, never silently dropped.
    const list = await api.get(`/api/forms/${id}/questions`);
    const stored = list.body.data.questions.find((q: { id: string }) => q.id === q2);
    expect(stored.conditionGroup.rules).toHaveLength(1);
  });
});
