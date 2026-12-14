// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readConstants(path: string): Record<string, number> {
  const text = readFileSync(path, "utf8");
  const out: Record<string, number> = {};
  for (const m of text.matchAll(/^export const ([A-Z0-9_]+) = (\d+);/gm)) out[m[1]!] = Number(m[2]);
  return out;
}

describe("limits mirror", () => {
  it("exports the same numbers as apps/api/src/modules/forms/limits.ts", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const web = readConstants(resolve(here, "limits.ts"));
    const api = readConstants(resolve(here, "../../../api/src/modules/forms/limits.ts"));
    expect(Object.keys(web).length).toBeGreaterThan(10);
    expect(web).toEqual(api);
  });
});
