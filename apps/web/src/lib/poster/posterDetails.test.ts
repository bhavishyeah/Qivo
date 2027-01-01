import { describe, expect, it } from "vitest";
import type { FormSchema } from "../../types";
import {
  eventStartToLocalValue,
  feeLabel,
  formatPosterDateTime,
  hasUnsafeChar,
  normalizeLine,
  posterEquals,
  posterFilename,
  posterPayload,
  readPosterEvent,
  resolveEventName,
  sanitizePoster,
  validatePosterDetails,
} from "./posterDetails";
import apiPosterSource from "../../../../api/src/modules/forms/poster.ts?raw";
import {
  DETAILS_FONT_IDS,
  FONT_DEFAULTS,
  LAYOUT_IDS,
  MARQUEE_MAX,
  SEATS_LABELS,
  SIZE_IDS,
  SUBHEADING_FONT_IDS,
  SUBHEADING_MAX,
  TAGLINE_FONT_IDS,
  TITLE_FONT_IDS,
} from "./posterTypes";

type Settings = FormSchema["settings"];
const base: Settings = { collectEmail: false, allowMultipleResponses: true };

describe("literal lists (drift guard, mirrored in the API test)", () => {
  it("matches the agreed enums", () => {
    expect([...LAYOUT_IDS]).toEqual(["plum", "forest", "cherry", "indigo", "wine", "accent"]);
    expect(SIZE_IDS).toEqual(["story", "square", "link"]);
  });
  it("matches the API limits, seat labels and font pools", () => {
    expect(SUBHEADING_MAX).toBe(100);
    expect(MARQUEE_MAX).toBe(60);
    expect([...SEATS_LABELS]).toEqual(["limited", "left", "total", "hide"]);
    expect([...TAGLINE_FONT_IDS]).toEqual(["allura", "greatvibes", "dancing", "pacifico"]);
    expect([...TITLE_FONT_IDS]).toEqual([
      "inter", "fraunces", "playfair", "dmserif", "bebas", "anton", "outfit", "nunito", "bitter",
    ]);
    expect([...SUBHEADING_FONT_IDS]).toEqual(["inter", "fraunces", "playfair", "dmserif", "outfit", "nunito", "bitter"]);
    expect([...DETAILS_FONT_IDS]).toEqual(["inter", "fraunces", "playfair", "nunito", "bitter"]);
    expect(FONT_DEFAULTS).toEqual({ tagline: "allura", title: "inter", subheading: "inter", details: "inter" });
  });
  it("reads the same literal lists as the API file", () => {
    const api = apiPosterSource;
    for (const id of [...TAGLINE_FONT_IDS, ...TITLE_FONT_IDS, ...SUBHEADING_FONT_IDS, ...DETAILS_FONT_IDS]) {
      expect(api).toContain(`"${id}"`);
    }
    expect(api).toContain("POSTER_SUBHEADING_MAX = 100");
    expect(api).toContain("POSTER_MARQUEE_MAX = 60");
    const list = (name: string) =>
      [...(new RegExp(`${name} = \\[([^\\]]*)\\]`).exec(api)?.[1] ?? "").matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
    expect(list("POSTER_TAGLINE_FONTS")).toEqual([...TAGLINE_FONT_IDS]);
    expect(list("POSTER_TITLE_FONTS")).toEqual([...TITLE_FONT_IDS]);
    expect(list("POSTER_SUBHEADING_FONTS")).toEqual([...SUBHEADING_FONT_IDS]);
    expect(list("POSTER_DETAILS_FONTS")).toEqual([...DETAILS_FONT_IDS]);
    expect(list("POSTER_SEATS_LABELS")).toEqual([...SEATS_LABELS]);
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

describe("normalizeLine", () => {
  it("replaces control characters, collapses whitespace and trims", () => {
    expect(normalizeLine("  a\nb\t\tc \u202E ", 80)).toBe("a b c");
  });
  it("cuts on a grapheme boundary", () => {
    const family = "\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67";
    const out = normalizeLine(`ab${family}`, 5);
    expect(out).toBe("ab");
  });
});

describe("validatePosterDetails", () => {
  it("accepts blanks and valid values", () => {
    expect(validatePosterDetails({}).ok).toBe(true);
    expect(validatePosterDetails({ tagline: "  ", venue: "", startsAt: "2026-03-14T18:00" }).ok).toBe(true);
  });
  it("enforces 80 / 120 and real dates", () => {
    expect(validatePosterDetails({ tagline: "a".repeat(80) }).ok).toBe(true);
    expect(validatePosterDetails({ tagline: "a".repeat(81) }).errors.tagline).toBeTruthy();
    expect(validatePosterDetails({ venue: "v".repeat(121) }).errors.venue).toBeTruthy();
    expect(validatePosterDetails({ startsAt: "2026-02-30T10:00" }).errors.startsAt).toBeTruthy();
    expect(validatePosterDetails({ startsAt: "1999-01-01T10:00" }).errors.startsAt).toBeTruthy();
    expect(validatePosterDetails({ venue: "a\nb" }).errors.venue).toBeTruthy();
  });
  it("enforces 100 / 60 for the sub-heading and marquee text with the design messages", () => {
    expect(validatePosterDetails({ subheading: "s".repeat(100), marqueeText: "m".repeat(60) }).ok).toBe(true);
    expect(validatePosterDetails({ subheading: "s".repeat(101) }).errors.subheading).toBe(
      "Keep the sub-heading to 100 characters.",
    );
    expect(validatePosterDetails({ marqueeText: "m".repeat(61) }).errors.marqueeText).toBe(
      "Keep the marquee text to 60 characters.",
    );
    expect(validatePosterDetails({ subheading: "a\nb" }).errors.subheading).toBe(
      "Remove line breaks and special control characters.",
    );
    expect(validatePosterDetails({ marqueeText: "a\u202Eb" }).errors.marqueeText).toBe(
      "Remove line breaks and special control characters.",
    );
  });
});

describe("sanitizePoster and posterPayload", () => {
  it("drops corrupt fields and never throws", () => {
    expect(sanitizePoster(null)).toEqual({});
    expect(sanitizePoster("x")).toEqual({});
    expect(sanitizePoster({ tagline: "  ", layout: "neon", size: 3, startsAt: "nope", hideBranding: true })).toEqual({});
    expect(sanitizePoster({ tagline: "Hi", layout: "wine", size: "link", venue: "a".repeat(121) })).toEqual({
      tagline: "Hi",
      layout: "wine",
      size: "link",
    });
  });
  it("reads and drops the new keys like the API", () => {
    expect(
      sanitizePoster({
        showFree: true,
        seatsLabel: "limited",
        marqueeEnabled: true,
        texture: true,
        fonts: { tagline: "allura", title: "inter", subheading: "inter", details: "inter" },
      }),
    ).toEqual({});
    expect(
      sanitizePoster({
        subheading: " Doors open ",
        showFree: false,
        seatsLabel: "left",
        marqueeEnabled: false,
        marqueeText: "Join us",
        texture: false,
        fonts: { tagline: "pacifico", title: "anton", subheading: "bebas", details: "outfit" },
      }),
    ).toEqual({
      subheading: "Doors open",
      showFree: false,
      seatsLabel: "left",
      marqueeEnabled: false,
      marqueeText: "Join us",
      texture: false,
      fonts: { tagline: "pacifico", title: "anton" },
    });
    expect(sanitizePoster({ subheading: "s".repeat(101), marqueeText: "m".repeat(61), fonts: "x" })).toEqual({});
  });
  it("payload omits default values so old posters stay byte-identical", () => {
    expect(
      posterPayload({
        layout: "plum",
        showFree: undefined,
        seatsLabel: "limited",
        fonts: { title: "inter", tagline: "allura" },
        subheading: "  ",
        marqueeText: " ",
      }),
    ).toEqual({ layout: "plum" });
    expect(
      posterPayload({ subheading: " Hi ", seatsLabel: "hide", texture: false, fonts: { title: "bebas" } }),
    ).toEqual({ subheading: "Hi", seatsLabel: "hide", texture: false, fonts: { title: "bebas" } });
    expect(posterEquals({ fonts: { title: "inter" } }, {})).toBe(true);
    expect(posterEquals({ texture: false }, {})).toBe(false);
  });
  it("payload omits blank fields (replace semantics, blanks never stored)", () => {
    expect(posterPayload({ tagline: "  ", venue: " Hall ", layout: "plum" })).toEqual({ venue: "Hall", layout: "plum" });
    expect(posterEquals({ tagline: " " }, {})).toBe(true);
    expect(posterEquals({ tagline: "a" }, {})).toBe(false);
  });
});

describe("formatPosterDateTime", () => {
  const now = new Date(2026, 5, 1);
  it("formats weekday, day, month and 12 hour time", () => {
    expect(formatPosterDateTime("2026-03-14T18:00", now)).toBe("Sat, 14 March \u00B7 6:00 PM");
  });
  it("handles 12 AM and 12 PM", () => {
    expect(formatPosterDateTime("2026-03-14T00:05", now)).toContain("12:05 AM");
    expect(formatPosterDateTime("2026-03-14T12:00", now)).toContain("12:00 PM");
  });
  it("appends the year when it differs from this year", () => {
    expect(formatPosterDateTime("2027-01-02T09:30", now)).toBe("Sat, 2 January 2027 \u00B7 9:30 AM");
  });
  it("returns null for empty or invalid input", () => {
    expect(formatPosterDateTime(undefined, now)).toBeNull();
    expect(formatPosterDateTime("2026-02-30T10:00", now)).toBeNull();
  });
  it("never contains a narrow no-break space", () => {
    expect(formatPosterDateTime("2026-03-14T18:00", now)).not.toContain("\u202F");
  });
});

describe("eventStartToLocalValue", () => {
  it("returns null for empty or garbage", () => {
    expect(eventStartToLocalValue(null)).toBeNull();
    expect(eventStartToLocalValue("garbage")).toBeNull();
  });
  it("round trips a locally constructed 6 PM, whatever the machine time zone", () => {
    const local = new Date(2026, 2, 14, 18, 0);
    expect(eventStartToLocalValue(local.toISOString())).toBe("2026-03-14T18:00");
  });
});

describe("readPosterEvent and resolveEventName", () => {
  it("reads defensively", () => {
    expect(readPosterEvent({ event: { name: " Gala ", startDate: "2026-03-14T12:30:00.000Z" } })).toEqual({
      name: "Gala",
      startDate: "2026-03-14T12:30:00.000Z",
    });
    expect(readPosterEvent({ event: { name: 5 } })).toBeNull();
    expect(readPosterEvent({ event: { name: "  " } })).toBeNull();
    expect(readPosterEvent(null)).toBeNull();
    expect(readPosterEvent({ event: { name: "X", startDate: 4 } })?.startDate).toBeNull();
  });
  it("prefers the linked event name", () => {
    expect(resolveEventName({ title: "Form" }, { name: "Event", startDate: null })).toBe("Event");
    expect(resolveEventName({ title: "Form" }, null)).toBe("Form");
  });
});

describe("feeLabel", () => {
  it("free when no payment is on", () => {
    expect(feeLabel(base)).toBe("Free");
    expect(feeLabel({ ...base, payment: { enabled: false, mode: "fixed", amount: 50000 } })).toBe("Free");
  });
  it("fixed amount in rupees with Indian grouping", () => {
    expect(feeLabel({ ...base, payment: { enabled: true, mode: "fixed", amount: 50000 } })).toBe("\u20B9500");
    expect(feeLabel({ ...base, payment: { enabled: true, mode: "fixed", amount: 15000000 } })).toBe("\u20B91,50,000");
    expect(feeLabel({ ...base, payment: { enabled: true, mode: "fixed", amount: 49950 } })).toBe("\u20B9499.50");
  });
  it("respondent-chosen amounts", () => {
    expect(feeLabel({ ...base, payment: { enabled: true, mode: "respondent", minAmount: 10000, maxAmount: 50000 } })).toBe(
      "\u20B9100 \u2013 \u20B9500",
    );
    expect(feeLabel({ ...base, payment: { enabled: true, mode: "respondent", minAmount: 10000 } })).toBe("From \u20B9100");
    expect(feeLabel({ ...base, payment: { enabled: true, mode: "respondent" } })).toBe("Pay what you wish");
  });
  it("manual UPI with and without an amount", () => {
    const upi = { enabled: true, requireScreenshot: false };
    expect(feeLabel({ ...base, manualUpi: { ...upi, amount: 20000 } })).toBe("\u20B9200");
    expect(feeLabel({ ...base, manualUpi: upi })).toBeNull();
  });
});

describe("posterFilename", () => {
  it("names the wide size landscape, whatever its stored key", () => {
    expect(posterFilename("spring-fest", "link")).toBe("spring-fest-poster-landscape.png");
  });
  it("is slug-poster-size.png", () => {
    expect(posterFilename("spring-fest", "story")).toBe("spring-fest-poster-story.png");
  });
});
