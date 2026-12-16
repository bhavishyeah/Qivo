import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GOOGLE_FONT_LIST } from "./theme";
import { SELF_HOSTED_FONTS } from "./formFonts.generated";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const fontDir = fileURLToPath(new URL("../../public/fonts/form/", import.meta.url));

describe("generated self-hosted font lists", () => {
  it("web and API lists are identical", () => {
    const api = read("../../../api/src/modules/forms/formFonts.generated.ts");
    const apiNames = [...api.matchAll(/^\s+"([^"]+)",$/gm)].map((m) => m[1]);
    expect(apiNames).toEqual(SELF_HOSTED_FONTS.map((f) => f.name));
    expect(SELF_HOSTED_FONTS.length).toBeGreaterThan(0);
  });

  it("every listed family has at least one upright file on disk and a license", () => {
    for (const f of SELF_HOSTED_FONTS) {
      expect(f.weights.length).toBeGreaterThan(0);
      for (const w of f.weights) expect(existsSync(`${fontDir}${f.fileBase}-${w}.woff2`)).toBe(true);
      for (const w of f.italics) expect(existsSync(`${fontDir}${f.fileBase}-${w}-italic.woff2`)).toBe(true);
      expect(existsSync(`${fontDir}LICENSES/${f.fileBase}.txt`)).toBe(true);
    }
  });

  it("generated CSS declares an @font-face for every file and requests nothing remote", () => {
    const css = read("../styles/form-fonts.generated.css");
    for (const f of SELF_HOSTED_FONTS) {
      for (const w of f.weights) expect(css).toContain(`/fonts/form/${f.fileBase}-${w}.woff2`);
      expect(css).toContain(`font-family: "${f.cssFamily}"`);
    }
    expect(css).not.toMatch(/https?:/);
    expect(css).toContain("font-display: swap");
  });

  it("does not duplicate a Google family and has unique names", () => {
    const names = SELF_HOSTED_FONTS.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect((GOOGLE_FONT_LIST as readonly string[]).includes(n)).toBe(false);
  });
});

describe("fonts:scan", () => {
  it("is idempotent: rerunning it leaves the committed generated files unchanged", () => {
    const files = [
      "formFonts.generated.ts",
      "../styles/form-fonts.generated.css",
      "../../../api/src/modules/forms/formFonts.generated.ts",
    ];
    const before = files.map(read);
    execFileSync(process.execPath, [fileURLToPath(new URL("../../scripts/fonts-scan.mjs", import.meta.url))], { stdio: "pipe" });
    expect(files.map(read)).toEqual(before);
  });
});
