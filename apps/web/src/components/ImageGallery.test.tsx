// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ImageGallery } from "./ImageGallery";
import { BlockGalleryEditor } from "./BlockGalleryEditor";
import type { BlockImage } from "../lib/blockImages";

afterEach(cleanup);

const imgs = (n: number): BlockImage[] =>
  Array.from({ length: n }, (_, i) => ({ url: `https://res.cloudinary.com/demo/image/upload/v1/p${i + 1}.jpg`, caption: `Cap ${i + 1}` }));

describe("ImageGallery", () => {
  it("renders one image without carousel controls", () => {
    render(<ImageGallery images={imgs(1)} />);
    expect(screen.getByRole("img")).toBeTruthy();
    expect(screen.getByText("Cap 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next image" })).toBeNull();
  });

  it("renders nothing for no images", () => {
    const { container } = render(<ImageGallery images={[]} />);
    expect(container.innerHTML).toBe("");
  });

  it("steps with the buttons, loops and announces the position", async () => {
    const user = userEvent.setup();
    render(<ImageGallery images={imgs(3)} />);
    expect(screen.getByText("Image 1 of 3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Next image" }));
    expect(screen.getByText("Image 2 of 3")).toBeTruthy();
    expect(screen.getByText("Cap 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Previous image" }));
    await user.click(screen.getByRole("button", { name: "Previous image" }));
    expect(screen.getByText("Image 3 of 3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Next image" }));
    expect(screen.getByText("Image 1 of 3")).toBeTruthy();
  });

  it("jumps with the dots", async () => {
    const user = userEvent.setup();
    render(<ImageGallery images={imgs(4)} />);
    await user.click(screen.getByRole("button", { name: "Show image 3 of 4" }));
    expect(screen.getByText("Image 3 of 4")).toBeTruthy();
  });

  it("responds to arrow keys on the focused viewport", () => {
    const { container } = render(<ImageGallery images={imgs(3)} />);
    const viewport = container.querySelector(".block-gallery-viewport") as HTMLElement;
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    expect(screen.getByText("Image 2 of 3")).toBeTruthy();
    fireEvent.keyDown(viewport, { key: "ArrowLeft" });
    fireEvent.keyDown(viewport, { key: "ArrowLeft" });
    expect(screen.getByText("Image 3 of 3")).toBeTruthy();
  });

  it("swipes: left goes next, right goes back, a vertical drag does nothing", () => {
    const { container } = render(<ImageGallery images={imgs(3)} />);
    const viewport = container.querySelector(".block-gallery-viewport") as HTMLElement;
    const swipe = (dx: number, dy: number) => {
      fireEvent.pointerDown(viewport, { clientX: 200, clientY: 100 });
      fireEvent.pointerUp(viewport, { clientX: 200 + dx, clientY: 100 + dy });
    };
    swipe(-90, 4);
    expect(screen.getByText("Image 2 of 3")).toBeTruthy();
    swipe(0, 90);
    expect(screen.getByText("Image 2 of 3")).toBeTruthy();
    swipe(90, 0);
    expect(screen.getByText("Image 1 of 3")).toBeTruthy();
  });

  it("gives the nav buttons accessible names", () => {
    render(<ImageGallery images={imgs(2)} />);
    expect(screen.getByRole("button", { name: "Previous image" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next image" })).toBeTruthy();
  });
});

function Harness({ initial, upload }: { initial: BlockImage[]; upload?: (f: File, p: (n: number) => void) => Promise<string> }) {
  const [images, setImages] = useState(initial);
  return (
    <>
      <BlockGalleryEditor
        images={images}
        onChange={setImages}
        upload={upload ?? (async () => "https://res.cloudinary.com/demo/image/upload/v1/new.png")}
      />
      <output data-testid="urls">{images.map((i) => i.url.split("/").pop()).join(",")}</output>
      <output data-testid="caps">{images.map((i) => i.caption ?? "-").join(",")}</output>
    </>
  );
}

describe("BlockGalleryEditor", () => {
  it("adds several images in one pick", async () => {
    const user = userEvent.setup();
    let n = 0;
    const upload = vi.fn(async () => `https://res.cloudinary.com/demo/image/upload/v1/u${++n}.png`);
    const { container } = render(<Harness initial={[]} upload={upload} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    const files = [1, 2, 3].map((i) => new File(["x"], `f${i}.png`, { type: "image/png" }));
    await user.upload(input, files);
    await waitFor(() => expect(screen.getByTestId("urls").textContent).toBe("u1.png,u2.png,u3.png"));
  });

  it("rejects a wrong type without uploading and keeps the valid ones", async () => {
    const upload = vi.fn(async () => "https://res.cloudinary.com/demo/image/upload/v1/ok.png");
    const { container } = render(<Harness initial={[]} upload={upload} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "a.pdf", { type: "application/pdf" }), new File(["x"], "b.png", { type: "image/png" })] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/a\.pdf/));
    expect(upload).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("urls").textContent).toBe("ok.png");
  });

  it("stops at ten images", async () => {
    const upload = vi.fn(async () => "https://res.cloudinary.com/demo/image/upload/v1/x.png");
    const { container } = render(<Harness initial={imgs(10)} upload={upload} />);
    expect((screen.getByRole("button", { name: "Add another image" }) as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).toContain("10/10");
  });

  it("reorders with the move buttons and removes", async () => {
    const user = userEvent.setup();
    render(<Harness initial={imgs(3)} />);
    await user.click(screen.getByRole("button", { name: "Move image right" }));
    expect(screen.getByTestId("urls").textContent).toBe("p2.jpg,p1.jpg,p3.jpg");
    expect((screen.getByRole("button", { name: "Move image left" }) as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "Remove image" }));
    expect(screen.getByTestId("urls").textContent).toBe("p2.jpg,p3.jpg");
  });

  it("edits the caption of the selected image only", async () => {
    const user = userEvent.setup();
    render(<Harness initial={imgs(2)} />);
    await user.click(screen.getByRole("button", { name: "Image 2 of 2" }));
    const caption = screen.getByLabelText("Image caption");
    await user.clear(caption);
    await user.type(caption, "Hi");
    expect(screen.getByTestId("caps").textContent).toBe("Cap 1,Hi");
  });
});