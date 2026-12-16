// Static-markup tests for display-only blocks and question images.
import "./__a11yStub";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChangeEvent } from "react";
import { QuestionField } from "./PublicFormPage";
import type { Question } from "../types";

const noop = () => {};
const noopInput: (
  id: string,
  e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
) => void = () => {};

function render(question: Question): string {
  return renderToStaticMarkup(
    <QuestionField
      question={question}
      value={undefined}
      slug="demo"
      allQuestions={[question]}
      answers={{}}
      onChange={noop}
      onInputChange={noopInput}
      onBlur={noop}
    />,
  );
}

const IMG = "https://res.cloudinary.com/demo/image/upload/v1/a.png";

describe("PublicFormPage blocks and images", () => {
  it("renders a TEXT_BLOCK as heading + paragraph with no input or required mark", () => {
    const html = render({
      id: "t1",
      label: "About you",
      description: "Line one\nLine two",
      type: "TEXT_BLOCK",
      required: true,
    });
    expect(html).toContain("<h3");
    expect(html).toContain("About you");
    expect(html).toContain("Line one");
    // pre-wrap comes from the .question-block-text class (a div, so lists and alignment are valid).
    expect(html).toContain("question-block-text");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("required-mark");
  });

  it("renders a TEXT_BLOCK gallery from settings.images and from a legacy imageUrl", () => {
    const gallery = render({
      id: "t2", label: "Venue", type: "TEXT_BLOCK", required: false,
      settings: { images: [{ url: IMG, caption: "One" }, { url: IMG.replace("a.png", "b.png"), caption: "Two" }] },
    });
    expect(gallery).toContain("block-gallery");
    expect(gallery).toContain("Next image");
    expect(gallery).toContain("Image 1 of 2");
    const legacy = render({ id: "t3", label: "Venue", type: "TEXT_BLOCK", required: false, imageUrl: IMG });
    expect(legacy).toContain("block-gallery-single");
    expect(legacy).not.toContain("Next image");
    const none = render({ id: "t4", label: "Venue", type: "TEXT_BLOCK", required: false });
    expect(none).not.toContain("block-gallery");
  });

  it("leaves the standalone IMAGE_BLOCK on QuestionImage, never the gallery", () => {
    const html = render({
      id: "i2", label: "Image", type: "IMAGE_BLOCK", required: false, imageUrl: IMG,
      settings: { images: [{ url: IMG }, { url: IMG }] },
    });
    expect(html).toContain("question-image");
    expect(html).not.toContain("block-gallery");
  });

  it("renders an IMAGE_BLOCK image with its caption", () => {
    const html = render({
      id: "i1",
      label: "Image",
      type: "IMAGE_BLOCK",
      required: false,
      imageUrl: IMG,
      imageAlign: "CENTER",
      imageCaption: "Campus map",
    });
    expect(html).toContain(`<img src="${IMG}"`);
    expect(html).toContain("<figcaption");
    expect(html).toContain("Campus map");
    expect(html).not.toContain("<input");
  });

  it("renders the image of a normal question above its input", () => {
    const html = render({
      id: "q1",
      label: "Which building?",
      type: "SHORT_TEXT",
      required: false,
      imageUrl: IMG,
      imageCaption: "Pic",
    });
    expect(html).toContain(`<img src="${IMG}"`);
    expect(html).toContain('alt="Pic"');
    expect(html.indexOf("<img")).toBeLessThan(html.indexOf("<input"));
  });
});
