import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ApiRequestError, clearToken, getToken, publicAuthedGet, publicAuthedPost, publicGet, publicPost } from "./api";
import { analyticsAllowed, clearReject, rememberReject } from "./consent";
import {
  clearIdentityRecords,
  createPending,
  deletePending,
  findLatestPending,
  newAttemptIds,
  pendingKey,
  persistPendingForNavigation,
  readPending,
  withSnapshot,
  writePending,
  type PendingRecord,
  type PendingSnapshot,
} from "./pendingSubmit";
import { decideAutoSubmit, decideGate, type MeStatus } from "./respondentSignin";
import { usePendingSync } from "./usePendingSync";
import type { PublicForm, SessionUser } from "../types";

export type PromptMode = "signin" | "consent";

const SIGNIN_STATE_TIMEOUT_MS = 5000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve("timeout");
      },
    );
  });
}

/** Re-reads the effective sign-in requirement. null when the call fails or times out. */
export async function fetchSigninState(slug: string): Promise<boolean | null> {
  const result = await withTimeout(
    publicGet<{ required: boolean }>(`/api/forms/public/${slug}/signin-state`),
    SIGNIN_STATE_TIMEOUT_MS,
  );
  return result === "timeout" ? null : result.required;
}

type Args = {
  slug: string | undefined;
  form: PublicForm | null;
  snapshot: PendingSnapshot;
  /** Applies a stored record to the page state (answers, email, history, ...). */
  restore: (record: PendingRecord, form: PublicForm) => void;
  /** Submits the form (the page's current doSubmit). */
  autoSubmit: () => void;
};

/**
 * Everything the public form page needs for "sign in at submit": the account,
 * the pending record, the prompt and the restore and auto-submit coordinator.
 * The page keeps owning the form state; this hook owns the identity flow.
 */
export function useRespondentFlow({ slug, form, snapshot, restore, autoSubmit }: Args) {
  const requiredFromForm = form?.respondentSignin?.required === true;
  const [requiredOverride, setRequiredOverride] = useState<boolean | null>(null);
  const required = requiredOverride ?? requiredFromForm;
  const requiredRef = useRef(required);
  const [me, setMe] = useState<SessionUser | null>(null);
  const [meStatus, setMeStatus] = useState<MeStatus>("unknown");
  const meRef = useRef<SessionUser | null>(null);
  const meStatusRef = useRef<MeStatus>("unknown");
  const mePromiseRef = useRef<Promise<void> | null>(null);
  const [pending, setPendingState] = useState<PendingRecord | null>(null);
  const pendingRef = useRef<PendingRecord | null>(null);
  const [restoreComplete, setRestoreComplete] = useState(false);
  const [promptMode, setPromptMode] = useState<PromptMode | null>(null);
  const [promptNotice, setPromptNotice] = useState("");
  const [promptBusy, setPromptBusy] = useState(false);
  const [redirectDisabledReason, setRedirectDisabledReason] = useState<string | null>(null);
  const [savedLine, setSavedLine] = useState(false);
  const [tabOnly, setTabOnly] = useState(false);
  const snapshotRef = useRef(snapshot);
  const restoredRef = useRef(false);
  const autoRanRef = useRef(false);
  const signinFailedRef = useRef(false);
  const dismissSentRef = useRef(false);
  /** Set when the server asked for sign-in or consent during a submit. */
  const serverPromptedRef = useRef(false);
  const restoreFnRef = useRef(restore);
  const autoSubmitRef = useRef(autoSubmit);

  useEffect(() => {
    snapshotRef.current = snapshot;
    requiredRef.current = required;
    restoreFnRef.current = restore;
    autoSubmitRef.current = autoSubmit;
  });

  const setPending = useCallback((record: PendingRecord | null) => {
    pendingRef.current = record;
    setPendingState(record);
  }, []);

  const track = useCallback(
    (event: "signin_prompt" | "signin_dismiss") => {
      const record = pendingRef.current;
      if (!slug || !record || !analyticsAllowed()) return;
      void publicPost(`/api/forms/public/${slug}/track`, { event, attemptId: record.attemptId }).catch(() => {});
    },
    [slug],
  );

  // ── Session ─────────────────────────────────────────────────────────────
  const refreshMe = useCallback((): Promise<void> => {
    const run = (async () => {
      if (!getToken()) {
        meRef.current = null;
        meStatusRef.current = "unauthenticated";
        setMe(null);
        setMeStatus("unauthenticated");
        return;
      }
      try {
        const data = await publicAuthedGet<{ user: SessionUser }>("/api/auth/me");
        meRef.current = data.user;
        meStatusRef.current = "ok";
        setMe(data.user);
        setMeStatus("ok");
      } catch (err) {
        // Only a 401 means "not signed in". Any other failure leaves the
        // decision to the submit call instead of forcing a second sign-in.
        const unauthenticated =
          err instanceof ApiRequestError && (err.code === "UNAUTHENTICATED" || err.code === "SESSION_INVALID");
        meRef.current = null;
        meStatusRef.current = unauthenticated ? "unauthenticated" : "error";
        setMe(null);
        setMeStatus(meStatusRef.current);
      }
    })();
    mePromiseRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    if (!form) return;
    void refreshMe();
  }, [form, refreshMe]);

  // ── Pending record ──────────────────────────────────────────────────────
  const ensurePending = useCallback(
    (promptOpen: boolean): PendingRecord | null => {
      if (!slug || !form) return null;
      const existing = pendingRef.current;
      if (existing) return existing;
      const record = createPending({
        slug,
        formId: form.id,
        schemaVersion: form.schema.version,
        snapshot: snapshotRef.current,
        promptOpen,
      });
      writePending(record);
      setPending(record);
      return record;
    },
    [slug, form, setPending],
  );

  const patchPending = useCallback(
    (patch: Partial<PendingRecord>): PendingRecord | null => {
      const current = ensurePending(false);
      if (!current) return null;
      const next = withSnapshot({ ...current, ...patch }, snapshotRef.current);
      writePending(next);
      setPending(next);
      return next;
    },
    [ensurePending, setPending],
  );

  /** Drops a saved payment triple (it was linked, or it can never be used). */
  const dropPayment = useCallback(() => {
    const current = pendingRef.current;
    if (!current) return;
    const { payment, ...rest } = current;
    void payment;
    writePending(rest);
    setPending(rest);
  }, [setPending]);

  /** A new idempotency key for the same attempt (the answers changed or the old key is dead). */
  const rotateSubmissionKey = useCallback(() => {
    patchPending({ submissionKey: newAttemptIds().submissionKey });
  }, [patchPending]);

  const removePending = useCallback(() => {
    const record = pendingRef.current;
    if (record) deletePending(record.slug, record.attemptId);
    setPending(null);
  }, [setPending]);

  usePendingSync({
    recordRef: pendingRef,
    hasRecord: pending !== null,
    snapshot,
    restoreComplete,
  });

  // ── Prompt ──────────────────────────────────────────────────────────────
  const openPrompt = useCallback(
    (mode: PromptMode, notice = "") => {
      const record = ensurePending(true);
      if (!record) return;
      dismissSentRef.current = false;
      patchPending({ promptOpen: true, state: "awaiting-auth" });
      setPromptNotice(notice);
      setSavedLine(false);
      setPromptMode(mode);
      track("signin_prompt");
    },
    [ensurePending, patchPending, track],
  );

  const closePrompt = useCallback(() => {
    if (!dismissSentRef.current) {
      dismissSentRef.current = true;
      track("signin_dismiss");
    }
    patchPending({ promptOpen: false });
    setPromptMode(null);
    setPromptNotice("");
    setSavedLine(true);
  }, [patchPending, track]);

  /** Closes the prompt without counting a dismissal (sign-in finished or no longer needed). */
  const hidePrompt = useCallback(() => {
    dismissSentRef.current = true;
    setPromptMode(null);
    setPromptNotice("");
  }, []);

  // ── Restore coordinator and auto-submit ─────────────────────────────────
  // A layout effect, so the restored answers are applied before the first paint
  // (no flash of an empty form).
  useLayoutEffect(() => {
    if (!form || !slug || restoredRef.current) return;
    restoredRef.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get("signin") === "failed") {
      signinFailedRef.current = true;
      params.delete("signin");
      const search = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}`);
    }
    // The Google callback names the attempt it continued, so two same-form tabs
    // never swap answers. Without a (valid) hint the newest record is restored.
    const attemptHint = params.get("attempt");
    if (attemptHint) {
      params.delete("attempt");
      const search = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}`);
    }
    const hinted = attemptHint ? readPending(pendingKey(slug, attemptHint)) : null;
    // An explicit hint that does not resolve fails closed: never fall back to another record.
    const record = attemptHint
      ? hinted && hinted.formId === form.id
        ? hinted
        : null
      : findLatestPending(slug, form.id);
    if (record) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore after the form has loaded
      setPending(record);
      restoreFnRef.current(record, form);
    }
    setRestoreComplete(true);
  }, [form, slug, setPending]);

  useEffect(() => {
    if (!restoreComplete || autoRanRef.current || !form) return;
    const record = pendingRef.current;
    if (!record) return;
    // Wait for /auth/me so the account can be matched to the record.
    if (getToken() && meStatus === "unknown") return;
    autoRanRef.current = true;
    const decision = decideAutoSubmit({
      record,
      hasToken: Boolean(getToken()),
      meUserId: me?.id ?? null,
      schemaVersion: form.schema.version,
    });
    if (decision.action === "submit") {
      patchPending({ autoAttempts: record.autoAttempts + 1 });
      // After this commit's effects, so the submit sees the restored state.
      const timer = window.setTimeout(() => autoSubmitRef.current(), 0);
      return () => window.clearTimeout(timer);
    }
    if (signinFailedRef.current && requiredRef.current) {
      openPrompt("signin", "Google sign-in did not finish. Your answers are saved.");
    } else if (record.promptOpen && !getToken() && requiredRef.current) {
      openPrompt("signin");
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per load, when restore and /auth/me are settled
  }, [restoreComplete, meStatus, me, form]);

  // A page loaded with sign-in required learns about a switch change when the
  // respondent comes back to the tab with the prompt open.
  useEffect(() => {
    if (!promptMode || !slug) return;
    function onVisible() {
      if (document.visibilityState !== "visible" || !slug) return;
      void fetchSigninState(slug).then((fresh) => {
        if (fresh === false) {
          setRequiredOverride(false);
          hidePrompt();
          setPromptNotice("Sign-in is no longer required for this form. Press Submit again.");
        }
      });
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [promptMode, slug, hidePrompt]);

  // ── Submit gate ─────────────────────────────────────────────────────────
  /**
   * Runs on every Submit press (and auto-submit) after validation. Returns
   * "prompted" when the sign-in prompt was opened and the submit must stop.
   */
  const runGate = useCallback(
    async (isEditing: boolean): Promise<"continue" | "prompted"> => {
      if (!slug || !requiredRef.current || isEditing) return "continue";
      if (mePromiseRef.current) await withTimeout(mePromiseRef.current, SIGNIN_STATE_TIMEOUT_MS);
      const mode = decideGate({
        required: requiredRef.current,
        isEditing,
        hasToken: Boolean(getToken()),
        meStatus: meStatusRef.current,
        me: meRef.current,
      });
      if (mode === "none") {
        // Every required submit keeps a record: it carries the submissionKey that
        // makes a retry idempotent. Not a prompt, so nothing is counted.
        ensurePending(false);
        return "continue";
      }
      // The switch may have been turned off since the page loaded.
      const fresh = await fetchSigninState(slug);
      if (fresh === false) {
        setRequiredOverride(false);
        requiredRef.current = false;
        hidePrompt();
        return "continue";
      }
      openPrompt(mode);
      return "prompted";
    },
    [slug, ensurePending, hidePrompt, openPrompt],
  );

  /** The server said sign-in or consent is needed (stale payload, dead token). */
  const promptFromServer = useCallback(
    (mode: PromptMode, message: string) => {
      setRequiredOverride(true);
      requiredRef.current = true;
      if (mode === "signin") {
        clearToken();
        meRef.current = null;
        meStatusRef.current = "unauthenticated";
        setMe(null);
        setMeStatus("unauthenticated");
      }
      serverPromptedRef.current = true;
      patchPending({ state: "awaiting-auth" });
      openPrompt(mode, message);
    },
    [patchPending, openPrompt],
  );

  /** Called by the prompt (or the callback page) once an account is signed in. */
  const onAuthenticated = useCallback(
    (user: SessionUser, persisted: boolean) => {
      meRef.current = user;
      meStatusRef.current = "ok";
      setMe(user);
      setMeStatus("ok");
      setTabOnly(!persisted);
      clearReject();
      patchPending({ state: "authed", userId: user.id, authedAt: Date.now(), promptOpen: false });
    },
    [patchPending],
  );

  const onConsentAccepted = useCallback(() => {
    const current = meRef.current;
    if (current) {
      const next = { ...current, consentVersion: form?.respondentSignin?.consentVersion ?? current.consentVersion ?? null };
      meRef.current = next;
      setMe(next);
    }
    clearReject();
  }, [form]);

  /** "Not you?": logs out and starts a NEW attempt with the current answers. */
  const notYou = useCallback(async () => {
    if (!slug || !form) return;
    const captured = snapshotRef.current;
    try {
      // Best effort: the server session is deleted when this succeeds.
      await publicAuthedPost("/api/auth/logout");
    } catch {
      // Logging out failed (offline, expired). The local identity is cleared anyway.
    } finally {
      clearToken();
      clearIdentityRecords();
      meRef.current = null;
      meStatusRef.current = "unauthenticated";
      setMe(null);
      setMeStatus("unauthenticated");
      setPending(null);
    }
    const record = createPending({
      slug,
      formId: form.id,
      schemaVersion: form.schema.version,
      snapshot: captured,
      promptOpen: true,
      ids: newAttemptIds(),
    });
    // A redirect-safe copy must exist before the prompt can navigate away.
    const durable = persistPendingForNavigation(record);
    if (!durable) writePending(record);
    setRedirectDisabledReason(
      durable ? null : "Google sign-in needs browser storage for this form. Use email sign-in, or allow storage and try again.",
    );
    setPending(record);
    dismissSentRef.current = false;
    setPromptNotice("");
    setSavedLine(false);
    setPromptMode("signin");
    track("signin_prompt");
  }, [slug, form, setPending, track]);

  const reject = useCallback(() => rememberReject(), []);

  return useMemo(
    () => ({
      required,
      me,
      meStatus,
      pending,
      pendingRef,
      restoreComplete,
      promptMode,
      promptNotice,
      promptBusy,
      setPromptBusy,
      redirectDisabledReason,
      savedLine,
      tabOnly,
      refreshMe,
      ensurePending,
      patchPending,
      removePending,
      dropPayment,
      rotateSubmissionKey,
      serverPromptedRef,
      openPrompt,
      closePrompt,
      hidePrompt,
      runGate,
      promptFromServer,
      onAuthenticated,
      onConsentAccepted,
      notYou,
      reject,
      setRedirectDisabledReason,
      setPromptNotice,
    }),
    [
      required,
      me,
      meStatus,
      pending,
      restoreComplete,
      promptMode,
      promptNotice,
      promptBusy,
      redirectDisabledReason,
      savedLine,
      tabOnly,
      refreshMe,
      ensurePending,
      patchPending,
      removePending,
      dropPayment,
      rotateSubmissionKey,
      openPrompt,
      closePrompt,
      hidePrompt,
      runGate,
      promptFromServer,
      onAuthenticated,
      onConsentAccepted,
      notYou,
      reject,
    ],
  );
}
