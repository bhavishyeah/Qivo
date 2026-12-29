// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { usePendingSync } from "./usePendingSync";
import { createPending, findLatestPending, pendingKey, writePending, type PendingSnapshot } from "./pendingSubmit";
import { __resetMemoryStorage } from "./safeStorage";

const stored: PendingSnapshot = {
  answers: { q1: "Typed before the sign-in redirect" },
  email: "asha@example.com",
  history: [0, 1],
  shuffleSeed: "seed",
  respondentAmount: "100",
  manualPay: { utr: "", proofUrl: "" },
  resumeToken: null,
};
const empty: PendingSnapshot = {
  answers: {},
  email: "",
  history: [0],
  shuffleSeed: null,
  respondentAmount: "",
  manualPay: { utr: "", proofUrl: "" },
  resumeToken: null,
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  __resetMemoryStorage();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("usePendingSync (H3)", () => {
  it("never overwrites the stored draft with the page's empty initial state before the restore has run", () => {
    const record = createPending({ slug: "demo", formId: "f1", schemaVersion: 1, snapshot: stored, promptOpen: true });
    writePending(record);
    const recordRef = { current: record };

    // The form fetch is delayed: the page still holds its empty state and the
    // restore coordinator has not run (restoreComplete is false).
    const { rerender } = renderHook((props) => usePendingSync(props), {
      initialProps: { recordRef, hasRecord: true, snapshot: empty, restoreComplete: false },
    });
    vi.advanceTimersByTime(5000);
    expect(findLatestPending("demo", "f1")?.answers).toEqual(stored.answers);
    expect(localStorage.getItem(pendingKey("demo", record.attemptId))).toContain("Typed before the sign-in redirect");

    // Restore completes and the page now holds the restored values: writes resume.
    rerender({ recordRef, hasRecord: true, snapshot: { ...stored, answers: { q1: "Edited after restore" } }, restoreComplete: true });
    vi.advanceTimersByTime(500);
    expect(findLatestPending("demo", "f1")?.answers).toEqual({ q1: "Edited after restore" });
  });

  it("writes nothing when there is no record yet", () => {
    const recordRef = { current: null };
    renderHook(() => usePendingSync({ recordRef, hasRecord: false, snapshot: empty, restoreComplete: true }));
    vi.advanceTimersByTime(5000);
    expect(localStorage.length).toBe(0);
  });

  it("debounces: a burst of edits produces one write with the newest values", () => {
    const record = createPending({ slug: "demo", formId: "f1", schemaVersion: 1, snapshot: stored, promptOpen: false });
    writePending(record);
    const recordRef = { current: record };
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { rerender } = renderHook((props) => usePendingSync(props), {
      initialProps: { recordRef, hasRecord: true, snapshot: stored, restoreComplete: true },
    });
    for (const text of ["a", "ab", "abc"]) {
      rerender({ recordRef, hasRecord: true, snapshot: { ...stored, answers: { q1: text } }, restoreComplete: true });
      vi.advanceTimersByTime(100);
    }
    expect(setItem).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(findLatestPending("demo", "f1")?.answers).toEqual({ q1: "abc" });
  });
});
