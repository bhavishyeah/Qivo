import { describe, expect, it } from "vitest";
import { as, buildPublishedForm, getPrisma, platformAdminUser, publicApi, signupUser } from "./helpers.js";

async function reportableForm() {
  const owner = await signupUser();
  const form = await buildPublishedForm(owner, [{ label: "Name", type: "SHORT_TEXT" }]);
  return { owner, form };
}

describe("public form reports", () => {
  it("keeps one report per IP per form per day", async () => {
    const { form } = await reportableForm();
    const pub = await publicApi();
    const url = `/api/public/forms/${form.slug}/report`;
    const first = await pub.post(url, { reason: "SPAM" }, "10.1.0.1");
    const again = await pub.post(url, { reason: "SPAM" }, "10.1.0.1");
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    const prisma = await getPrisma();
    expect(await prisma.formReport.count({ where: { formId: form.id } })).toBe(1);
    const row = await prisma.formReport.findFirstOrThrow({ where: { formId: form.id } });
    expect(row.ipHash).not.toContain("10.1.0.1");
  });

  it("rate limits a single IP after 5 reports in an hour", async () => {
    const pub = await publicApi();
    const forms = await Promise.all(Array.from({ length: 6 }, () => reportableForm()));
    const statuses: number[] = [];
    for (const { form } of forms) {
      const res = await pub.post(`/api/public/forms/${form.slug}/report`, { reason: "SPAM" }, "10.2.0.1");
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 5)).toEqual([201, 201, 201, 201, 201]);
    expect(statuses[5]).toBe(429);
  });

  it("flags a form once 3 distinct IPs report it as a scam, and shows it to platform admins", async () => {
    const { form } = await reportableForm();
    const pub = await publicApi();
    const url = `/api/public/forms/${form.slug}/report`;
    const prisma = await getPrisma();

    await pub.post(url, { reason: "SCAM" }, "10.3.0.1");
    await pub.post(url, { reason: "SCAM" }, "10.3.0.1");
    await pub.post(url, { reason: "SCAM" }, "10.3.0.2");
    expect((await prisma.form.findUniqueOrThrow({ where: { id: form.id } })).flaggedAt).toBeNull();

    await pub.post(url, { reason: "SCAM" }, "10.3.0.3");
    expect((await prisma.form.findUniqueOrThrow({ where: { id: form.id } })).flaggedAt).not.toBeNull();
    const publicView = await pub.get(`/api/forms/public/${form.slug}`);
    expect(publicView.body.data.form.flagged).toBe(true);

    const admin = await platformAdminUser("admin@it.test");
    const list = await (await as(admin)).get("/api/admin/reports?status=OPEN");
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(JSON.stringify(list.body)).toContain(form.id);

    const regular = await signupUser();
    expect((await (await as(regular)).get("/api/admin/reports")).status).toBe(403);
  });

  it("answers a honeypot hit like a success without storing anything", async () => {
    const { form } = await reportableForm();
    const pub = await publicApi();
    const res = await pub.post(
      `/api/public/forms/${form.slug}/report`,
      { reason: "SPAM", website: "http://bot.example" },
      "10.4.0.1",
    );
    expect(res.status).toBe(201);
    const prisma = await getPrisma();
    expect(await prisma.formReport.count({ where: { formId: form.id } })).toBe(0);
  });
});
