import { describe, expect, it } from "vitest";
import { guestRedirectPath } from "./guestRedirect";

describe("guestRedirectPath", () => {
  it("lets logged-out visitors stay", () => {
    expect(guestRedirectPath(false, "")).toBeNull();
  });
  it("sends logged-in visitors to the dashboard", () => {
    expect(guestRedirectPath(true, "")).toBe("/dashboard");
  });
  it("follows a safe next path", () => {
    expect(guestRedirectPath(true, "?next=%2Fforms%2Fnew%3Ftemplate%3Dfest-rsvp")).toBe("/forms/new?template=fest-rsvp");
  });
  it("ignores an unsafe next path", () => {
    expect(guestRedirectPath(true, "?next=%2F%2Fevil.example")).toBe("/dashboard");
    expect(guestRedirectPath(true, "?next=https%3A%2F%2Fevil.example")).toBe("/dashboard");
  });
  it("prefers an invite over next", () => {
    expect(guestRedirectPath(true, "?invite=a&next=%2Fx")).toBe("/accept-invite?token=a");
  });
  it("keeps an invite token", () => {
    expect(guestRedirectPath(true, "?invite=a b")).toBe("/accept-invite?token=a%20b");
  });
});