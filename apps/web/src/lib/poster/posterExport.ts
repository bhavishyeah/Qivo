// Export helpers: PNG blob, Web Share with a file, download fallback.

type ShareNav = Pick<Navigator, "share" | "canShare">;

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), "image/png");
    } catch {
      resolve(null);
    }
  });
}

/** True when this browser can share an image file (phones). Never throws. */
export function canShareFiles(nav: Partial<ShareNav> | undefined = typeof navigator !== "undefined" ? navigator : undefined): boolean {
  try {
    if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function") return false;
    const probe = new File([new Uint8Array(1)], "poster.png", { type: "image/png" });
    return nav.canShare({ files: [probe] }) === true;
  } catch {
    return false;
  }
}

/** Download a blob. The object URL is revoked late because iOS Safari needs it alive after the click. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type ShareResult = "shared" | "cancelled" | "fallback";

/** Share the PNG through the system share sheet. Cancel is silent; any other failure downloads the file. */
export async function sharePoster(
  blob: Blob,
  filename: string,
  url: string,
  title: string,
  nav: Partial<ShareNav> | undefined = typeof navigator !== "undefined" ? navigator : undefined,
): Promise<ShareResult> {
  try {
    const file = new File([blob], filename, { type: "image/png" });
    if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function" || !nav.canShare({ files: [file] })) {
      throw new Error("File sharing is not supported.");
    }
    await nav.share({ files: [file], title, text: url });
    return "shared";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    if ((error as { name?: string } | null)?.name === "AbortError") return "cancelled";
    console.warn("Poster share failed, downloading instead.", error);
    downloadBlob(blob, filename);
    return "fallback";
  }
}
