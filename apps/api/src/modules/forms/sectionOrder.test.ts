import { describe, expect, it } from "vitest";
import { assertSectionJumpsPublishable, orderSectionsByIds } from "./sectionOrder.js";

const sections = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("orderSectionsByIds", () => {
  it("returns the sections in the given order", () => {
    expect(orderSectionsByIds(sections, ["c", "a", "b"])?.map((s) => s.id)).toEqual(["c", "a", "b"]);
  });
  it("rejects missing, duplicate, unknown and extra ids", () => {
    expect(orderSectionsByIds(sections, ["a", "b"])).toBeNull();
    expect(orderSectionsByIds(sections, ["a", "a", "b"])).toBeNull();
    expect(orderSectionsByIds(sections, ["a", "b", "x"])).toBeNull();
    expect(orderSectionsByIds(sections, ["a", "b", "c", "d"])).toBeNull();
  });
});

describe("assertSectionJumpsPublishable", () => {
  const make = (target: string, from = 1) => ({
    sections: [
      { id: "s1", title: "One", ...(from === 0 ? { jumpRules: [{ target }] } : {}) },
      { id: "s2", title: "Venue Selection", ...(from === 1 ? { jumpRules: [{ target }] } : {}) },
      { id: "s3", title: "" },
    ],
  });
  it("allows forward, submit and unknown targets", () => {
    expect(() => assertSectionJumpsPublishable(make("s3"))).not.toThrow();
    expect(() => assertSectionJumpsPublishable(make("__submit__"))).not.toThrow();
    expect(() => assertSectionJumpsPublishable(make("ghost"))).not.toThrow();
  });
  it("blocks a jump to an earlier or the same section", () => {
    expect(() => assertSectionJumpsPublishable(make("s1"))).toThrow(/Venue Selection.*goes back/);
    expect(() => assertSectionJumpsPublishable(make("s2"))).toThrow(/goes back/);
  });
});
