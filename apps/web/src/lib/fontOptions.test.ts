import { describe, expect, it } from "vitest";
import { buildFontOptions } from "./fontOptions";

describe("buildFontOptions", () => {
  it("groups Self-hosted before Google after the Default entry", () => {
    const o = buildFontOptions("", "");
    expect(o[0]).toMatchObject({ value: "", label: "Default" });
    const groups = o.slice(1).map((x) => x.group);
    expect(groups.indexOf("Google")).toBeGreaterThan(groups.lastIndexOf("Self-hosted"));
    expect(o.find((x) => x.value === "Fraunces")?.labelStyle?.fontFamily).toContain("Fraunces (self-hosted)");
  });
  it("filters by search text and always keeps the selected font", () => {
    expect(buildFontOptions("plex", "").map((x) => x.value)).toEqual(["", "IBM Plex Mono"]);
    expect(buildFontOptions("zzz", "Lora").map((x) => x.value)).toEqual(["", "Lora"]);
  });
});
