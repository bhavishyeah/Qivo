import { describe, expect, it } from "vitest";
import {
  FILE_TYPE_GROUPS,
  allowedGroupLabels,
  buildAccept,
  isGroupSelected,
  toggleGroup,
  validateUploadFile,
} from "./fileUpload";

const MB = 1024 * 1024;
const group = (id: string) => FILE_TYPE_GROUPS.find((g) => g.id === id)!;

describe("file upload groups", () => {
  it("toggles a group's MIME types and 'any' is the empty list", () => {
    const on = toggleGroup([], group("spreadsheets"), true);
    expect(on).toHaveLength(2);
    expect(isGroupSelected(on, group("spreadsheets"))).toBe(true);
    expect(isGroupSelected(on, group("pdf"))).toBe(false);
    expect(toggleGroup(on, group("spreadsheets"), false)).toEqual([]);
  });

  it("builds the accept attribute with MIME types and extensions", () => {
    expect(buildAccept([])).toBe("");
    expect(buildAccept(["image/*", "application/pdf"])).toBe("image/*,application/pdf,.pdf");
    expect(buildAccept(["application/msword"])).toBe("application/msword,.doc");
  });

  it("lists group names", () => {
    expect(allowedGroupLabels(["image/*", "application/pdf"])).toEqual(["Images", "PDF"]);
  });
});

describe("validateUploadFile", () => {
  it("rejects an oversized file with the exact friendly message", () => {
    const msg = validateUploadFile(
      { name: "a.pdf", type: "application/pdf", size: 7.2 * MB },
      { maxFileSizeMB: 5 },
    );
    expect(msg).toBe("This file is 7.2 MB. The limit is 5 MB.");
  });

  it("defaults to 5 MB and accepts a file at the limit", () => {
    expect(validateUploadFile({ name: "a.png", type: "image/png", size: 5 * MB }, undefined)).toBeNull();
    expect(validateUploadFile({ name: "a.png", type: "image/png", size: 5 * MB + 1 }, {})).not.toBeNull();
  });

  it("rejects a disallowed type and lists the allowed ones", () => {
    const msg = validateUploadFile(
      { name: "a.png", type: "image/png", size: 100 },
      { allowedFileTypes: ["application/pdf"] },
    );
    expect(msg).toBe("This file type is not allowed. Allowed: PDF.");
  });

  it("accepts by MIME or by extension when the browser reports no type", () => {
    const s = { allowedFileTypes: [...group("documents").mimes] };
    expect(validateUploadFile({ name: "a.docx", type: "", size: 100 }, s)).toBeNull();
    expect(validateUploadFile({ name: "a.doc", type: "application/msword", size: 100 }, s)).toBeNull();
    expect(validateUploadFile({ name: "a.xlsx", type: "", size: 100 }, s)).not.toBeNull();
  });

  it("accepts any image for the Images group", () => {
    expect(
      validateUploadFile({ name: "x.webp", type: "image/webp", size: 100 }, { allowedFileTypes: ["image/*"] }),
    ).toBeNull();
  });
});
