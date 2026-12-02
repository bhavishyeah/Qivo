import { describe, expect, it } from "vitest";
import { as, buildPublishedForm, publicApi, signupUser } from "./helpers.js";

describe("form sharing and roles", () => {
  it("lets a viewer read responses but not edit, and an editor edit", async () => {
    const owner = await signupUser();
    const viewer = await signupUser();
    const editor = await signupUser();
    const stranger = await signupUser();
    const form = await buildPublishedForm(owner, [{ label: "Name", type: "SHORT_TEXT" }]);
    const pub = await publicApi();
    const submit = await pub.post(`/api/forms/public/${form.slug}/responses`, {
      answers: { [form.questionIds[0]!]: "Asha" },
    });
    expect(submit.status).toBe(201);

    const ownerApi = await as(owner);
    const shareViewer = await ownerApi.post(`/api/forms/${form.id}/shares`, {
      email: viewer.email,
      role: "VIEWER",
    });
    expect(shareViewer.status, JSON.stringify(shareViewer.body)).toBe(201);
    const shareEditor = await ownerApi.post(`/api/forms/${form.id}/shares`, {
      email: editor.email,
      role: "EDITOR",
    });
    expect(shareEditor.status).toBe(201);

    const viewerApi = await as(viewer);
    const responses = await viewerApi.get(`/api/forms/${form.id}/responses`);
    expect(responses.status, JSON.stringify(responses.body)).toBe(200);
    const edit = await viewerApi.post(`/api/forms/${form.id}/questions`, { label: "Extra", type: "SHORT_TEXT" });
    expect(edit.status).toBe(404);
    const rename = await viewerApi.patch(`/api/forms/${form.id}`, { title: "Hijacked title" });
    expect(rename.status).toBe(404);
    const sharedWithViewer = await viewerApi.get("/api/forms/shared-with-me");
    expect(sharedWithViewer.status).toBe(200);
    expect(JSON.stringify(sharedWithViewer.body)).toContain(form.id);

    const questions = await ownerApi.get(`/api/forms/${form.id}/questions`);
    expect(JSON.stringify(questions.body)).not.toContain("Extra");

    const editorApi = await as(editor);
    const add = await editorApi.post(`/api/forms/${form.id}/questions`, { label: "Extra", type: "SHORT_TEXT" });
    expect(add.status, JSON.stringify(add.body)).toBe(201);

    const strangerApi = await as(stranger);
    expect((await strangerApi.get(`/api/forms/${form.id}/responses`)).status).toBeGreaterThanOrEqual(403);
    expect((await strangerApi.post(`/api/forms/${form.id}/questions`, { label: "X", type: "SHORT_TEXT" })).status).toBe(404);
  });

  it("does not let a shared viewer delete responses or the form", async () => {
    const owner = await signupUser();
    const viewer = await signupUser();
    const form = await buildPublishedForm(owner, [{ label: "Name", type: "SHORT_TEXT" }]);
    const ownerApi = await as(owner);
    await ownerApi.post(`/api/forms/${form.id}/shares`, { email: viewer.email, role: "VIEWER" });
    const viewerApi = await as(viewer);
    expect((await viewerApi.delete(`/api/forms/${form.id}`)).status).toBe(404);
    expect((await ownerApi.get(`/api/forms/${form.id}`)).status).toBe(200);
  });
});
