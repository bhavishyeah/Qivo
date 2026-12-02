import { describe, expect, it } from "vitest";
import { PASSWORD, as, buildPublishedForm, getPrisma, publicApi, signupUser } from "./helpers.js";

describe("account deletion and data export", () => {
  it("deletes the account and every row it solely owns", async () => {
    const owner = await signupUser();
    const form = await buildPublishedForm(owner, [{ label: "Name", type: "SHORT_TEXT" }]);
    const pub = await publicApi();
    const submit = await pub.post(`/api/forms/public/${form.slug}/responses`, {
      answers: { [form.questionIds[0]!]: "Asha" },
    });
    expect(submit.status).toBe(201);

    const prisma = await getPrisma();
    const api = await as(owner);
    const wrongEmail = await api.delete("/api/auth/me", { email: "other@it.test", password: PASSWORD });
    expect(wrongEmail.status).toBe(400);
    const wrongPassword = await api.delete("/api/auth/me", { email: owner.email, password: "nope-nope-nope" });
    expect(wrongPassword.status).toBe(403);
    expect(await prisma.user.count({ where: { id: owner.id } })).toBe(1);

    const gone = await api.delete("/api/auth/me", { email: owner.email, password: PASSWORD });
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);

    expect(await prisma.user.count({ where: { id: owner.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: owner.id } })).toBe(0);
    expect(await prisma.workspaceMember.count({ where: { userId: owner.id } })).toBe(0);
    expect(await prisma.workspace.count({ where: { id: owner.workspaceId } })).toBe(0);
    expect(await prisma.form.count({ where: { workspaceId: owner.workspaceId } })).toBe(0);
    expect(await prisma.formVersion.count({ where: { formId: form.id } })).toBe(0);
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(0);
    expect((await api.get("/api/auth/me")).status).toBe(401);
  });

  it("blocks deletion for a sole owner whose workspace has other members", async () => {
    const owner = await signupUser();
    const member = await signupUser();
    const prisma = await getPrisma();
    await prisma.workspaceMember.create({
      data: { workspaceId: owner.workspaceId, userId: member.id, role: "EDITOR" },
    });
    const api = await as(owner);
    const res = await api.delete("/api/auth/me", { email: owner.email, password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("SOLE_OWNER_BLOCKED");
    expect(await prisma.user.count({ where: { id: owner.id } })).toBe(1);
    expect(await prisma.workspace.count({ where: { id: owner.workspaceId } })).toBe(1);
  });

  it("hands forms a member created in someone else's workspace to that workspace's owner", async () => {
    const owner = await signupUser();
    const member = await signupUser();
    const prisma = await getPrisma();
    await prisma.workspaceMember.create({
      data: { workspaceId: owner.workspaceId, userId: member.id, role: "EDITOR" },
    });
    const memberApi = await as(member);
    const created = await memberApi.post("/api/forms", { workspaceId: owner.workspaceId, title: "Made by member" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const formId = created.body.data.form.id as string;

    const del = await memberApi.delete("/api/auth/me", { email: member.email, password: PASSWORD });
    expect(del.status, JSON.stringify(del.body)).toBe(200);
    const form = await prisma.form.findUniqueOrThrow({ where: { id: formId } });
    expect(form.ownerId).toBe(owner.id);
  });

  it("exports the user's own data without secrets", async () => {
    const owner = await signupUser();
    const other = await signupUser();
    const form = await buildPublishedForm(owner, [{ label: "Favourite colour", type: "SHORT_TEXT" }]);
    const otherForm = await buildPublishedForm(other, [{ label: "Secret question", type: "SHORT_TEXT" }]);
    const pub = await publicApi();
    await pub.post(`/api/forms/public/${form.slug}/responses`, {
      answers: { [form.questionIds[0]!]: "Indigo" },
    });
    await pub.post(`/api/forms/public/${otherForm.slug}/responses`, {
      answers: { [otherForm.questionIds[0]!]: "not yours" },
    });

    const res = await (await as(owner)).get("/api/auth/me/export");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const text = JSON.stringify(res.body);
    expect(text).toContain(owner.email);
    expect(text).toContain("Favourite colour");
    expect(text).toContain("Indigo");
    expect(text).not.toContain("not yours");
    expect(text).not.toContain("Secret question");
    expect(text).not.toMatch(/passwordHash|tokenHash/);
  });
});
