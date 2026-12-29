import { useEffect, type RefObject } from "react";
import { withSnapshot, writePending, type PendingRecord, type PendingSnapshot } from "./pendingSubmit";

/**
 * Keeps the stored pending record in step with the form while a record exists,
 * whether the prompt is open or closed (debounced), so closing the prompt,
 * editing and reloading restores the newest values.
 *
 * Writes are DISABLED until `restoreComplete`. Before the restore coordinator
 * has applied the stored record, the page still holds its empty initial state,
 * and writing that over the stored draft would destroy it (a delayed form fetch
 * must never do this). The latest record is read from a ref, not a closure.
 */
export function usePendingSync(opts: {
  recordRef: RefObject<PendingRecord | null>;
  hasRecord: boolean;
  snapshot: PendingSnapshot;
  restoreComplete: boolean;
  debounceMs?: number;
}): void {
  const { recordRef, hasRecord, snapshot, restoreComplete, debounceMs = 400 } = opts;
  useEffect(() => {
    if (!restoreComplete || !hasRecord) return;
    const timer = setTimeout(() => {
      const current = recordRef.current;
      if (!current) return;
      const next = withSnapshot(current, snapshot);
      recordRef.current = next;
      writePending(next);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [recordRef, hasRecord, snapshot, restoreComplete, debounceMs]);
}
