import { describe, expect, it } from "vitest";
import { authSearch, safeNext } from "./safeNext";
describe("safeNext", () => {
  it("accepts same-origin paths with query strings", () => {
    expect(safeNext("/forms/new?template=fest-rsvp")).toBe("/forms/new?template=fest-rsvp");
    expect(safeNext("/dashboard")).toBe("/dashboard");
  });
  it("rejects empty, missing and non-path values", () => {
    expect(safeNext(null)).toBeNull();
    expect(safeNext(undefined)).toBeNull();
    expect(safeNext("")).toBeNull();
    expect(safeNext("dashboard")).toBeNull();
    expect(safeNext("https://evil.example/")).toBeNull();
    expect(safeNext("javascript:alert(1)")).toBeNull();
  });
  it("rejects protocol-relative and backslash tricks", () => {
    expect(safeNext("//evil.example")).toBeNull();
    expect(safeNext("/\\evil.example")).toBeNull();
    expect(safeNext("/\\/evil.example")).toBeNull();
    expect(safeNext("/a\\b")).toBeNull();
  });
  it("rejects control characters and very long values", () => {
    expect(safeNext("/a\nb")).toBeNull();
    expect(safeNext("/a\tb")).toBeNull();
    expect(safeNext(`/${"a".repeat(600)}`)).toBeNull();
  });
});
describe("authSearch", () => {
  it("keeps invite and next and encodes them", () => {
    expect(authSearch(null, null)).toBe("");
    expect(authSearch("tok", null)).toBe("?invite=tok");
    expect(authSearch(null, "/forms/new?template=a")).toBe("?next=%2Fforms%2Fnew%3Ftemplate%3Da");
    expect(authSearch("t", "/x")).toBe("?invite=t&next=%2Fx");
  });
});