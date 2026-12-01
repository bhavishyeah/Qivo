import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import RichText from "./RichText";
import { resolvePipedLabel } from "../lib/piping";
import type { Question } from "../types";

const html = (text: string, transform?: (s: string) => string) =>
  renderToStaticMarkup(<RichText text={text} transform={transform} />);

describe("RichText", () => {
  it("renders strong, em, u and nested combinations", () => {
    expect(html("**b** *i* __u__")).toBe("<strong>b</strong> <em>i</em> <u>u</u>");
    expect(html("***both***")).toBe("<strong><em>both</em></strong>");
  });

  it("renders links with a safe rel and target", () => {
    expect(html("[x](https://a.com)")).toBe(
      '<a href="https://a.com" target="_blank" rel="noopener noreferrer nofollow">x</a>',
    );
  });

  it("never renders a link for other schemes", () => {
    expect(html("[x](javascript:alert(1))")).not.toContain("<a");
    expect(html("[x](data:text/html,hi)")).not.toContain("<a");
  });

  it("escapes raw HTML in text and in link text", () => {
    expect(html("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    const out = html("[<img src=x onerror=1>](https://a.com)");
    expect(out).toContain("&lt;img src=x onerror=1&gt;");
    expect(out).not.toContain("<img");
  });

  it("renders legacy plain labels exactly as typed", () => {
    const { legacy } = JSON.parse(
      readFileSync(new URL("../../../../test-vectors/richText.json", import.meta.url), "utf8"),
    ) as { legacy: string[] };
    for (const s of legacy) {
      const out = html(s);
      expect(out).not.toMatch(/<(strong|em|u|a)[ >]/);
      expect(out.replaceAll("&amp;", "&").replaceAll("&#x27;", "'").replaceAll("&quot;", '"')).toBe(s);
    }
  });

  it("applies the transform to text only, so an answer cannot inject formatting", () => {
    const questions: Question[] = [{ id: "question_a", label: "Name", type: "SHORT_TEXT", required: false }];
    const piped = (s: string) => resolvePipedLabel(s, questions, { question_a: "**evil** [x](https://evil.com)" });
    const out = html("Hi {{question_a}}, **welcome**", piped);
    expect(out).toBe("Hi **evil** [x](https://evil.com), <strong>welcome</strong>");
  });

  it("does not transform link URLs", () => {
    expect(html("[go](https://a.com/x)", (s) => s.toUpperCase())).toContain('href="https://a.com/x"');
  });
});