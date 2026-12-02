import { describe, expect, it } from "vitest";
import {
  as,
  buildPublishedForm,
  getPrisma,
  publicApi,
  signupUser,
  type QuestionInput,
} from "./helpers.js";

const opts = (...values: string[]) => values.map((v) => ({ value: v, label: v.toUpperCase() }));

const ALL_TYPES: QuestionInput[] = [
  { label: "Intro", type: "TEXT_BLOCK" },
  { label: "Name", type: "SHORT_TEXT", required: true },
  { label: "About", type: "LONG_TEXT" },
  { label: "Mail", type: "EMAIL" },
  { label: "Age", type: "NUMBER" },
  { label: "Born", type: "DATE" },
  { label: "Track", type: "SINGLE_CHOICE", options: opts("a", "b"), settings: { allowOther: true, shuffleOptions: true } },
  { label: "Topics", type: "MULTIPLE_CHOICE", options: opts("x", "y", "z"), settings: { allowOther: true } },
  { label: "City", type: "DROPDOWN", options: opts("pune", "delhi") },
  { label: "Stars", type: "RATING", settings: { min: 1, max: 5 } },
  { label: "Agree", type: "YES_NO" },
  { label: "Phone", type: "PHONE" },
  { label: "Site", type: "URL" },
  { label: "Resume", type: "FILE_UPLOAD" },
  { label: "Sign", type: "SIGNATURE" },
  { label: "Scale", type: "LINEAR_SCALE", settings: { min: 1, max: 7 } },
  { label: "Skills", type: "MULTI_ENTRY" },
  { label: "At", type: "TIME" },
  {
    label: "Rate rows",
    type: "MULTIPLE_CHOICE_GRID",
    settings: { rows: opts("r1", "r2"), columns: opts("c1", "c2"), requireEachRow: false },
  },
  {
    label: "Tick rows",
    type: "CHECKBOX_GRID",
    settings: { rows: opts("r1", "r2"), columns: opts("c1", "c2") },
  },
];

describe("form builder, publishing and public submission", () => {
  it("builds a form with every question type and publishes a FormVersion", async () => {
    const user = await signupUser();
    const form = await buildPublishedForm(user, ALL_TYPES);
    expect(form.questionIds).toHaveLength(ALL_TYPES.length);

    const prisma = await getPrisma();
    const versions = await prisma.formVersion.findMany({ where: { formId: form.id } });
    expect(versions.length).toBeGreaterThanOrEqual(1);
    const stored = versions[versions.length - 1]!.schema as {
      sections: { questions: { type: string }[] }[];
    };
    const types = stored.sections.flatMap((s) => s.questions.map((q) => q.type));
    for (const q of ALL_TYPES) expect(types).toContain(q.type);

    const api = await as(user);
    const list = await api.get(`/api/forms/${form.id}/versions`);
    expect(list.status).toBe(200);
    expect(list.body.data.versions.length).toBeGreaterThanOrEqual(1);
  });

  it("serves the published form publicly and hides drafts", async () => {
    const user = await signupUser();
    const api = await as(user);
    const pub = await publicApi();
    const form = await buildPublishedForm(user, [{ label: "Name", type: "SHORT_TEXT" }]);

    const ok = await pub.get(`/api/forms/public/${form.slug}`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.form.title).toBe("Integration form");
    expect(ok.body.data.form).not.toHaveProperty("ownerId");

    const draft = await api.post("/api/forms", { workspaceId: user.workspaceId, title: "Still a draft" });
    const draftSlug = draft.body.data.form.slug as string;
    expect((await pub.get(`/api/forms/public/${draftSlug}`)).status).toBe(404);
    expect((await pub.get("/api/forms/public/no-such-form")).status).toBe(404);
  });

  it("accepts a valid submission for every answerable type", async () => {
    const user = await signupUser();
    const form = await buildPublishedForm(user, ALL_TYPES.filter((q) => !["FILE_UPLOAD", "SIGNATURE"].includes(q.type)));
    const ids = form.questionIds;
    const idOf = (label: string) => ids[ALL_TYPES.filter((q) => !["FILE_UPLOAD", "SIGNATURE"].includes(q.type)).findIndex((q) => q.label === label)]!;
    const pub = await publicApi();
    const res = await pub.post(`/api/forms/public/${form.slug}/responses`, {
      answers: {
        [idOf("Name")]: "Asha",
        [idOf("About")]: "Hello there",
        [idOf("Mail")]: "asha@example.com",
        [idOf("Age")]: 21,
        [idOf("Born")]: "2005-04-01",
        [idOf("Track")]: "__other__:Robotics",
        [idOf("Topics")]: ["x", "z"],
        [idOf("City")]: "pune",
        [idOf("Stars")]: 4,
        [idOf("Agree")]: "yes",
        [idOf("Phone")]: "+919876543210",
        [idOf("Site")]: "https://example.com",
        [idOf("Scale")]: 6,
        [idOf("Skills")]: ["js", "sql"],
        [idOf("At")]: "14:30",
        [idOf("Rate rows")]: { r1: "c1", r2: "c2" },
        [idOf("Tick rows")]: { r1: ["c1", "c2"], r2: [] },
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const prisma = await getPrisma();
    const rows = await prisma.formResponse.findMany({ where: { formId: form.id } });
    expect(rows).toHaveLength(1);
    expect((rows[0]!.answers as Record<string, unknown>)[idOf("Track")]).toBe("__other__:Robotics");
  });

  it("rejects invalid submissions and stores nothing", async () => {
    const user = await signupUser();
    const form = await buildPublishedForm(user, [
      { label: "Name", type: "SHORT_TEXT", required: true },
      { label: "Track", type: "SINGLE_CHOICE", options: opts("a", "b"), settings: { allowOther: true } },
      { label: "Mail", type: "EMAIL" },
    ]);
    const [name, track, mail] = form.questionIds as [string, string, string];
    const pub = await publicApi();
    const url = `/api/forms/public/${form.slug}/responses`;

    const missing = await pub.post(url, { answers: { [track]: "a" } });
    expect(missing.status).toBe(400);
    const unknown = await pub.post(url, { answers: { [name]: "A", [track]: "nope" } });
    expect(unknown.status).toBe(400);
    const emptyOther = await pub.post(url, { answers: { [name]: "A", [track]: "__other__:   " } });
    expect(emptyOther.status).toBe(400);
    const badMail = await pub.post(url, { answers: { [name]: "A", [mail]: "not-an-email" } });
    expect(badMail.status).toBe(400);
    const notObject = await pub.post(url, { answers: "nope" });
    expect(notObject.status).toBe(400);

    const prisma = await getPrisma();
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(0);

    const good = await pub.post(url, { answers: { [name]: "A", [track]: "b" } });
    expect(good.status).toBe(201);
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(1);
  });

  it("stops at capacity 5 when 20 submissions arrive in parallel", async () => {
    const user = await signupUser();
    const form = await buildPublishedForm(
      user,
      [{ label: "Name", type: "SHORT_TEXT", required: true }],
      { capacity: { enabled: true, limit: 5 } },
    );
    const pub = await publicApi();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        pub.post(`/api/forms/public/${form.slug}/responses`, {
          answers: { [form.questionIds[0]!]: `Person ${i}` },
        }),
      ),
    );
    const created = results.filter((r) => r.status === 201);
    const full = results.filter((r) => r.status === 409);
    expect(created).toHaveLength(5);
    expect(full).toHaveLength(15);
    expect(full[0]!.body.error.code).toBe("FORM_FULL");
    const prisma = await getPrisma();
    expect(await prisma.formResponse.count({ where: { formId: form.id } })).toBe(5);
  });
});
