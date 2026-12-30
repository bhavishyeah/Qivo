import { describe, expect, it } from "vitest";
import { isRespondentOnly, respondentAllowedPath } from "./respondentNav";

describe("respondent-only navigation", () => {
  it("is respondent-only only for form signups without a workspace", () => {
    expect(isRespondentOnly({ signupSource: "form", hasWorkspace: false })).toBe(true);
    expect(isRespondentOnly({ signupSource: "form", hasWorkspace: true })).toBe(false);
    expect(isRespondentOnly({ signupSource: null, hasWorkspace: false })).toBe(false);
    expect(isRespondentOnly({ signupSource: "form" })).toBe(false);
    expect(isRespondentOnly(null)).toBe(false);
  });

  it("allows only respondent pages and the create-first-form path", () => {
    for (const p of ["/me/registrations", "/me/registrations/abc", "/forms/new", "/settings"]) {
      expect(respondentAllowedPath(p)).toBe(true);
    }
    for (const p of ["/dashboard", "/folders", "/shared", "/team", "/events", "/audit", "/admin", "/notifications", "/forms/x/edit"]) {
      expect(respondentAllowedPath(p)).toBe(false);
    }
  });
});
