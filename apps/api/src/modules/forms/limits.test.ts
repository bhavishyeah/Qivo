import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as limits from "./limits.js";

// The web mirror (apps/web/src/lib/limits.ts) must export exactly the same numbers.
function readConstants(path: string): Record<string, number> {
  const text = readFileSync(path, "utf8");
  const out: Record<string, number> = {};
  for (const m of text.matchAll(/^export const ([A-Z0-9_]+) = (\d+);/gm)) out[m[1]!] = Number(m[2]);
  return out;
}

describe("form limits", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const api = readConstants(resolve(here, "limits.ts"));
  const web = readConstants(resolve(here, "../../../../web/src/lib/limits.ts"));

  it("parses every exported constant from the API file", () => {
    expect(Object.keys(api).sort()).toEqual(Object.keys(limits).sort());
    for (const [k, v] of Object.entries(api)) expect((limits as Record<string, number>)[k]).toBe(v);
  });

  it("web and API export identical limits", () => {
    expect(web).toEqual(api);
  });

  it("raised caps are in place", () => {
    expect(api["OPTION_LABEL_MAX"]).toBe(500);
    expect(api["OPTION_VALUE_MAX"]).toBeGreaterThanOrEqual(api["OPTION_LABEL_MAX"]!);
    expect(api["FORM_DESCRIPTION_MAX"]).toBe(5000);
  });
});
