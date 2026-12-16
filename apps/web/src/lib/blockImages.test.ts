import { describe, expect, it } from "vitest";
import { getBlockImages, imagePosition, moveItem, swipeDelta, wrapIndex } from "./blockImages";

const U = (n: number) => `https://res.cloudinary.com/demo/image/upload/v1/p${n}.jpg`;

describe("getBlockImages", () => {
  it("reads settings.images", () => {
    expect(getBlockImages({ settings: { images: [{ url: U(1), caption: "A" }, { url: U(2), alt: "B" }] } })).toEqual([
      { url: U(1), caption: "A" },
      { url: U(2), alt: "B" },
    ]);
  });
  it("treats the legacy single imageUrl as the first image when images is absent", () => {
    expect(getBlockImages({ imageUrl: U(1), imageCaption: "Old" })).toEqual([{ url: U(1), caption: "Old" }]);
    expect(getBlockImages({})).toEqual([]);
  });
  it("lets an explicit empty images list override the legacy image", () => {
    expect(getBlockImages({ settings: { images: [] }, imageUrl: U(1) })).toEqual([]);
  });
  it("drops malformed items and caps at 10", () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ url: U(i) }));
    expect(getBlockImages({ settings: { images: [null, 4, { alt: "x" }, { url: "" }, ...many] as never } })).toHaveLength(10);
  });
});

describe("carousel helpers", () => {
  it("loops in both directions", () => {
    expect(wrapIndex(0, 5, -1)).toBe(4);
    expect(wrapIndex(4, 5, 1)).toBe(0);
    expect(wrapIndex(2, 5, 1)).toBe(3);
    expect(wrapIndex(0, 0, 1)).toBe(0);
  });
  it("describes the position for screen readers", () => {
    expect(imagePosition(1, 5)).toBe("Image 2 of 5");
  });
  it("maps swipes: left is next, right is previous, short or vertical is nothing", () => {
    expect(swipeDelta(-80, 5)).toBe(1);
    expect(swipeDelta(80, -5)).toBe(-1);
    expect(swipeDelta(-20, 0)).toBe(0);
    expect(swipeDelta(-60, 90)).toBe(0);
  });
  it("moves items", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 1)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b"], 0, 5)).toEqual(["a", "b"]);
  });
});