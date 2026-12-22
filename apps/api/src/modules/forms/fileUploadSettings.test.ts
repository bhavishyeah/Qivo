import { describe, expect, it } from "vitest";
import {
  FILE_UPLOAD_MIME_TYPES,
  MAX_FILE_UPLOAD_MB,
  validateQuestionSettings,
} from "./questionTypes.js";

describe("FILE_UPLOAD settings validation", () => {
  it("accepts defaults and every allowed size", () => {
    expect(validateQuestionSettings("FILE_UPLOAD", undefined)).toBeNull();
    expect(validateQuestionSettings("FILE_UPLOAD", {})).toBeNull();
    for (const size of [1, 2, 5, 10]) {
      expect(validateQuestionSettings("FILE_UPLOAD", { maxFileSizeMB: size })).toBeNull();
    }
  });

  it("still saves legacy sizes up to the old 50 MB ceiling", () => {
    expect(MAX_FILE_UPLOAD_MB).toBe(10);
    for (const size of [11, 20, 50, 2.5]) {
      expect(validateQuestionSettings("FILE_UPLOAD", { maxFileSizeMB: size })).toBeNull();
    }
  });
  it("rejects sizes above the legacy ceiling, below 1 or non-numeric", () => {
    for (const size of [0, -1, 51, "5", null, Number.NaN]) {
      expect(validateQuestionSettings("FILE_UPLOAD", { maxFileSizeMB: size })).not.toBeNull();
    }
  });

  it("accepts the supported MIME list and an empty (any type) list", () => {
    expect(validateQuestionSettings("FILE_UPLOAD", { allowedFileTypes: [] })).toBeNull();
    expect(
      validateQuestionSettings("FILE_UPLOAD", { allowedFileTypes: [...FILE_UPLOAD_MIME_TYPES] }),
    ).toBeNull();
  });

  it("rejects unknown or malformed type lists", () => {
    for (const types of [["text/html"], ["application/x-msdownload"], "pdf", [1], [{}]]) {
      expect(validateQuestionSettings("FILE_UPLOAD", { allowedFileTypes: types })).not.toBeNull();
    }
  });

  it("does not affect other question types", () => {
    expect(validateQuestionSettings("SHORT_TEXT", { maxFileSizeMB: 99 })).toBeNull();
  });
});
