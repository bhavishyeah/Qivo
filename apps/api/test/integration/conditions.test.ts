import { describe, expect, it } from "vitest";
import { as, getPrisma, publicApi, signupUser, BASE_SETTINGS } from "./helpers.js";

const opts = (...values: string[]) => values.map((v) => ({ value: v, label: v.toUpperCase() }));

async function draftWithChoice(multi = false) {
  const user = await signupUser();
  const api = await as(user);
  const created = await api.post("/api/forms", { workspaceId: user.workspaceId, title: "Conditions" });
  const id = created.body.data.form.id as string;
  const add = async (body: object) => {
    const res = await api.post(`/api/forms/${id}/questions`, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data.question.id as string;
  };
  const controller = await add({
    label: "Pick",
    type: multi ? "MULTIPLE_CHOICE" : "SINGLE_CHOICE",
    options: opts("a", "b", "c"),
  });
  const dependant = await add({ label: "Follow up", type: "SHORT_TEXT", required: true });
  await api.patch(`/api/forms/${id}/settings`, BASE_SETTINGS);
  const patch = (qid: string, body: object) => api.patch(`/api/forms/${id}/questions/${qid}`, body);
  return { user, api, id, controller, dependant, patch };
}

describe("multi-value conditions (real database)", () => {
  it("stores a group, rejects bad references, and enforces required only when visible", async () => {
    const { api, id, controller, dependant, patch } = await draftWithChoice();
    const group = { match: "any", rules: [{ questionId: controller, operator: "in", value: ["a", "b"] }] };

    const ok = await patch(dependant, { conditionGroup: group, conditions: null });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const list = await api.get(`/api/forms/${id}/questions`);
    const stored = list.body.data.questions.find((q: { id: string }) => q.id === dependant);
    expect(stored.conditionGroup).toEqual(group);

    // A later question, an unknown id and a value that is not an option are all rejected with a friendly 400.
    const later = await patch(controller, {
      conditionGroup: { match: "any", rules: [{ questionId: dependant, operator: "equals", value: "x" }] },
    });
    expect(later.status).toBe(400);
    const ghost = await patch(dependant, {
      conditionGroup: { match: "any", rules: [{ questionId: "ghost", operator: "equals", value: "x" }] },
    });
    expect(ghost.status).toBe(400);
    const badValue = await patch(dependant, {
      conditionGroup: { match: "any", rules: [{ questionId: controller, operator: "in", value: ["zzz"] }] },
    });
    expect(badValue.status).toBe(400);
    const both = await patch(dependant, {
      conditionGroup: group,
      conditions: [{ questionId: controller, operator: "equals", value: "a" }],
    });
    expect(both.status).toBe(400);

    const published = await api.post(`/api/forms/${id}/publish`);
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    const slug = published.body.data.form.slug as string;
    const pub = await publicApi();
    const url = `/api/forms/public/${slug}/responses`;

    // Controller C hides the dependant, so its required check is skipped.
    expect((await pub.post(url, { answers: { [controller]: "c" } })).status).toBe(201);
    // Controller A shows it, so a missing answer fails.
    expect((await pub.post(url, { answers: { [controller]: "a" } })).status).toBe(400);
    expect((await pub.post(url, { answers: { [controller]: "b", [dependant]: "ok" } })).status).toBe(201);

    const prisma = await getPrisma();
    expect(await prisma.formResponse.count({ where: { formId: id } })).toBe(2);
  });

  it("treats a multiple-choice answer as shown when any selected option is in the set", async () => {
    const { api, id, controller, dependant, patch } = await draftWithChoice(true);
    const set = await patch(dependant, {
      conditionGroup: { match: "any", rules: [{ questionId: controller, operator: "in", value: ["a", "b"] }] },
    });
    expect(set.status).toBe(200);
    const published = await api.post(`/api/forms/${id}/publish`);
    expect(published.status).toBe(200);
    const pub = await publicApi();
    const url = `/api/forms/public/${published.body.data.form.slug as string}/responses`;
    expect((await pub.post(url, { answers: { [controller]: ["c", "b"] } })).status).toBe(400);
    expect((await pub.post(url, { answers: { [controller]: ["c"] } })).status).toBe(201);
  });

  it("blocks publishing while a stored rule points at a deleted question", async () => {
    const { api, id, controller, dependant, patch } = await draftWithChoice();
    await patch(dependant, {
      conditionGroup: { match: "all", rules: [{ questionId: controller, operator: "in", value: ["a"] }] },
    });
    // Deleting the controller leaves the rule dangling; nothing silently removes it.
    const del = await api.delete(`/api/forms/${id}/questions/${controller}`);
    expect(del.status).toBe(200);
    const blocked = await api.post(`/api/forms/${id}/publish`);
    expect(blocked.status).toBe(400);
    expect(JSON.stringify(blocked.body)).toMatch(/condition/i);

    // Removing the condition makes the form publishable again.
    expect((await patch(dependant, { conditionGroup: null })).status).toBe(200);
    expect((await api.post(`/api/forms/${id}/publish`)).status).toBe(200);
  });

  it("keeps a legacy single condition working", async () => {
    const { api, id, controller, dependant, patch } = await draftWithChoice();
    const legacy = await patch(dependant, {
      conditions: [{ questionId: controller, operator: "equals", value: "a" }],
    });
    expect(legacy.status).toBe(200);
    const published = await api.post(`/api/forms/${id}/publish`);
    expect(published.status).toBe(200);
    const pub = await publicApi();
    const url = `/api/forms/public/${published.body.data.form.slug as string}/responses`;
    expect((await pub.post(url, { answers: { [controller]: "b" } })).status).toBe(201);
    expect((await pub.post(url, { answers: { [controller]: "a" } })).status).toBe(400);
  });
});
