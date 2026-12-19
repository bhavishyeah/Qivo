import { describe, expect, it } from "vitest";
import { as, buildPublishedForm, getPrisma, publicApi, signupUser, type TestUser } from "./helpers.js";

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

  it("one-draw-per-form flag: off by default, a friendly 409 on the second draw when on", async () => {
    const { drawConfig } = await import("../../src/modules/forms/draw.service.js");
    const owner = await signupUser();
    const api = await as(owner);
    const form = await formWithResponses(owner, ["a@it.test", "b@it.test", "c@it.test"]);
    expect((await api.get(`/api/forms/${form.id}/draws`)).body.data.oneDrawPerForm).toBe(false);
    expect((await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(201);
    expect((await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(201);
    drawConfig.oneDrawPerForm = true;
    try {
      expect((await api.get(`/api/forms/${form.id}/draws`)).body.data.oneDrawPerForm).toBe(true);
      const blocked = await api.post(`/api/forms/${form.id}/draws`, { winnerCount: 1, filters: {} });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe("DRAW_ALREADY_DONE");
      const fresh = await formWithResponses(owner, ["d@it.test"]);
      expect((await api.post(`/api/forms/${fresh.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(201);
      expect((await api.post(`/api/forms/${fresh.id}/draws`, { winnerCount: 1, filters: {} })).status).toBe(409);
    } finally {
      drawConfig.oneDrawPerForm = false;
    }
  });

  it("one entry per email dedupes repeat submitters", async () => {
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
