import { describe, expect, it } from "vitest";
import { as, buildPublishedForm, getPrisma, grantPass, publicApi, signupUser } from "./helpers.js";

describe("webhooks", () => {
  it("rejects loopback and private webhook targets", async () => {
    const owner = await signupUser();
    await grantPass(owner);
    const form = await buildPublishedForm(owner, [{ label: "Name", type: "SHORT_TEXT" }]);
    const api = await as(owner);
    for (const url of ["https://127.0.0.1/hook", "https://10.0.0.5/hook", "http://example.com/hook"]) {
      const res = await api.post(`/api/forms/${form.id}/webhooks`, { url });
      expect(res.status, url).toBe(400);
    }
  });

  it("records a delivery row when a response is submitted", async () => {
    const owner = await signupUser();
    const form = await buildPublishedForm(owner, [{ label: "Name", type: "SHORT_TEXT" }]);
    const prisma = await getPrisma();
    // Created directly so the test needs no DNS lookup for the SSRF check.
    const webhook = await prisma.webhook.create({
      data: {
        formId: form.id,
        url: "https://hooks.invalid/qivo",
        secret: "whsec_integration",
        createdById: owner.id,
        events: ["response.created"],
      },
    });

    const pub = await publicApi();
    const res = await pub.post(`/api/forms/public/${form.slug}/responses`, {
      answers: { [form.questionIds[0]!]: "Asha" },
    });
    expect(res.status).toBe(201);

    let deliveries = await prisma.webhookDelivery.findMany({ where: { webhookId: webhook.id } });
    for (let i = 0; i < 50 && !deliveries.some((d) => d.status !== "pending"); i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      deliveries = await prisma.webhookDelivery.findMany({ where: { webhookId: webhook.id } });
    }
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]!.event).toBe("response.created");
    expect(JSON.stringify(deliveries[0]!.payload)).toContain("Asha");

    const listed = await (await as(owner)).get(`/api/forms/${form.id}/webhooks/${webhook.id}/deliveries`);
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
  });
});
