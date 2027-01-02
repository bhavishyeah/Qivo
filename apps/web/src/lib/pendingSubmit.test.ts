// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  OAUTH_PREFIX,
  PENDING_PREFIX,
  PENDING_TTL_MS,
  clearIdentityRecords,
  createPending,
  deletePending,
  findLatestPending,
  parsePending,
  pendingKey,
  persistPendingForNavigation,
  readPending,
  withSnapshot,
  writePending,
} from "./pendingSubmit";
import {
  CALLBACK_PATH,
  consumeOauthRecord,
  oauthKey,
  parseCallbackFragment,
  purgeStaleOauth,
  startGoogleRedirect,
  type OauthRecord,
} from "./googleRedirect";
import { __resetMemoryStorage } from "./safeStorage";

const snapshot = {
  answers: { q1: "Asha", q2: ["a", "b"] },
  email: "asha@example.com",
  history: [0, 1],
  shuffleSeed: "seed",
  respondentAmount: "250",
  manualPay: { utr: "UTR123456", proofUrl: "https://example.com/p.png" },
  resumeToken: "tok",
};

function make(slug = "demo", at = Date.now()) {
  return createPending({ slug, formId: "f1", schemaVersion: 3, snapshot, promptOpen: true, now: at });
}

beforeEach(() => {
  localStorage.clear();
  __resetMemoryStorage();
  vi.restoreAllMocks();
});

describe("pending record access field", () => {
  it("keeps the verified access code / roll number through a write and read", () => {
    const rec = createPending({
      slug: "demo",
      formId: "f1",
      schemaVersion: 3,
      snapshot: { ...snapshot, access: { rollNumber: "2021-CS-014" } },
      promptOpen: true,
    });
    expect(persistPendingForNavigation(rec)).toBe(true);
    expect(readPending(pendingKey("demo", rec.attemptId))?.access).toEqual({ rollNumber: "2021-CS-014" });
    expect(withSnapshot(rec, { ...snapshot, access: null }).access).toBeNull();
  });
});
describe("pending record", () => {
  it("round-trips every submission field and expires after 6 hours", () => {
    const rec = make();
    expect(writePending(rec)).toBe(true);
    const back = readPending(pendingKey("demo", rec.attemptId));
    expect(back).toMatchObject({ ...snapshot, schemaVersion: 3, state: "awaiting-auth", promptOpen: true });
    expect(rec.expiresAt - rec.savedAt).toBe(PENDING_TTL_MS);
    expect(parsePending(JSON.stringify(rec), rec.expiresAt + 1)).toBeNull();
  });

  it("deletes invalid, expired and other-form records when reading", () => {
    localStorage.setItem(`${PENDING_PREFIX}demo:bad`, "{not json");
    localStorage.setItem(`${PENDING_PREFIX}demo:old`, JSON.stringify({ ...make(), expiresAt: Date.now() - 1 }));
    expect(findLatestPending("demo", "f1")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("is keyed by slug AND attemptId, so two attempts never overwrite each other", () => {
    const a = make("demo", 1000);
    const b = make("demo", 2000);
    writePending(a);
    writePending(b);
    expect(a.attemptId).not.toBe(b.attemptId);
    expect(localStorage.length).toBe(2);
    expect(findLatestPending("demo", "f1", 3000)?.attemptId).toBe(b.attemptId);
    deletePending("demo", b.attemptId);
    expect(findLatestPending("demo", "f1", 3000)?.attemptId).toBe(a.attemptId);
  });

  it("ignores a record that belongs to a different form id", () => {
    writePending(make());
    expect(findLatestPending("demo", "another-form")).toBeNull();
  });

  it("withSnapshot refreshes the fields and the expiry", () => {
    const rec = make("demo", 1000);
    const next = withSnapshot(rec, { ...snapshot, answers: { q1: "Changed" } }, 5000);
    expect(next.answers).toEqual({ q1: "Changed" });
    expect(next.expiresAt).toBe(5000 + PENDING_TTL_MS);
    expect(next.attemptId).toBe(rec.attemptId);
    expect(next.submissionKey).toBe(rec.submissionKey);
  });

  it("clearIdentityRecords removes pending and oauth records, nothing else", () => {
    writePending(make());
    localStorage.setItem(`${OAUTH_PREFIX}abc`, "{}");
    localStorage.setItem("qivo-color-scheme", "dark");
    clearIdentityRecords();
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem("qivo-color-scheme")).toBe("dark");
  });
});

describe("persistPendingForNavigation", () => {
  it("returns true only after a verified write and read-back", () => {
    const rec = make();
    expect(persistPendingForNavigation(rec)).toBe(true);
    expect(JSON.parse(localStorage.getItem(pendingKey("demo", rec.attemptId))!)).toMatchObject({ answers: snapshot.answers });
  });

  it("refuses (and removes the half-written key) when setItem throws a quota error", () => {
    const rec = make();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(persistPendingForNavigation(rec)).toBe(false);
    vi.restoreAllMocks();
    expect(localStorage.getItem(pendingKey("demo", rec.attemptId))).toBeNull();
  });

  it("refuses when the read-back returns nothing", () => {
    const rec = make();
    vi.spyOn(Storage.prototype, "getItem").mockReturnValue(null);
    expect(persistPendingForNavigation(rec)).toBe(false);
  });

  it("refuses when the read-back differs from what was written", () => {
    const rec = make();
    vi.spyOn(Storage.prototype, "getItem").mockReturnValue(JSON.stringify({ ...rec, answers: { q1: "other" } }));
    expect(persistPendingForNavigation(rec)).toBe(false);
  });

  it("never touches the in-memory fallback", () => {
    const rec = make();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(persistPendingForNavigation(rec)).toBe(false);
    // writePending falls back to memory (for in-place flows only)...
    expect(writePending(rec)).toBe(false);
    expect(readPending(pendingKey("demo", rec.attemptId))?.attemptId).toBe(rec.attemptId);
  });
});

describe("Google redirect", () => {
  const origin = "https://qivo.test";

  it("stores the pending record and a single-use oauth record, then navigates to Google", () => {
    const rec = make();
    const navigate = vi.fn();
    const result = startGoogleRedirect({ record: rec, clientId: "client-id", origin, navigate });
    expect(result).toBe("started");
    const url = new URL(navigate.mock.calls[0]![0] as string);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("response_type")).toBe("id_token");
    expect(url.searchParams.get("redirect_uri")).toBe(`${origin}${CALLBACK_PATH}`);
    const state = url.searchParams.get("state")!;
    const nonce = url.searchParams.get("nonce")!;
    expect(state).toMatch(/^[0-9a-f]{32}$/);
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    const stored = JSON.parse(localStorage.getItem(oauthKey(state))!) as OauthRecord;
    expect(stored).toMatchObject({ slug: "demo", attemptId: rec.attemptId, nonce, pendingKey: pendingKey("demo", rec.attemptId) });
    expect(localStorage.getItem(pendingKey("demo", rec.attemptId))).not.toBeNull();
  });

  it("does not navigate when storage cannot hold the records", () => {
    const navigate = vi.fn();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(startGoogleRedirect({ record: make(), clientId: "client-id", origin, navigate })).toBe("storage-failed");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("reports an unconfigured client id without navigating", () => {
    const navigate = vi.fn();
    expect(startGoogleRedirect({ record: make(), clientId: undefined, origin, navigate })).toBe("not-configured");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("H1: two tabs on the same form each return to their own record", () => {
    const tabA = make("demo", 1000);
    const tabB = createPending({
      slug: "demo",
      formId: "f1",
      schemaVersion: 3,
      snapshot: { ...snapshot, answers: { q1: "Tab B answers" } },
      promptOpen: true,
      now: 1500,
    });
    const urls: string[] = [];
    startGoogleRedirect({ record: tabA, clientId: "c", origin, now: 1000, navigate: (u) => urls.push(u) });
    startGoogleRedirect({ record: tabB, clientId: "c", origin, now: 1500, navigate: (u) => urls.push(u) });
    const stateA = new URL(urls[0]!).searchParams.get("state");
    const stateB = new URL(urls[1]!).searchParams.get("state");
    expect(stateA).not.toBe(stateB);

    // B returns first, then A. Each gets only its own attempt and record.
    const returnedB = consumeOauthRecord(stateB, 2000)!;
    const returnedA = consumeOauthRecord(stateA, 2100)!;
    expect(returnedB.attemptId).toBe(tabB.attemptId);
    expect(returnedA.attemptId).toBe(tabA.attemptId);
    expect(readPending(returnedB.pendingKey, 2000)?.answers).toEqual({ q1: "Tab B answers" });
    expect(readPending(returnedA.pendingKey, 2100)?.answers).toEqual(snapshot.answers);
    expect(returnedA.nonce).not.toBe(returnedB.nonce);
  });

  it("the oauth record is single use", () => {
    const urls: string[] = [];
    startGoogleRedirect({ record: make(), clientId: "c", origin, navigate: (u) => urls.push(u) });
    const state = new URL(urls[0]!).searchParams.get("state");
    expect(consumeOauthRecord(state)).not.toBeNull();
    expect(consumeOauthRecord(state)).toBeNull();
  });

  it("rejects an unknown state, a missing state and an expired record", () => {
    const urls: string[] = [];
    startGoogleRedirect({ record: make(), clientId: "c", origin, now: 1000, navigate: (u) => urls.push(u) });
    const state = new URL(urls[0]!).searchParams.get("state");
    expect(consumeOauthRecord("0".repeat(32), 1100)).toBeNull();
    expect(consumeOauthRecord(null, 1100)).toBeNull();
    expect(consumeOauthRecord(state, 1000 + 11 * 60 * 1000)).toBeNull();
  });

  it("rejects a record whose slug is not a valid form slug (never a navigation target)", () => {
    const bad: OauthRecord = {
      state: "s".repeat(32),
      nonce: "n".repeat(32),
      slug: "//evil.example.com",
      attemptId: "a".repeat(22),
      formId: "f1",
      submissionKey: "k".repeat(22),
      pendingKey: pendingKey("//evil.example.com", "a".repeat(22)),
      consent: { version: "v", at: 1 },
      createdAt: Date.now(),
    };
    localStorage.setItem(oauthKey(bad.state), JSON.stringify(bad));
    expect(consumeOauthRecord(bad.state)).toBeNull();
  });

  it("purges stale oauth records on every callback load", () => {
    localStorage.setItem(`${OAUTH_PREFIX}old`, JSON.stringify({ createdAt: 1 }));
    localStorage.setItem(`${OAUTH_PREFIX}junk`, "nope");
    purgeStaleOauth(Date.now());
    expect(localStorage.length).toBe(0);
  });

  it("parses the callback fragment, including errors", () => {
    expect(parseCallbackFragment("#id_token=abc&state=xyz")).toEqual({ idToken: "abc", state: "xyz", error: null });
    expect(parseCallbackFragment("#error=access_denied&state=xyz")).toEqual({ idToken: null, state: "xyz", error: "access_denied" });
  });
});
