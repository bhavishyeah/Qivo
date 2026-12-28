// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { canShareFiles, downloadBlob, sharePoster } from "./posterExport";

const blob = new Blob(["x"], { type: "image/png" });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("canShareFiles", () => {
  it("is true only when canShare accepts files", () => {
    expect(canShareFiles({ share: vi.fn(), canShare: () => true })).toBe(true);
    expect(canShareFiles({ share: vi.fn(), canShare: () => false })).toBe(false);
    expect(canShareFiles({ share: vi.fn() })).toBe(false);
    expect(canShareFiles({})).toBe(false);
    expect(canShareFiles(undefined)).toBe(false);
  });
  it("is false when canShare throws", () => {
    expect(
      canShareFiles({
        share: vi.fn(),
        canShare: () => {
          throw new Error("boom");
        },
      }),
    ).toBe(false);
  });
});

describe("sharePoster", () => {
  it("shares the PNG file", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const result = await sharePoster(blob, "p.png", "https://x/f/a", "Title", { share, canShare: () => true });
    expect(result).toBe("shared");
    const arg = share.mock.calls[0]![0] as { files: File[]; title: string };
    expect(arg.files[0]!.name).toBe("p.png");
    expect(arg.files[0]!.type).toBe("image/png");
    expect(arg.title).toBe("Title");
  });
  it("stays silent on cancel", async () => {
    const abort = Object.assign(new Error("cancel"), { name: "AbortError" });
    const share = vi.fn().mockRejectedValue(abort);
    const dl = vi.fn(() => "blob:x");
    URL.createObjectURL = dl;
    expect(await sharePoster(blob, "p.png", "u", "t", { share, canShare: () => true })).toBe("cancelled");
    expect(dl).not.toHaveBeenCalled();
  });
  it("downloads on any other failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const share = vi.fn().mockRejectedValue(new Error("nope"));
    expect(await sharePoster(blob, "p.png", "u", "t", { share, canShare: () => true })).toBe("fallback");
    expect(click).toHaveBeenCalled();
  });
  it("downloads when sharing files is unsupported", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    expect(await sharePoster(blob, "p.png", "u", "t", {})).toBe("fallback");
  });
});

describe("downloadBlob", () => {
  it("revokes the object URL late, not immediately", () => {
    vi.useFakeTimers();
    URL.createObjectURL = vi.fn(() => "blob:x");
    const revoke = vi.fn();
    URL.revokeObjectURL = revoke;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    downloadBlob(blob, "p.png");
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });
});
