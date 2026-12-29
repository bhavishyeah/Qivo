import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
});

const prismaMock = vi.hoisted(() => ({
  formResponse: { findMany: vi.fn(), findFirst: vi.fn() },
}));
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));

const { listMyRegistrations, getMyRegistration } = await import("./registrations.service.js");

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    submittedAt: new Date("2026-12-10T10:00:00Z"),
    metadata: null,
    answers: { q1: "Asha", secret_gone: "x" },
    payment: null,
    form: {
      slug: "event",
      title: "Event",
      status: "PUBLISHED",
      deletedAt: null,
      workspace: { name: "Club", logoUrl: null },
      schema: {
        settings: { responseEditing: "disabled" },
        sections: [{ questions: [{ id: "q1", label: "Name", type: "SHORT_TEXT" }] }],
      },
    },
    ...overrides,
  };
}

beforeEach(() => vi.clearAllMocks());

describe("listMyRegistrations", () => {
  it("scopes the query to the caller and orders newest first", async () => {
    prismaMock.formResponse.findMany.mockResolvedValue([]);
    await listMyRegistrations("u1", { limit: 30 });
    const args = prismaMock.formResponse.findMany.mock.calls[0]![0];
    expect(args.where).toMatchObject({ respondentId: "u1", form: { deletedAt: null } });
    expect(args.orderBy).toEqual([{ submittedAt: "desc" }, { id: "desc" }]);
    expect(args.take).toBe(31);
  });

  it("returns an empty list with no cursor (empty state)", async () => {
    prismaMock.formResponse.findMany.mockResolvedValue([]);
    expect(await listMyRegistrations("u1", { limit: 30 })).toEqual({ items: [], nextCursor: null });
  });

  it("paginates with a keyset cursor and never exposes ids, answers or organiser identity", async () => {
    prismaMock.formResponse.findMany.mockResolvedValue([row("r3"), row("r2"), row("r1")]);
    const page = await listMyRegistrations("u1", { limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toEqual(expect.any(String));
    const item = page.items[0]!;
    expect(item).toMatchObject({ responseId: "r3", form: { slug: "event", status: "open" }, canEdit: false });
    expect(JSON.stringify(item)).not.toMatch(/answers|ownerId|formId/);

    prismaMock.formResponse.findMany.mockResolvedValue([]);
    await listMyRegistrations("u1", { limit: 2, cursor: page.nextCursor! });
    expect(prismaMock.formResponse.findMany.mock.calls[1]![0].where.OR).toHaveLength(2);
  });

  it("rejects an invalid cursor with VALIDATION_ERROR", async () => {
    await expect(listMyRegistrations("u1", { limit: 5, cursor: "!!!" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 400,
    });
  });

  it("derives payment status and form open/closed state", async () => {
    prismaMock.formResponse.findMany.mockResolvedValue([
      row("r1", { payment: { status: "verified", amount: 50000, currency: "INR" } }),
      row("r2", { metadata: { manualPayment: { status: "rejected", amount: 100 } } }),
      row("r3", {
        form: {
          slug: "old",
          title: "Old",
          status: "CLOSED",
          deletedAt: null,
          workspace: { name: "Club", logoUrl: null },
          schema: { settings: {}, sections: [] },
        },
      }),
    ]);
    const { items } = await listMyRegistrations("u1", { limit: 10 });
    expect(items[0]!.payment).toMatchObject({ kind: "razorpay", status: "paid", amount: 50000 });
    expect(items[1]!.payment).toMatchObject({ kind: "manual", status: "rejected" });
    expect(items[2]!.form.status).toBe("closed");
  });
});

describe("getMyRegistration", () => {
  it("looks up by id AND respondent, and a miss is 404 (never 403)", async () => {
    prismaMock.formResponse.findFirst.mockResolvedValue(null);
    await expect(getMyRegistration("u1", "someone-elses")).rejects.toMatchObject({ status: 404 });
    expect(prismaMock.formResponse.findFirst.mock.calls[0]![0].where).toEqual({
      id: "someone-elses",
      respondentId: "u1",
    });
  });

  it("returns only answers to questions that exist in the current schema", async () => {
    prismaMock.formResponse.findFirst.mockResolvedValue(row("r1"));
    const detail = await getMyRegistration("u1", "r1");
    expect(detail.answers).toEqual({ q1: "Asha" });
    expect(detail.questions).toEqual([{ id: "q1", label: "Name", type: "SHORT_TEXT" }]);
    expect(detail).not.toHaveProperty("editToken");
  });

  it("offers editing only while the window is open", async () => {
    const editable = row("r1", {
      submittedAt: new Date(),
      form: {
        slug: "event",
        title: "Event",
        status: "PUBLISHED",
        deletedAt: null,
        workspace: { name: "Club", logoUrl: null },
        schema: { settings: { responseEditing: "timed", responseEditMinutes: 30 }, sections: [] },
      },
    });
    prismaMock.formResponse.findFirst.mockResolvedValue(editable);
    const detail = await getMyRegistration("u1", "r1");
    expect(detail.canEdit).toBe(true);
    expect(detail.editWindowEndsAt).toEqual(expect.any(String));
  });
});
