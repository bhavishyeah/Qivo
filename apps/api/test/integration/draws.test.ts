import { describe, expect, it } from "vitest";
import { as, BASE_SETTINGS, buildPublishedForm, getPrisma, publicApi, signupUser, type TestUser } from "./helpers.js";

async function formWithResponses(owner: TestUser, emails: string[]) {
  const form = await buildPublishedForm(owner, [
    { label: "Name", type: "SHORT_TEXT" },
    { label: "Email", type: "EMAIL" },
  ]);
  const pub = await publicApi();
  for (let i = 0; i < emails.length; i++) {
    const res = await pub.post(
      `/api/forms/public/${form.slug}/responses`,
      { answers: { [form.questionIds[0]!]: `Person ${i}`, [form.questionIds[1]!]: emails[i] } },
      `10.9.${Math.floor(i / 200)}.${i % 200}`,
    );
    if (res.status !== 201 && res.status !== 200) throw new Error(`submit: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return form;
}

describe("lucky draw", () => {
  it("draws distinct winners, saves the draw, lists it and shows winner rows", async () => {
    const owner = await signupUser();
    const api = await as(owner);
    const form = await formWithResponses(owner, Array.from({ length: 12 }, (_, i) => `p${i}@it.test`));

    const eligible = await api.get(`/api/forms/${form.id}/draws/eligible`);
    expect(eligible.status).toBe(200);
    expect(eligible.body.data).toMatchObject({ eligibleCount: 12, collectsEmail: true, collectsPayment: false });

    const draw = await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 6, filters: {} });
    expect(draw.status).toBe(201);
    const winners = draw.body.data.winners as Array<{ responseId: string; responseNumber: number; email: string; answers: unknown }>;
    expect(winners).toHaveLength(6);
    expect(new Set(winners.map((w) => w.responseId)).size).toBe(6);
    for (const w of winners) {
      expect(w.responseNumber).toBeGreaterThanOrEqual(1);
      expect(w.responseNumber).toBeLessThanOrEqual(12);
    }
    expect(draw.body.data.draw).toMatchObject({ winnerCount: 6, eligibleCount: 12, drawnBy: "Test User" });

    const list = await api.get(`/api/forms/${form.id}/draws`);
    expect(list.body.data.draws).toHaveLength(1);
    const detail = await api.get(`/api/forms/${form.id}/draws/${draw.body.data.draw.id}`);
    expect(detail.body.data.winners.map((w: { responseId: string }) => w.responseId)).toEqual(winners.map((w) => w.responseId));

    // Winners-only response filter.
    const only = await api.get(`/api/forms/${form.id}/responses?winnersOnly=1&limit=100`);
    expect(only.body.data.responses.map((r: { id: string }) => r.id).sort()).toEqual(winners.map((w) => w.responseId).sort());
    // The list carries the stable submission number used for "Response #N".
    const numbers = only.body.data.responses.map((r: { responseNumber: number }) => r.responseNumber);
    expect(numbers.every((n: unknown) => typeof n === "number" && n >= 1 && n <= 12)).toBe(true);

    // Excluding previous winners leaves 6; asking for 7 is a clear 400.
    const excl = await api.get(`/api/forms/${form.id}/draws/eligible?excludePreviousWinners=1`);
    expect(excl.body.data.eligibleCount).toBe(6);
    const tooMany = await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 7, filters: { excludePreviousWinners: true } });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error).toMatchObject({ code: "DRAW_NOT_ENOUGH_ELIGIBLE", details: { eligibleCount: 6 } });
    const second = await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 6, filters: { excludePreviousWinners: true } });
    expect(second.status).toBe(201);
    const all = new Set([...winners.map((w) => w.responseId), ...second.body.data.winners.map((w: { responseId: string }) => w.responseId)]);
    expect(all.size).toBe(12);
    const none = await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: { excludePreviousWinners: true } });
    expect(none.body.error.code).toBe("DRAW_NO_ELIGIBLE");

    // Replace one winner: same position, new response, still distinct.
    const replaced = await api.post(`/api/forms/${form.id}/draws/${draw.body.data.draw.id}/replace`, { responseId: winners[2]!.responseId });
    expect(replaced.status).toBe(200);
    const after = replaced.body.data.winners.map((w: { responseId: string }) => w.responseId);
    expect(after[2]).not.toBe(winners[2]!.responseId);
    expect(new Set(after).size).toBe(6);

    // A response deleted after the draw is reported, not dropped.
    const prisma = await getPrisma();
    await prisma.formResponse.delete({ where: { id: after[0] } });
    const stale = await api.get(`/api/forms/${form.id}/draws/${draw.body.data.draw.id}`);
    expect(stale.body.data.winners[0]).toMatchObject({ deleted: true });

    // Audit entries carry ids and counts only.
    const logs = await prisma.auditLog.findMany({ where: { entityId: form.id, action: "FORM_DRAW_CREATED" } });
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(logs[0]!.metadata as object).sort()).toEqual(["drawId", "eligibleCount", "winnerCount"]);

    const del = await api.delete(`/api/forms/${form.id}/draws/${draw.body.data.draw.id}`);
    expect(del.status).toBe(200);
    expect((await api.get(`/api/forms/${form.id}/draws`)).body.data.draws).toHaveLength(1);
  });

  it("draw mode: defaults to multiple, once blocks a second draw and a replace (409), multiple re-enables", async () => {
    const owner = await signupUser();
    const api = await as(owner);
    const form = await formWithResponses(owner, ["a@it.test", "b@it.test", "c@it.test"]);
    expect((await api.get(`/api/forms/${form.id}/draws`)).body.data.mode).toBe("multiple");
    expect((await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(201);
    expect((await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(201);
    // Switching to once after draws exist is allowed and locks further draws.
    const set = await api.patch(`/api/forms/${form.id}/draws/settings`, { mode: "once" });
    expect(set.status).toBe(200);
    expect(set.body.data).toEqual({ mode: "once" });
    const list = await api.get(`/api/forms/${form.id}/draws`);
    expect(list.body.data.mode).toBe("once");
    const blocked = await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: {} });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("DRAW_ALREADY_DONE");
    const drawId = list.body.data.draws[0].id as string;
    const winner = (await api.get(`/api/forms/${form.id}/draws/${drawId}`)).body.data.winners[0].responseId as string;
    const replace = await api.post(`/api/forms/${form.id}/draws/${drawId}/replace`, { responseId: winner });
    expect(replace.status).toBe(409);
    expect(replace.body.error.code).toBe("DRAW_ALREADY_DONE");
    // The saved draw is still readable.
    expect((await api.get(`/api/forms/${form.id}/draws/${drawId}`)).status).toBe(200);
    // Back to multiple: drawing works again.
    expect((await api.patch(`/api/forms/${form.id}/draws/settings`, { mode: "multiple" })).status).toBe(200);
    expect((await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(201);
    // A fresh form in once mode allows exactly one draw.
    const fresh = await formWithResponses(owner, ["d@it.test"]);
    expect((await api.patch(`/api/forms/${fresh.id}/draws/settings`, { mode: "once" })).status).toBe(200);
    expect((await api.post(`/api/forms/${fresh.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(201);
    expect((await api.post(`/api/forms/${fresh.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(409);
    // Bad bodies are rejected; the audit log holds ids and values only.
    expect((await api.patch(`/api/forms/${fresh.id}/draws/settings`, { mode: "twice" })).status).toBe(400);
    const prisma = await getPrisma();
    const logs = await prisma.auditLog.findMany({ where: { entityId: fresh.id, action: "FORM_DRAW_MODE_CHANGED" } });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.metadata).toEqual({ from: "multiple", to: "once" });
  });
  it("draw mode role matrix: owner, admin, editor and editor share may change it; viewers and strangers may not", async () => {
    const owner = await signupUser();
    const admin = await signupUser();
    const editor = await signupUser();
    const viewer = await signupUser();
    const shareEditor = await signupUser();
    const shareViewer = await signupUser();
    const stranger = await signupUser();
    const form = await formWithResponses(owner, ["m@it.test"]);
    const prisma = await getPrisma();
    await prisma.workspaceMember.create({ data: { workspaceId: owner.workspaceId, userId: admin.id, role: "ADMIN" } });
    await prisma.workspaceMember.create({ data: { workspaceId: owner.workspaceId, userId: editor.id, role: "EDITOR" } });
    await prisma.workspaceMember.create({ data: { workspaceId: owner.workspaceId, userId: viewer.id, role: "VIEWER" } });
    const ownerApi = await as(owner);
    expect((await ownerApi.post(`/api/forms/${form.id}/shares`, { email: shareEditor.email, role: "EDITOR" })).status).toBe(201);
    expect((await ownerApi.post(`/api/forms/${form.id}/shares`, { email: shareViewer.email, role: "VIEWER" })).status).toBe(201);
    for (const u of [owner, admin, editor, shareEditor]) {
      const a = await as(u);
      const res = await a.patch(`/api/forms/${form.id}/draws/settings`, { mode: "once" });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect((await a.patch(`/api/forms/${form.id}/draws/settings`, { mode: "multiple" })).status).toBe(200);
    }
    for (const u of [viewer, shareViewer]) {
      const a = await as(u);
      expect((await a.patch(`/api/forms/${form.id}/draws/settings`, { mode: "once" })).status).toBe(403);
      expect((await a.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(403);
      expect((await a.get(`/api/forms/${form.id}/draws`)).status).toBe(403);
    }
    expect((await (await as(stranger)).patch(`/api/forms/${form.id}/draws/settings`, { mode: "once" })).status).toBe(404);
    // Nothing changed for the refused callers.
    expect((await ownerApi.get(`/api/forms/${form.id}/draws`)).body.data.mode).toBe("multiple");
  });
  it("draw mode is kept by settings saves, duplicates and version restores, hidden from the public payload, and reset for template instances", async () => {
    const owner = await signupUser();
    const api = await as(owner);
    const form = await formWithResponses(owner, ["k@it.test"]);
    expect((await api.patch(`/api/forms/${form.id}/draws/settings`, { mode: "once" })).status).toBe(200);
    // Saving other settings keeps it.
    const save = await api.patch(`/api/forms/${form.id}/settings`, { ...BASE_SETTINGS, collectEmail: true });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect((await api.get(`/api/forms/${form.id}/draws`)).body.data.mode).toBe("once");
    // The owner payload carries it; the public payload does not.
    const owned = await api.get(`/api/forms/${form.id}`);
    expect(JSON.stringify(owned.body)).toContain('"luckyDraw":{"mode":"once"}');
    const pub = await (await publicApi()).get(`/api/forms/public/${form.slug}`);
    expect(pub.status).toBe(200);
    expect(JSON.stringify(pub.body)).not.toContain("luckyDraw");
    // A duplicate keeps the mode.
    const dup = await api.post(`/api/forms/${form.id}/duplicate`, {});
    expect(dup.status, JSON.stringify(dup.body)).toBe(201);
    const dupId = dup.body.data.form.id as string;
    expect((await api.get(`/api/forms/${dupId}/draws`)).body.data.mode).toBe("once");
    // A version restore brings back the snapshot's mode.
    const prisma = await getPrisma();
    const row = await prisma.form.findUniqueOrThrow({ where: { id: form.id } });
    await prisma.formVersion.create({
      data: { formId: form.id, versionNumber: 9001, schema: row.schema as object, title: row.title, createdBy: owner.id },
    });
    expect((await api.patch(`/api/forms/${form.id}/draws/settings`, { mode: "multiple" })).status).toBe(200);
    const restored = await api.post(`/api/forms/${form.id}/versions/9001/restore`, {});
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect((await api.get(`/api/forms/${form.id}/draws`)).body.data.mode).toBe("once");
    // A custom template made from it starts new forms in the default mode.
    const tpl = await api.post(`/api/forms/${form.id}/save-as-template`, { name: "Draw template" });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(201);
    const inst = await api.post(`/api/forms/from-template`, { workspaceId: owner.workspaceId, title: "From template", templateId: tpl.body.data.template.id });
    expect(inst.status, JSON.stringify(inst.body)).toBe(201);
    expect((await api.get(`/api/forms/${inst.body.data.form.id}/draws`)).body.data.mode).toBe("multiple");
  });  it("one entry per email dedupes repeat submitters", async () => {
    const owner = await signupUser();
    const api = await as(owner);
    const form = await formWithResponses(owner, ["a@it.test", "A@it.test", "b@it.test", "b@it.test", "c@it.test"]);
    const res = await api.get(`/api/forms/${form.id}/draws/eligible?oneEntryPerEmail=1`);
    expect(res.body.data.eligibleCount).toBe(3);
    const draw = await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 3, filters: { oneEntryPerEmail: true } });
    const emails = draw.body.data.winners.map((w: { answers: Record<string, string> }) => w.answers[form.questionIds[1]!]!.toLowerCase());
    expect(new Set(emails).size).toBe(3);
  });

  it("verified-payment filter counts only verified manual UPI payments", async () => {
    const owner = await signupUser();
    const api = await as(owner);
    const form = await formWithResponses(owner, ["x@it.test", "y@it.test", "z@it.test"]);
    const prisma = await getPrisma();
    const rows = await prisma.formResponse.findMany({ where: { formId: form.id } });
    await prisma.formResponse.update({
      where: { id: rows[0]!.id },
      data: { metadata: { manualPayment: { status: "verified", utr: "123456789012" } } },
    });
    await prisma.formResponse.update({
      where: { id: rows[1]!.id },
      data: { metadata: { manualPayment: { status: "pending", utr: "123456789013" } } },
    });
    const res = await api.get(`/api/forms/${form.id}/draws/eligible?verifiedPaymentOnly=1`);
    expect(res.body.data.eligibleCount).toBe(1);
  });

  it("viewers get 403, strangers 404", async () => {
    const owner = await signupUser();
    const viewer = await signupUser();
    const stranger = await signupUser();
    const form = await formWithResponses(owner, ["v@it.test"]);
    const prisma = await getPrisma();
    await prisma.workspaceMember.create({ data: { workspaceId: owner.workspaceId, userId: viewer.id, role: "VIEWER" } });
    const asViewer = await as(viewer);
    expect((await asViewer.post(`/api/forms/${form.id}/draws`, { winnerCount: 1 })).status).toBe(403);
    expect((await asViewer.get(`/api/forms/${form.id}/draws`)).status).toBe(403);
    expect((await (await as(stranger)).get(`/api/forms/${form.id}/draws`)).status).toBe(404);
  });

  it("draws from thousands of responses and rate-limits at 20 per hour", async () => {
    const owner = await signupUser();
    const api = await as(owner);
    const form = await formWithResponses(owner, ["seed@it.test"]);
    const prisma = await getPrisma();
    await prisma.formResponse.createMany({
      data: Array.from({ length: 3000 }, (_, i) => ({ formId: form.id, answers: { [form.questionIds[0]!]: `Bulk ${i}` } })),
    });
    const started = Date.now();
    const big = await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 25, filters: {} });
    expect(big.status).toBe(201);
    expect(big.body.data.draw.eligibleCount).toBe(3001);
    expect(Date.now() - started).toBeLessThan(5000);

    // Concurrent draws all succeed and each stays internally distinct.
    const parallel = await Promise.all(
      Array.from({ length: 4 }, () => api.post(`/api/forms/${form.id}/draws`, { winnerCount: 10, filters: { excludePreviousWinners: true } })),
    );
    const seen = new Set<string>();
    for (const r of parallel) {
      expect(r.status).toBe(201);
      for (const w of r.body.data.winners) {
        expect(seen.has(w.responseId)).toBe(false);
        seen.add(w.responseId);
      }
    }
    const statuses: number[] = [];
    for (let i = 0; i < 16; i++) statuses.push((await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1 })).status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(15);
    expect(statuses.at(-1)).toBe(429);
  });
});
