// Seats label for the poster: which text to draw, and the live "seats left" read.
// The number comes from the public form endpoint the respondent page already uses, so
// the poster shows exactly what a respondent would see. It is a snapshot.
import type { PosterSeatsLabel } from "./posterTypes";

export const LIMITED_SEATS_TEXT = "Limited seats";
export const FULLY_BOOKED_TEXT = "Fully booked";

export type SeatsInput = {
  label: PosterSeatsLabel;
  /** settings.capacity.enabled: without a seat limit no seats text is drawn at all. */
  capacityEnabled: boolean;
  /** settings.capacity.limit (owner record, no network). */
  limit?: number | undefined;
  /** Last live number read, or null when none was read. */
  seatsLeft: number | null;
};

/** The text to draw, or undefined when nothing is shown. A missing number falls back to "Limited seats". */
export function resolveSeatsText(i: SeatsInput): string | undefined {
  if (!i.capacityEnabled || i.label === "hide") return undefined;
  if (i.label === "total") {
    return typeof i.limit === "number" && Number.isFinite(i.limit) && i.limit > 0 ? `Total seats: ${Math.floor(i.limit)}` : LIMITED_SEATS_TEXT;
  }
  if (i.label === "left") {
    if (i.seatsLeft === null || !Number.isFinite(i.seatsLeft)) return LIMITED_SEATS_TEXT;
    const n = Math.max(0, Math.floor(i.seatsLeft));
    return n === 0 ? FULLY_BOOKED_TEXT : `Seats left: ${n}`;
  }
  return LIMITED_SEATS_TEXT;
}

export const SEATS_SNAPSHOT_NOTE =
  "Seats left is a snapshot taken when the poster is drawn or downloaded. It goes out of date as people register.";

/** Note under the control when the live read for the preview failed. */
export function previewFailureNote(last: number | null): string {
  return last === null
    ? "Could not read the live count, showing Limited seats."
    : `Could not read the live count, showing the last number (${last}).`;
}

/** Notice at Download or Share when the fresh read failed and the file uses what the preview showed. */
export function exportFailureNote(last: number | null): string {
  return last === null
    ? "Could not refresh the seat count, the file says Limited seats."
    : `Could not refresh the seat count, the file uses the last number read (${last}).`;
}

export type SeatsRead = { ok: true; value: number } | { ok: false };

export type SeatsReader = {
  /** `fresh` bypasses the cache. A failed read never throws. */
  read(fresh: boolean): Promise<SeatsRead>;
  /** Last number read successfully in this session. */
  last(): number | null;
};

export const SEATS_CACHE_MS = 10_000;
export const SEATS_TIMEOUT_MS = 3_000;

/** Reader with a 10 s cache and a 3 s timeout. `fetchLeft` must honour the abort signal. */
export function createSeatsReader(
  fetchLeft: (signal: AbortSignal) => Promise<number>,
  opts: { ttlMs?: number; timeoutMs?: number; now?: () => number } = {},
): SeatsReader {
  const ttl = opts.ttlMs ?? SEATS_CACHE_MS;
  const timeoutMs = opts.timeoutMs ?? SEATS_TIMEOUT_MS;
  const now = opts.now ?? (() => Date.now());
  let value: number | null = null;
  let at = 0;
  return {
    last: () => value,
    async read(fresh) {
      if (!fresh && value !== null && now() - at < ttl) return { ok: true, value };
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("Timed out reading the seat count."));
        }, timeoutMs);
      });
      try {
        const n = await Promise.race([fetchLeft(controller.signal), timeout]);
        if (typeof n !== "number" || !Number.isFinite(n)) throw new Error("No seat count in the response.");
        value = Math.max(0, Math.floor(n));
        at = now();
        return { ok: true, value };
      } catch (error) {
        console.warn("Could not read the live seat count.", error);
        return { ok: false };
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
}
