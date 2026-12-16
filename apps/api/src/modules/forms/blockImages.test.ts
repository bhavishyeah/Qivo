import { describe, expect, it } from "vitest";
import { createQuestionSchema, updateQuestionSchema } from "./form.schemas.js";
import { IMAGES_PER_BLOCK_MAX } from "./limits.js";
import { validateBlockImages, validateQuestionSettings } from "./questionTypes.js";

const url = (n: number) => `https://res.cloudinary.com/demo/image/upload/v1/qivo/forms/f1/pic${n}.jpg`;

describe("TEXT_BLOCK gallery settings", () => {
  it("accepts no images, one image and the maximum", () => {
    expect(validateBlockImages(undefined)).toBeNull();
    expect(validateBlockImages([])).toBeNull();
    expect(validateBlockImages([{ url: url(1), alt: "A", caption: "Cap" }])).toBeNull();
    const ten = Array.from({ length: IMAGES_PER_BLOCK_MAX }, (_, i) => ({ url: url(i) }));
    expect(validateBlockImages(ten)).toBeNull();
  });

  it("rejects more than the maximum, non-lists and malformed items", () => {
    const eleven = Array.from({ length: IMAGES_PER_BLOCK_MAX + 1 }, (_, i) => ({ url: url(i) }));
    expect(validateBlockImages(eleven)).toMatch(/at most 10/);
    expect(validateBlockImages("x")).toMatch(/list/);
    expect(validateBlockImages(["x"])).toMatch(/url/);
    expect(validateBlockImages([{ alt: "no url" }])).toMatch(/uploaded/);
  });

  it("rejects hosts outside the Cloudinary allow-list and over-long captions", () => {
    expect(validateBlockImages([{ url: "https://evil.example/a.png" }])).toMatch(/uploaded/);
    expect(validateBlockImages([{ url: "https://res.cloudinary.com.evil.com/image/upload/a.png" }])).toMatch(/uploaded/);
    expect(validateBlockImages([{ url: url(1), caption: "x".repeat(301) }])).toMatch(/captions/);
    expect(validateBlockImages([{ url: url(1), alt: 5 }])).toMatch(/captions/);
  });

  it("is enforced through the question settings and the zod schemas", () => {
    expect(validateQuestionSettings("TEXT_BLOCK", { images: [{ url: url(1) }] })).toBeNull();
    expect(validateQuestionSettings("TEXT_BLOCK", { images: [{ url: "http://x/a.png" }] })).not.toBeNull();
    // other types ignore the key
    expect(validateQuestionSettings("SHORT_TEXT", { images: "x" })).toBeNull();
    const ok = createQuestionSchema.safeParse({ label: "", type: "TEXT_BLOCK", settings: { images: [{ url: url(1) }] } });
    expect(ok.success).toBe(true);
    const bad = updateQuestionSchema.safeParse({ type: "TEXT_BLOCK", settings: { images: [{ url: "https://evil.example/a.png" }] } });
    expect(bad.success).toBe(false);
  });
});
