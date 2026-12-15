import { describe, expect, it } from "vitest";
import { computeCardTargetScroll, computeFocusScrollDelta, computeKeyboardHeight } from "./keyboardSafe";
describe("computeCardTargetScroll", () => {
  it("puts the card top 8px below the header", () => {
    expect(computeCardTargetScroll({ cardTop: 400, scrollY: 100, headerBottom: 110 })).toBe(100 + 400 - 118);
  });
  it("never scrolls above the page top", () => {
    expect(computeCardTargetScroll({ cardTop: 20, scrollY: 0, headerBottom: 110 })).toBe(0);
  });
  it("is capped at the maximum scroll", () => {
    expect(computeCardTargetScroll({ cardTop: 900, scrollY: 0, headerBottom: 100, maxScroll: 500 })).toBe(500);
  });
});
describe("computeFocusScrollDelta", () => {
  const view = { visibleTop: 110, visibleBottom: 350 };
  it("is 0 when the field is visible", () => {
    expect(computeFocusScrollDelta({ ...view, fieldTop: 200, fieldBottom: 240 })).toBe(0);
  });
  it("scrolls down when the field is under the keyboard", () => {
    expect(computeFocusScrollDelta({ ...view, fieldTop: 400, fieldBottom: 440 })).toBe(440 - 338);
  });
  it("scrolls up when the field is under the header", () => {
    expect(computeFocusScrollDelta({ ...view, fieldTop: 60, fieldBottom: 100 })).toBe(60 - 122);
  });
  it("shows the top of a field taller than the visible area", () => {
    expect(computeFocusScrollDelta({ ...view, fieldTop: 300, fieldBottom: 900 })).toBe(300 - 122);
  });
});
describe("computeKeyboardHeight", () => {
  it("reads the keyboard from the visual viewport", () => {
    expect(computeKeyboardHeight({ innerHeight: 667, vvHeight: 380, vvOffsetTop: 0 })).toBe(287);
  });
  it("ignores small browser-chrome changes", () => {
    expect(computeKeyboardHeight({ innerHeight: 667, vvHeight: 620, vvOffsetTop: 0 })).toBe(0);
  });
  it("accounts for the visual viewport offset", () => {
    expect(computeKeyboardHeight({ innerHeight: 667, vvHeight: 380, vvOffsetTop: 40 })).toBe(247);
  });
});
