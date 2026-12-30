import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { authFormPost, setToken } from "../lib/api";
import { consumeOauthRecord, parseCallbackFragment } from "../lib/googleRedirect";
import { readPending, writePending } from "../lib/pendingSubmit";
import type { SessionUser } from "../types";

/**
 * Return leg of the Google redirect. This route is form-only: it continues the
 * ONE pending record named by the single-use oauth record, and aborts without
 * calling the auth API when the oauth record or the pending record is missing,
 * expired or does not match. The slug is never read from the URL.
 */
export default function GoogleCallbackPage() {
  const navigate = useNavigate();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const fragment = parseCallbackFragment(window.location.hash);
    // The token must not stay in the URL or the history.
    window.history.replaceState(null, "", window.location.pathname);

    const oauth = consumeOauthRecord(fragment.state);
    if (!oauth) {
      navigate("/", { replace: true });
      return;
    }
    const backToForm = (failed: boolean) =>
      navigate(
        `/f/${oauth.slug}?attempt=${encodeURIComponent(oauth.attemptId)}${failed ? "&signin=failed" : ""}`,
        { replace: true },
      );

    const pending = readPending(oauth.pendingKey);
    if (
      !pending ||
      pending.attemptId !== oauth.attemptId ||
      pending.slug !== oauth.slug ||
      pending.formId !== oauth.formId ||
      pending.submissionKey !== oauth.submissionKey
    ) {
      backToForm(true);
      return;
    }
    if (fragment.error || !fragment.idToken) {
      backToForm(true);
      return;
    }

    void authFormPost<{ token: string; user: SessionUser }>("/api/auth/google", {
      idToken: fragment.idToken,
      nonce: oauth.nonce,
      flow: "redirect",
      source: "form",
      consent: { accepted: true, version: oauth.consent.version },
      formSlug: oauth.slug,
      attemptId: oauth.attemptId,
    })
      .then((data) => {
        setToken(data.token);
        const now = Date.now();
        writePending({
          ...pending,
          state: "authed",
          userId: data.user.id,
          authedAt: now,
          promptOpen: false,
        });
        backToForm(false);
      })
      .catch(() => backToForm(true));
  }, [navigate]);

  return (
    <main className="public-form-shell">
      <div className="public-form-loading" role="status" aria-live="polite">
        <p>Finishing sign-in...</p>
      </div>
    </main>
  );
}
