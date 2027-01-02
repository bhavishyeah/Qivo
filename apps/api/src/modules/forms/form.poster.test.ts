import { beforeEach, describe, expect, it, vi } from "vitest";

// Real entitlement rules over a mocked DB: proves each enforcement point in
// form.service.ts returns the right typed error and leaves grandfathered paths open.
const prismaMock = vi.hoisted(() => {
  const m = {
    formAccess: { findUnique: vi.fn() },
    form: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), create: vi.fn(), findMany: vi.fn() },
    formVersion: { create: vi.fn(), findFirst: vi.fn() },
    formTemplate: { findFirst: vi.fn(), create: vi.fn() },
    formAnalytics: { create: vi.fn() },
    workspace: { findUnique: vi.fn(), count: vi.fn() },
    workspaceMember: { findUnique: vi.fn(), findMany: vi.fn() },
    user: { findUnique: vi.fn() },
    platformSetting: { findUnique: vi.fn() },
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
  };
  return m;
});
vi.mock("../../db/prisma.js", () => ({ default: prismaMock }));
vi.mock("../notifications/notification.service.js", () => ({
  notifyFormEvent: vi.fn(() => Promise.resolve()),
  createNotification: vi.fn(() => Promise.resolve({})),
}));
vi.mock("../audit/audit.service.js", () => ({ logAction: vi.fn(() => Promise.resolve()) }));
vi.mock("../../services/webhookDelivery.js", () => ({
  sendWebhooksForResponse: vi.fn(),
  buildResponseCreatedPayload: vi.fn(),
  sendFormEventWebhooks: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../services/email.js", () => ({
  sendNewResponseNotificationEmail: vi.fn(),
  sendResponseConfirmationEmail: vi.fn(),
  sendResponseDigestEmail: vi.fn(),
}));
vi.mock("../../services/cloudinary.js", () => ({ signUpload: vi.fn() }));
vi.mock("../../services/responseEditToken.js", () => ({ signEditToken: vi.fn(), verifyEditToken: vi.fn() }));
vi.mock("../../services/razorpay.js", () => ({
  createRazorpayOrder: vi.fn(),
  getPublicKeyId: vi.fn(),
  isRazorpayConfigured: vi.fn(() => false),
  isValidAmountPaise: vi.fn(() => true),
  MIN_PAISE: 100,
  MAX_PAISE: 15_000_000,
  paiseToRupees: (p: number) => p / 100,
  verifyPaymentSignature: vi.fn(),
  verifyWebhookSignature: vi.fn(),
}));
const service = await import("./form.service.js");
const { clock } = await import("../entitlements/entitlements.service.js");
const { updateFormPosterSchema } = await import("./form.schemas.js");
const {
  POSTER_DETAILS_FONTS,
  POSTER_FONT_DEFAULTS,
  POSTER_LAYOUTS,
  POSTER_MARQUEE_MAX,
  POSTER_SEATS_LABELS,
  POSTER_SIZES,
  POSTER_SUBHEADING_FONTS,
  POSTER_SUBHEADING_MAX,
  POSTER_TAGLINE_FONTS,
  POSTER_TITLE_FONTS,
  hasUnsafeChar,
  isRealLocalDateTime,
  sanitizePoster,
} = await import("./poster.js");

const NOW = new Date("2026-06-10T00:00:00.000Z");
type Over = Record<string, unknown>;

function schema(settings: Over = {}) {
  return {
    version: 1,
    sections: [
      { id: "s1", title: "S", questions: [{ id: "q1", label: "Q", type: "SHORT_TEXT", required: false }] },
    ],
    settings: { collectEmail: false, allowMultipleResponses: true, ...settings },
  };
}
function formRow(settings: Over = {}, over: Over = {}) {
  return {
    id: "form_1",
    workspaceId: "ws_1",
    ownerId: "u1",
    title: "My Form",
    slug: "my-form",
    description: null,
    status: "DRAFT",
    version: 1,
    folderId: null,
    deletedAt: null,
    schema: schema(settings),
    workspace: { name: "W", logoUrl: null, primaryColor: null },
    ...over,
  };
}
function savedSettings(call: "update" | "create"): Over {
  const arg = prismaMock.form[call].mock.calls[0]?.[0] as { data: { schema: { settings: Over } } };
  return arg.data.schema.settings;
}

beforeEach(() => {
  vi.resetAllMocks();
  clock.now = () => NOW;
  prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) => cb(prismaMock));
  prismaMock.$executeRaw.mockResolvedValue(1);
  prismaMock.$queryRaw.mockResolvedValue([{ count: 0 }]);
  prismaMock.user.findUnique.mockResolvedValue({ email: "owner@example.com", passGrantedAt: null });
  prismaMock.workspaceMember.findUnique.mockResolvedValue({ role: "OWNER" });
  prismaMock.workspaceMember.findMany.mockResolvedValue([]);
  prismaMock.workspace.count.mockResolvedValue(1);
  prismaMock.workspace.findUnique.mockResolvedValue({
    id: "ws_1",
    name: "W",
    kind: "PERSONAL",
    ownerId: "u1",
    owner: { email: "owner@example.com", passGrantedAt: null },
    organisation: null,
  });
  prismaMock.form.update.mockImplementation(async (a: { data: Over }) => ({ ...formRow(), ...a.data }));
  prismaMock.form.create.mockImplementation(async (a: { data: Over }) => ({ id: "new", ...a.data }));
  prismaMock.formVersion.create.mockResolvedValue({});
  prismaMock.formAnalytics.create.mockResolvedValue({});
  prismaMock.platformSetting.findUnique.mockResolvedValue(null);
});

const POSTER = {
  tagline: "Join us",
  venue: "Main Hall",
  startsAt: "2026-03-14T18:00",
  layout: "forest",
  size: "square",
};

describe("poster literal lists (drift guard, mirrored in the web tests)", () => {
  it("matches the agreed enums", () => {
    expect([...POSTER_LAYOUTS]).toEqual(["plum", "forest", "cherry", "indigo", "wine", "accent"]);
    expect([...POSTER_SIZES]).toEqual(["story", "square", "link"]);
  });
  it("matches the agreed limits, seat labels and font pools", () => {
    expect(POSTER_SUBHEADING_MAX).toBe(100);
    expect(POSTER_MARQUEE_MAX).toBe(60);
    expect([...POSTER_SEATS_LABELS]).toEqual(["limited", "left", "total", "hide"]);
    expect([...POSTER_TAGLINE_FONTS]).toEqual(["allura", "greatvibes", "dancing", "pacifico"]);
    expect([...POSTER_TITLE_FONTS]).toEqual([
      "inter", "fraunces", "playfair", "dmserif", "bebas", "anton", "outfit", "nunito", "bitter",
    ]);
    expect([...POSTER_SUBHEADING_FONTS]).toEqual([
      "inter", "fraunces", "playfair", "dmserif", "outfit", "nunito", "bitter",
    ]);
    expect([...POSTER_DETAILS_FONTS]).toEqual(["inter", "fraunces", "playfair", "nunito", "bitter"]);
    expect(POSTER_FONT_DEFAULTS).toEqual({
      tagline: "allura",
      title: "inter",
      subheading: "inter",
      details: "inter",
    });
  });
});

describe("hasUnsafeChar", () => {
  it.each([
    ["plain", false],
    ["Caf\u00E9 \u0939\u093F\u0928\u094D\u0926\u0940", false],
    ["a\nb", true],
    ["a\u0000b", true],
    ["a\u007Fb", true],
    ["a\u202Eb", true],
    ["a\u2066b", true],
    ["a\u200Fb", true],
    ["a\u200Db", false],
  ])("%j -> %s", (value, expected) => {
    expect(hasUnsafeChar(value)).toBe(expected);
  });
});

describe("isRealLocalDateTime", () => {
  it.each([
    ["2026-03-14T18:00", true],
    ["2026-02-30T10:00", false],
    ["2026-13-01T10:00", false],
    ["2026-03-14T24:00", false],
    ["2026-03-14T10:60", false],
    ["1999-12-31T10:00", false],
    ["2101-01-01T10:00", false],
    ["2028-02-29T10:00", true],
    ["2026-02-29T10:00", false],
    ["2026-03-14 18:00", false],
    ["2026-03-14T18:00:00", false],
  ])("%s -> %s", (value, expected) => {
    expect(isRealLocalDateTime(value)).toBe(expected);
  });
});

describe("updateFormPosterSchema", () => {
  it("accepts a full valid poster and `{}`", () => {
    expect(updateFormPosterSchema.parse(POSTER)).toEqual(POSTER);
    expect(updateFormPosterSchema.parse({})).toEqual({});
  });
  it("treats blank strings as absent", () => {
    expect(updateFormPosterSchema.parse({ tagline: "  ", venue: "", startsAt: "" })).toEqual({});
  });
  it("trims and enforces limits at exactly 80 / 120", () => {
    expect(updateFormPosterSchema.parse({ tagline: ` ${"a".repeat(80)} ` }).tagline).toHaveLength(80);
    expect(() => updateFormPosterSchema.parse({ tagline: "a".repeat(81) })).toThrow();
    expect(updateFormPosterSchema.parse({ venue: "v".repeat(120) }).venue).toHaveLength(120);
    expect(() => updateFormPosterSchema.parse({ venue: "v".repeat(121) })).toThrow();
  });
  it("rejects impossible dates, unknown enums, control and bidi characters", () => {
    expect(() => updateFormPosterSchema.parse({ startsAt: "2026-02-30T10:00" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ startsAt: "tomorrow" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ layout: "neon" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ size: "huge" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ tagline: "a\nb" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ venue: "a\u202Eb" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ venue: "a\u0000b" })).toThrow();
  });
  it("accepts the new keys and an old payload without them", () => {
    const next = {
      ...POSTER,
      subheading: "Doors open at five",
      showFree: false,
      seatsLabel: "left",
      marqueeEnabled: false,
      marqueeText: "Join the fun",
      texture: false,
      fonts: { tagline: "dancing", title: "bebas", subheading: "dmserif", details: "nunito" },
    };
    expect(updateFormPosterSchema.parse(next)).toEqual(next);
    expect(updateFormPosterSchema.parse(POSTER)).toEqual(POSTER);
    expect(updateFormPosterSchema.parse({ showFree: true, fonts: {} })).toEqual({ showFree: true, fonts: {} });
  });
  it("limits the sub-heading to 100 and the marquee text to 60", () => {
    expect(updateFormPosterSchema.parse({ subheading: "s".repeat(100) }).subheading).toHaveLength(100);
    expect(() => updateFormPosterSchema.parse({ subheading: "s".repeat(101) })).toThrow();
    expect(updateFormPosterSchema.parse({ marqueeText: "m".repeat(60) }).marqueeText).toHaveLength(60);
    expect(() => updateFormPosterSchema.parse({ marqueeText: "m".repeat(61) })).toThrow();
    expect(updateFormPosterSchema.parse({ subheading: "  ", marqueeText: "" })).toEqual({});
    expect(() => updateFormPosterSchema.parse({ subheading: "a\nb" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ marqueeText: "a\u202Eb" })).toThrow();
  });
  it("rejects a font outside the element's pool, wrong types and unknown font keys", () => {
    expect(() => updateFormPosterSchema.parse({ fonts: { title: "allura" } })).toThrow();
    expect(() => updateFormPosterSchema.parse({ fonts: { tagline: "inter" } })).toThrow();
    expect(() => updateFormPosterSchema.parse({ fonts: { subheading: "bebas" } })).toThrow();
    expect(() => updateFormPosterSchema.parse({ fonts: { details: "outfit" } })).toThrow();
    expect(() => updateFormPosterSchema.parse({ fonts: { title: "comic-sans" } })).toThrow();
    expect(() => updateFormPosterSchema.parse({ fonts: { body: "inter" } })).toThrow();
    expect(() => updateFormPosterSchema.parse({ fonts: "inter" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ seatsLabel: "some" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ showFree: "false" })).toThrow();
    expect(() => updateFormPosterSchema.parse({ texture: 0 })).toThrow();
    expect(() => updateFormPosterSchema.parse({ marqueeEnabled: "no" })).toThrow();
  });
  it("rejects unknown keys, so the Made with Qivo mark cannot be switched off", () => {
    expect(() => updateFormPosterSchema.parse({ hideBranding: true })).toThrow();
    expect(() => updateFormPosterSchema.parse({ watermark: false })).toThrow();
  });
});

describe("sanitizePoster", () => {
  it("drops corrupt fields and blanks and never throws", () => {
    expect(sanitizePoster(null)).toBeUndefined();
    expect(sanitizePoster("x")).toBeUndefined();
    expect(sanitizePoster([])).toBeUndefined();
    expect(sanitizePoster({ tagline: "  ", layout: "neon", size: 3, startsAt: "2026-02-30T10:00" })).toBeUndefined();
    expect(sanitizePoster({ ...POSTER, tagline: "a".repeat(81), hideBranding: true })).toEqual({
      venue: "Main Hall",
      startsAt: "2026-03-14T18:00",
      layout: "forest",
      size: "square",
    });
  });
});

describe("sanitizePoster (new keys)", () => {
  it("drops defaults so an untouched poster stays byte-identical", () => {
    expect(
      sanitizePoster({
        showFree: true,
        seatsLabel: "limited",
        marqueeEnabled: true,
        texture: true,
        fonts: { tagline: "allura", title: "inter", subheading: "inter", details: "inter" },
      }),
    ).toBeUndefined();
    expect(sanitizePoster({ ...POSTER, fonts: {} })).toEqual(POSTER);
  });
  it("keeps non-default values", () => {
    expect(
      sanitizePoster({
        subheading: " Doors open ",
        showFree: false,
        seatsLabel: "total",
        marqueeEnabled: false,
        marqueeText: "Join us",
        texture: false,
        fonts: { tagline: "pacifico", title: "anton" },
      }),
    ).toEqual({
      subheading: "Doors open",
      showFree: false,
      seatsLabel: "total",
      marqueeEnabled: false,
      marqueeText: "Join us",
      texture: false,
      fonts: { tagline: "pacifico", title: "anton" },
    });
  });
  it("drops corrupt or out-of-pool values (a removed font falls back to the default)", () => {
    expect(
      sanitizePoster({
        subheading: "s".repeat(101),
        marqueeText: "a\u202Eb",
        showFree: "false",
        texture: 0,
        seatsLabel: "x",
        fonts: { title: "allura", tagline: "inter", subheading: "bebas", details: "outfit" },
      }),
    ).toBeUndefined();
    expect(sanitizePoster({ fonts: "x" })).toBeUndefined();
    expect(sanitizePoster({ fonts: { title: "bebas", details: "nope" } })).toEqual({ fonts: { title: "bebas" } });
  });
});
describe("updateFormPoster", () => {
  it("stores the poster, keeps unrelated settings and rebuilds from the locked fresh read", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ allowPartialSave: true, theme: { accentColor: "#112233" } }));
    await service.updateFormPoster("form_1", "u1", updateFormPosterSchema.parse(POSTER));
    expect(prismaMock.$queryRaw).toHaveBeenCalled();
    const settings = savedSettings("update");
    expect(settings.poster).toEqual(POSTER);
    expect(settings.allowPartialSave).toBe(true);
    expect(settings.theme).toEqual({ accentColor: "#112233" });
  });
  it("`{}` clears an existing poster", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ poster: POSTER }));
    await service.updateFormPoster("form_1", "u1", updateFormPosterSchema.parse({}));
    expect(savedSettings("update")).not.toHaveProperty("poster");
  });
  it("a blank tagline is never stored", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    await service.updateFormPoster("form_1", "u1", updateFormPosterSchema.parse({ tagline: "  ", size: "link" }));
    expect(savedSettings("update").poster).toEqual({ size: "link" });
  });
});

describe("other writers of schema.settings", () => {
  it("updateFormSettings keeps the stored poster", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ poster: POSTER }));
    await service.updateFormSettings("form_1", "u1", {
      collectEmail: true,
      allowMultipleResponses: true,
      confirmationMessage: "Thanks",
    } as never);
    expect(savedSettings("update").poster).toEqual(POSTER);
  });
  it("a form saved before the feature (no poster key) still loads and saves", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow());
    await service.updateFormSettings("form_1", "u1", {
      collectEmail: true,
      allowMultipleResponses: true,
      confirmationMessage: "Thanks",
    } as never);
    expect(savedSettings("update")).not.toHaveProperty("poster");
  });
  it("getPublicForm does not ship the poster to respondents", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ poster: POSTER }, { status: "PUBLISHED" }));
    const result = await service.getPublicForm("my-form");
    expect(JSON.stringify(result)).not.toContain("Main Hall");
  });
  it("duplicateForm keeps layout, size, tagline and venue but drops startsAt", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ poster: POSTER }));
    await service.duplicateForm("form_1", "u1");
    expect(savedSettings("create").poster).toEqual({
      tagline: "Join us",
      venue: "Main Hall",
      layout: "forest",
      size: "square",
    });
  });
  it("duplicateForm leaves no poster key when only a date was stored", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ poster: { startsAt: "2026-03-14T18:00" } }));
    await service.duplicateForm("form_1", "u1");
    expect(savedSettings("create")).not.toHaveProperty("poster");
  });
  it("restoreFormVersion keeps the CURRENT poster and ignores the snapshot's", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ poster: POSTER }, { status: "PUBLISHED" }));
    prismaMock.formVersion.findFirst.mockResolvedValue({
      title: "Old",
      description: null,
      schema: schema({ poster: { tagline: "Old tagline" } }),
    });
    await service.restoreFormVersion("form_1", 1, "u1");
    expect(savedSettings("update").poster).toEqual(POSTER);
  });
  it("saveFormAsTemplate stores no poster", async () => {
    prismaMock.form.findFirst.mockResolvedValue(formRow({ poster: POSTER }));
    prismaMock.formTemplate.create.mockResolvedValue({ id: "t1", name: "T" });
    await service.saveFormAsTemplate("form_1", "u1", { name: "T" });
    const arg = prismaMock.formTemplate.create.mock.calls[0]?.[0] as { data: { schema: { settings: Over } } };
    expect(arg.data.schema.settings).not.toHaveProperty("poster");
  });
  it("createFormFromCustomTemplate drops a poster found in a stored template", async () => {
    prismaMock.formTemplate.findFirst.mockResolvedValue({ id: "t1", schema: schema({ poster: POSTER }) });
    await service.createFormFromCustomTemplate({ templateId: "t1", workspaceId: "ws_1", ownerId: "u1", title: "X" });
    expect(savedSettings("create")).not.toHaveProperty("poster");
  });
});