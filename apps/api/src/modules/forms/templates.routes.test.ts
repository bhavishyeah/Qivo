import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import templatesRouter from "./templates.routes.js";
import { TEMPLATES } from "./templates.js";
// The public gallery API: no auth, cached, never exposes internal ids.
let server: ReturnType<express.Application["listen"]>;
let base = "";
beforeAll(async () => {
  const app = express();
  app.use("/api/templates", templatesRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/templates`;
});
afterAll(() => {
  server.close();
});
describe("public templates routes", () => {
  it("lists the six templates with a cache header", async () => {
    const res = await fetch(base);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    const body = (await res.json()) as { data: { templates: Array<{ id: string; questionCount: number }> } };
    expect(body.data.templates.map((t) => t.id)).toEqual(TEMPLATES.map((t) => t.id));
    expect(body.data.templates.every((t) => t.questionCount > 0)).toBe(true);
  });
  it("returns a preview without internal ids", async () => {
    const res = await fetch(`${base}/event-attendance`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("Roll number");
    expect(text).not.toContain("att_q1");
    expect(text).not.toContain("att_s1");
  });
  it("404s for an unknown template", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
  });
});
