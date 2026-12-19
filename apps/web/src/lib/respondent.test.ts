import { describe, expect, it } from "vitest";
import { formatSubmitted, respondentLabel, respondentSummary } from "./respondent";
import type { FormRecord, Question, ResponseRecord } from "../types";

function q(id: string, label: string, type: Question["type"] = "SHORT_TEXT"): Question {
  return { id, label, type, required: false };
}

function formOf(...questions: Question[]): Pick<FormRecord, "schema"> {
  return { schema: { sections: [{ id: "s1", title: "S", questions }] } } as unknown as Pick<FormRecord, "schema">;
}

function resp(answers: Record<string, unknown>, extra: Partial<ResponseRecord> = {}): ResponseRecord {
  return { id: "cmabcdefghijklmnop0123456", formId: "f1", answers, metadata: null, submittedAt: "2026-10-15T00:08:00.000Z", ...extra };
}

describe("respondentLabel priority", () => {
  const form = formOf(q("a", "City"), q("b", "Your **name**"), q("c", "Contact e-mail"), q("d", "Work email", "EMAIL"));

  it("prefers an email answer (EMAIL type or an e-mail style label)", () => {
    expect(respondentLabel(resp({ a: "Pune", b: "Asha", c: "asha@x.in" }), form)).toBe("asha@x.in");
    expect(respondentLabel(resp({ a: "Pune", d: "w@x.in" }), form)).toBe("w@x.in");
  });

  it("uses a name-like SHORT_TEXT answer when there is no email", () => {
    expect(respondentLabel(resp({ a: "Pune", b: "Asha Rao" }), form)).toBe("Asha Rao");
    const student = formOf(q("a", "City"), q("s", "Student ID"));
    expect(respondentLabel(resp({ a: "Pune", s: "S-102" }), student)).toBe("S-102");
  });

  it("does not treat a non-SHORT_TEXT name-ish question as a name", () => {
    const f = formOf(q("a", "City"), q("n", "Name of pets", "LONG_TEXT"));
    expect(respondentLabel(resp({ a: "Pune", n: "Rex" }), f)).toBe("Pune");
  });

  it("falls back to the account email, then the first short answer, then Response #N", () => {
    const f = formOf(q("a", "City"), q("l", "Tell us more", "LONG_TEXT"));
    expect(respondentLabel(resp({ a: "Pune" }, { respondentEmail: "acct@x.in" }), f)).toBe("acct@x.in");
    expect(respondentLabel(resp({ a: "Pune" }), f)).toBe("Pune");
    expect(respondentLabel(resp({ l: "a long story" }, { responseNumber: 7 }), f)).toBe("Response #7");
    expect(respondentLabel(resp({}, { responseNumber: 12 }), f)).toBe("Response #12");
  });

  it("uses the email collected by the form when no question holds one", () => {
    expect(respondentLabel(resp({ a: "Pune" }, { metadata: { email: "m@x.in" } }), form)).toBe("m@x.in");
  });

  it("never returns the raw id", () => {
    expect(respondentLabel(resp({}), form)).not.toContain("cmabcdef");
  });
});

describe("respondentSummary", () => {
  it("adds up to two Label: value details without repeating the label", () => {
    const form = formOf(q("n", "Full name"), q("c", "City"), q("g", "Group", "DROPDOWN"), q("x", "Extra"));
    const s = respondentSummary(resp({ n: "Asha", c: "Pune", g: "B", x: "more" }), form);
    expect(s.label).toBe("Asha");
    expect(s.details).toEqual(["City: Pune", "Group: B"]);
    expect(s.anonymous).toBe(false);
  });

  it("skips files, empty answers and links, and flags the anonymous fallback", () => {
    const form = formOf(q("f", "Photo", "FILE_UPLOAD"), q("u", "Site", "URL"), q("e", "Notes", "LONG_TEXT"));
    const s = respondentSummary(resp({ f: "https://x.in/a.png", u: "https://x.in", e: "" }, { responseNumber: 3 }), form);
    expect(s.label).toBe("Response #3");
    expect(s.details).toEqual([]);
    expect(s.anonymous).toBe(true);
  });
});

describe("formatSubmitted", () => {
  it("renders a friendly date and time", () => {
    const out = formatSubmitted("2026-10-15T00:08:00.000Z");
    expect(out).toMatch(/^\d{1,2} \w{3} 2026, \d{1,2}:\d{2}\s?(AM|PM)$/i);
  });

  it("returns the input when it is not a date", () => {
    expect(formatSubmitted("nope")).toBe("nope");
  });
});
