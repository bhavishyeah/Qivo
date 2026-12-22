import { describe, expect, it } from "vitest";
import { as, buildPublishedForm, getPrisma, signupUser } from "./helpers.js";

const opts = (...values: string[]) => values.map((v) => ({ value: v, label: v.toUpperCase() }));

async function seededForm() {
  const owner = await signupUser();
  const form = await buildPublishedForm(
    owner,
    [
      { label: "Plan", type: "SINGLE_CHOICE", options: opts("a", "b", "c") },
      { label: "Tags", type: "MULTIPLE_CHOICE", options: opts("x", "y", "z") },
      { label: "City", type: "SHORT_TEXT" },
    ],
    { collectEmail: false },
  );
  const [plan, tags, city] = form.questionIds as [string, string, string];
  const rows: Array<Record<string, unknown>> = [
    { [plan]: "a", [tags]: ["x"], [city]: "Pune" }, // r1
    { [plan]: "a", [tags]: ["y", "z"], [city]: "Goa" }, // r2
    { [plan]: "b", [tags]: ["x", "y"], [city]: "Pune" }, // r3
    { [plan]: "c", [tags]: [], [city]: "" }, // r4
    { [plan]: "b", [tags]: ["z"], [city]: "Pune" }, // r5
    {}, // r6
  ];
  const prisma = await getPrisma();
  for (let i = 0; i < rows.length; i++) {
    await prisma.formResponse.create({
      data: {
        formId: form.id,
        answers: rows[i] as object,
        submittedAt: new Date(Date.UTC(2026, 0, 1, 10, i)),
      },
    });
  }
  return { owner, api: await as(owner), form, plan, tags, city };
}

const q = (rules: unknown, match?: "all" | "any") =>
  `rules=${encodeURIComponent(JSON.stringify(rules))}${match ? `&match=${match}` : ""}`;

describe("multi-rule filters (real database)", () => {
  it("gives the same AND/OR truth table in the report, the responses list and the draw pool", async () => {
    const { api, form, plan, tags, city } = await seededForm();
    const cases: Array<{ name: string; rules: unknown[]; match: "all" | "any"; expected: number }> = [
      { name: "plan in a,b", rules: [{ questionId: plan, operator: "in", values: ["a", "b"] }], match: "all", expected: 4 },
      {
        name: "plan in a,b AND city Pune",
        rules: [
          { questionId: plan, operator: "in", values: ["a", "b"] },
          { questionId: city, operator: "equals", value: "Pune" },
        ],
        match: "all",
        expected: 3,
      },
      {
        name: "city Pune OR tags has x",
        rules: [
          { questionId: city, operator: "equals", value: "Pune" },
          { questionId: tags, operator: "equals", value: "x" },
        ],
        match: "any",
        expected: 3,
      },
      {
        name: "plan c OR tags has z",
        rules: [
          { questionId: plan, operator: "equals", value: "c" },
          { questionId: tags, operator: "equals", value: "z" },
        ],
        match: "any",
        expected: 3,
      },
      {
        name: "plan in a,b AND tags not in x",
        rules: [
          { questionId: plan, operator: "in", values: ["a", "b"] },
          { questionId: tags, operator: "not_in", values: ["x"] },
        ],
        match: "all",
        expected: 2,
      },
      { name: "plan not a", rules: [{ questionId: plan, operator: "not_equals", value: "a" }], match: "all", expected: 4 },
      { name: "city contains UN", rules: [{ questionId: city, operator: "contains", value: "UN" }], match: "all", expected: 3 },
      { name: "tags not empty", rules: [{ questionId: tags, operator: "not_empty" }], match: "all", expected: 4 },
    ];
    for (const c of cases) {
      const qs = q(c.rules, c.match);
      const report = await api.get(`/api/forms/${form.id}/report?${qs}`);
      expect(report.status, `${c.name}: ${JSON.stringify(report.body)}`).toBe(200);
      expect(report.body.data.sampledCount, `report ${c.name}`).toBe(c.expected);
      expect(report.body.data.filterApplied).toBe(true);
      const list = await api.get(`/api/forms/${form.id}/responses?limit=100&${qs}`);
      expect(list.status, `${c.name}: ${JSON.stringify(list.body)}`).toBe(200);
      expect(list.body.data.responses, `list ${c.name}`).toHaveLength(c.expected);
      const eligible = await api.get(`/api/forms/${form.id}/draws/eligible?${qs}`);
      expect(eligible.status, `${c.name}: ${JSON.stringify(eligible.body)}`).toBe(200);
      expect(eligible.body.data.eligibleCount, `draw ${c.name}`).toBe(c.expected);
    }
  });

  it("pages the filtered responses list with a cursor without skipping or repeating rows", async () => {
    const { api, form, plan } = await seededForm();
    const qs = q([{ questionId: plan, operator: "in", values: ["a", "b"] }]);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 5; i++) {
      const res: { body: { data: { responses: Array<{ id: string }>; nextCursor: string | null } } } = await api.get(
        `/api/forms/${form.id}/responses?limit=2&${qs}${cursor ? `&cursor=${cursor}` : ""}`,
      );
      seen.push(...res.body.data.responses.map((r) => r.id));
      cursor = res.body.data.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
  });

  it("keeps the legacy single-filter parameters working and combines with the date range", async () => {
    const { api, form, city } = await seededForm();
    const legacy = await api.get(
      `/api/forms/${form.id}/report?filterQuestionId=${city}&filterOperator=equals&filterValue=Pune`,
    );
    expect(legacy.status).toBe(200);
    expect(legacy.body.data.sampledCount).toBe(3);
    const dated = await api.get(
      `/api/forms/${form.id}/report?from=2026-01-01T10:02:00.000Z&to=2026-01-01T10:05:00.000Z&${q([
        { questionId: city, operator: "equals", value: "Pune" },
      ])}`,
    );
    expect(dated.status).toBe(200);
    // Only r3 and r5 fall in the range and match.
    expect(dated.body.data.sampledCount).toBe(2);
  });

  it("rejects unknown question ids, bad shapes, too many rules and mixing with the legacy filter", async () => {
    const { api, form, plan, city } = await seededForm();
    const unknown = await api.get(
      `/api/forms/${form.id}/report?${q([{ questionId: "nope", operator: "not_empty" }])}`,
    );
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("UNKNOWN_FILTER_QUESTION");
    expect((await api.get(`/api/forms/${form.id}/responses?${q([{ questionId: "nope", operator: "not_empty" }])}`)).status).toBe(400);
    expect((await api.get(`/api/forms/${form.id}/draws/eligible?${q([{ questionId: "nope", operator: "not_empty" }])}`)).status).toBe(400);

    const six = Array.from({ length: 6 }, () => ({ questionId: plan, operator: "not_empty" }));
    expect((await api.get(`/api/forms/${form.id}/report?${q(six)}`)).status).toBe(400);
    expect((await api.get(`/api/forms/${form.id}/report?rules=%7Bbroken`)).status).toBe(400);
    expect((await api.get(`/api/forms/${form.id}/report?${q([{ questionId: plan, operator: "equals" }])}`)).status).toBe(400);
    // in / not_in are for choice questions only.
    const textIn = await api.get(`/api/forms/${form.id}/report?${q([{ questionId: city, operator: "in", values: ["Pune"] }])}`);
    expect(textIn.status).toBe(400);
    const both = await api.get(
      `/api/forms/${form.id}/report?filterQuestionId=${city}&filterOperator=not_empty&${q([
        { questionId: plan, operator: "not_empty" },
      ])}`,
    );
    expect(both.status).toBe(400);
    expect(both.body.error.code).toBe("INVALID_FILTER_RULES");
  });
});
