export type Core = typeof import("./richtext-editor");

export let core: Core | null = null;
let corePromise: Promise<Core> | null = null;

/** Loads the ProseMirror core once. A failed load is retried on the next call. */
export function loadRichTextCore(): Promise<Core> {
  if (!corePromise) {
    corePromise = import("./richtext-editor")
      .then((m) => {
        core = m;
        return m;
      })
      .catch((err: unknown) => {
        corePromise = null;
        throw err;
      });
  }
  return corePromise;
}

/** Warm the editor chunk in idle time (called by the builder page). Never throws. */
export function prefetchRichTextCore(): void {
  const run = () => {
    loadRichTextCore().catch(() => undefined);
  };
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run);
  else setTimeout(run, 300);
}
