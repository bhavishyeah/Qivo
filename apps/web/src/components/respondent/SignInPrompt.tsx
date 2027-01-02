import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import Modal from "../Modal";
import TurnstileWidget from "../TurnstileWidget";
import ConsentCard from "./ConsentCard";
import { ApiRequestError, authFormPost, publicAuthedPost, setToken } from "../../lib/api";
import { CONSENT_SENTENCE, CONSENT_VERSION, REJECT_EXPLANATION } from "../../lib/consentCopy";
import { TURNSTILE_SITE_KEY } from "../../lib/turnstile";
import { isInAppWebview, WEBVIEW_GOOGLE_NOTE } from "../../lib/webview";
import { loadGoogleIdentity } from "../../lib/gis";
import type { SessionUser } from "../../types";

export type AuthSuccess = {
  user: SessionUser;
  method: "password" | "google" | "consent";
  /** False when the token could not be written to storage (tab-only sign-in). */
  persisted: boolean;
  newAccount: boolean;
  passwordRemoved: boolean;
};

type AuthResponse = {
  token: string;
  user: SessionUser;
  passwordRemoved?: boolean;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function describeError(err: unknown): string {
  if (!(err instanceof ApiRequestError)) return "Could not reach Qivo. Your answers are saved. Try again.";
  switch (err.code) {
    case "INVALID_CREDENTIALS":
      return "That email and password do not match.";
    case "EMAIL_ALREADY_EXISTS":
      return "You already have a Qivo account. Log in to continue.";
    case "EMAIL_RESERVED":
      return "This email address cannot be used to sign up here.";
    case "AUTH_RATE_LIMITED":
    case "SIGNUP_RATE_LIMITED":
    case "RATE_LIMITED":
      return "Too many attempts. Please wait a few minutes and try again.";
    case "CONSENT_VERSION_UNSUPPORTED":
      return "This page is out of date. Please reload it. Your answers are saved.";
    case "TURNSTILE_FAILED":
      return "We could not verify that you are human. Please try again.";
    case "UNKNOWN":
    case "PARSE_ERROR":
      return "Could not reach Qivo. Your answers are saved. Try again.";
    default:
      return err.message || "Something went wrong. Your answers are saved. Try again.";
  }
}

type Props = {
  mode: "signin" | "consent";
  slug: string;
  attemptId: string;
  /** Accept was already given for this prompt (restored from the open prompt record). */
  initialConsentAccepted?: boolean;
  workspaceName?: string | undefined;
  logoUrl?: string | null | undefined;
  /** Plain message above the methods (e.g. "Google sign-in did not finish..."). */
  notice?: string;
  /** The final submit is in flight after sign-in: the prompt cannot be closed. */
  busy?: boolean;
  busyLabel?: string;
  /** Storage could not hold the pending record: redirect Google is disabled. */
  redirectDisabledReason?: string | null;
  /** Answers are only in memory (storage failed): shown as a one-line note. */
  answersInMemoryOnly?: boolean;
  googleClientId?: string | undefined;
  /** Only Google sign-in is accepted (domain / approved-email forms): no password form. */
  googleOnly?: boolean;
  /** Workspace brand colour for the primary button. */
  accent?: string | null | undefined;
  onAccept: () => void;
  onReject: () => void;
  onClose: () => void;
  onAuthenticated: (result: AuthSuccess) => void;
  /** Starts the Google redirect. Returns false when storage could not hold the record. */
  onStartGoogleRedirect: () => boolean;
};

/**
 * The respondent sign-in prompt: a short, forgiving flow (consent, then Google
 * or email) in a card on desktop and a bottom sheet on phones. Closing it never
 * loses answers: the pending record already exists before it opens.
 */
export default function SignInPrompt(props: Props) {
  const {
    mode,
    slug,
    attemptId,
    notice,
    busy = false,
    busyLabel = "Submitting your response",
    redirectDisabledReason,
    answersInMemoryOnly,
    googleClientId,
    googleOnly = false,
    accent,
  } = props;
  const [consentAccepted, setConsentAccepted] = useState(props.initialConsentAccepted === true);
  const [rejected, setRejected] = useState(false);
  const [tab, setTab] = useState<"create" | "login">("create");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; email?: string; password?: string }>({});
  const [formError, setFormError] = useState("");
  const [working, setWorking] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [gisFailed, setGisFailed] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [consentBusy, setConsentBusy] = useState(false);
  const [redirectBlocked, setRedirectBlocked] = useState(false);
  const headingId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const gisHostRef = useRef<HTMLDivElement>(null);
  const webview = isInAppWebview();
  const fineWide =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: fine) and (min-width: 561px)").matches;
  const googleAvailable = Boolean(googleClientId) && !webview;
  const useGisButton = googleAvailable && fineWide && !gisFailed;

  const { onAuthenticated } = props;
  const finish = useCallback(
    (data: AuthResponse, method: "password" | "google", newAccount: boolean) => {
      const persisted = setToken(data.token);
      setAnnounce("Signed in. Submitting your response.");
      onAuthenticated({
        user: data.user,
        method,
        persisted,
        newAccount,
        passwordRemoved: data.passwordRemoved === true,
      });
    },
    [onAuthenticated],
  );

  const consentBody = { accepted: true as const, version: CONSENT_VERSION };
  const trackingBody = { formSlug: slug, attemptId };

  // Google Identity popup button (fine pointer, wider than 560 px). Falls back to
  // the redirect button when the script fails to load within 4 s.
  useEffect(() => {
    if (!consentAccepted || mode !== "signin" || !useGisButton || !googleClientId) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (!cancelled) setGisFailed(true);
    }, 4000);
    void loadGoogleIdentity()
      .then((google) => {
        if (cancelled || !gisHostRef.current) return;
        window.clearTimeout(timer);
        google.accounts.id.initialize({
          client_id: googleClientId,
          callback: (response: { credential: string }) => {
            setWorking(true);
            setFormError("");
            authFormPost<AuthResponse>("/api/auth/google", {
              idToken: response.credential,
              flow: "popup",
              source: "form",
              consent: consentBody,
              ...trackingBody,
            })
              .then((data) => finish(data, "google", false))
              .catch((err: unknown) => {
                setFormError(describeError(err));
                setWorking(false);
              });
          },
        });
        gisHostRef.current.innerHTML = "";
        google.accounts.id.renderButton(gisHostRef.current, {
          theme: "outline",
          size: "large",
          text: "continue_with",
          width: Math.min(400, Math.max(200, Math.round(gisHostRef.current.getBoundingClientRect().width || 320))),
        });
      })
      .catch(() => {
        if (!cancelled) setGisFailed(true);
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // The callback closes over props that are stable for the life of one prompt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consentAccepted, mode, useGisButton, googleClientId]);

  function resetTurnstile() {
    setTurnstileToken(null);
    setTurnstileReset((n) => n + 1);
  }

  function validate(): boolean {
    const next: typeof errors = {};
    if (tab === "create" && name.trim().length < 2) next.name = "Enter your name (at least 2 characters).";
    if (!EMAIL_PATTERN.test(email.trim())) next.email = "Enter a valid email, like name@example.com.";
    if (password.length < 8) next.password = "Use at least 8 characters.";
    setErrors(next);
    const first = next.name ? nameRef : next.email ? emailRef : next.password ? passwordRef : null;
    first?.current?.focus();
    return Object.keys(next).length === 0;
  }

  async function handleEmailSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working || busy) return;
    setFormError("");
    if (!validate()) return;
    setWorking(true);
    try {
      if (tab === "create") {
        const data = await authFormPost<AuthResponse>("/api/auth/signup", {
          name: name.trim(),
          email: email.trim(),
          password,
          source: "form",
          consent: consentBody,
          ...trackingBody,
          ...(turnstileToken ? { turnstileToken } : {}),
        });
        finish(data, "password", true);
      } else {
        const data = await authFormPost<AuthResponse>("/api/auth/login", {
          email: email.trim(),
          password,
          source: "form",
          consent: consentBody,
          ...trackingBody,
        });
        finish(data, "password", false);
      }
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "EMAIL_ALREADY_EXISTS") {
        // Keep what they typed and move to log in.
        setTab("login");
        setPassword("");
        setFormError(describeError(err));
      } else {
        setFormError(describeError(err));
      }
      if (tab === "create") resetTurnstile();
      setWorking(false);
    }
  }

  async function acceptConsentOnly() {
    setConsentBusy(true);
    setFormError("");
    try {
      await publicAuthedPost("/api/auth/consent", { ...consentBody, ...trackingBody });
      props.onAccept();
    } catch (err) {
      setFormError(describeError(err));
    } finally {
      setConsentBusy(false);
    }
  }

  function handleAccept() {
    if (mode === "consent") {
      void acceptConsentOnly();
      return;
    }
    setRejected(false);
    setConsentAccepted(true);
    props.onAccept();
  }

  function handleReject() {
    setRejected(true);
    props.onReject();
  }

  function handleRedirect() {
    const ok = props.onStartGoogleRedirect();
    if (!ok) setRedirectBlocked(true);
  }

  // Accept removes the focused consent button. Move focus to the dialog heading,
  // which is stable: the sign-in controls below it can swap (Google button
  // branch) after this runs, and a focused node that is replaced drops focus to
  // <body>. Screen readers announce the heading; the next Tab reaches the first
  // sign-in control.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!consentAccepted || mode !== "signin") return;
    headingRef.current?.focus();
  }, [consentAccepted, mode]);

  const locked = busy;
  const redirectReason =
    redirectDisabledReason ??
    (redirectBlocked
      ? "Google sign-in needs browser storage for this form. Use email sign-in, or allow storage and try again."
      : null);

  return (
    <Modal
      title="Sign in to submit"
      onClose={props.onClose}
      className="rsp"
      hideHeader
      sheet
      dismissible={!locked}
    >
      <div className="rsp-body" aria-busy={locked || undefined} style={accent ? ({ "--rsp-accent": accent } as CSSProperties) : undefined}>
        <header className="rsp-header">
          <div className="rsp-top">
            <span className="rsp-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                <circle cx="11" cy="11" r="7.5" />
                <path d="M14.5 14.5 20 20" />
              </svg>
            </span>
            <span className="rsp-accent-label" aria-hidden="true">
              Almost there
            </span>
            {!locked ? (
              <button type="button" className="rsp-close" aria-label="Close and keep my answers" onClick={props.onClose}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            ) : null}
          </div>
          <div className="rsp-heading">
            <h3 ref={headingRef} id={headingId} tabIndex={-1} data-autofocus className="rsp-title">
              {mode === "consent" ? "One more step" : "Almost done"}
            </h3>
            <p className="rsp-subtitle">
              {mode === "consent"
                ? "Confirm below to submit your response."
                : googleOnly
                  ? "This form needs a Google account. Your answers are saved."
                  : "Sign in once to submit. Your answers are saved."}
            </p>
          </div>
        </header>

        <ol className="rsp-steps" aria-label="Step 2 of 3: Sign in">
          <li className="is-done">Answers saved</li>
          <li className="is-current" aria-current="step">
            {mode === "consent" ? "Confirm" : "Sign in"}
          </li>
          <li>Submitted</li>
        </ol>

        {notice ? (
          <p className="rsp-note" role="status">
            {notice}
          </p>
        ) : null}
        {answersInMemoryOnly ? (
          <p className="rsp-note" role="status">
            Your answers are kept while this page stays open.
          </p>
        ) : null}

        {locked ? (
          <p className="rsp-busy" role="status">
            <span className="rsp-spinner" aria-hidden="true" /> {busyLabel}
          </p>
        ) : mode === "consent" || !consentAccepted ? (
          <ConsentCard
            onAccept={handleAccept}
            onReject={handleReject}
            busy={consentBusy}
            rejected={rejected}
            rejectMessage={REJECT_EXPLANATION}
          />
        ) : (
          <div className="rsp-methods">
            {webview ? (
              <p className="rsp-note" role="status">
                {WEBVIEW_GOOGLE_NOTE}
              </p>
            ) : null}
            {googleAvailable ? (
              <div className="rsp-google">
                {useGisButton ? (
                  <>
                    <div ref={gisHostRef} className="rsp-gis" data-testid="gis-button" />
                    <p className="rsp-trouble">
                      Trouble signing in?{" "}
                      <button
                        type="button"
                        className="rsp-link"
                        onClick={handleRedirect}
                        disabled={Boolean(redirectReason) || working}
                      >
                        Continue in this tab
                      </button>
                    </p>
                  </>
                ) : (
                  <button
                    type="button"
                    className="rsp-google-btn"
                    onClick={handleRedirect}
                    disabled={Boolean(redirectReason) || working}
                  >
                    <GoogleMark />
                    Continue with Google
                  </button>
                )}
                {redirectReason ? (
                  <p className="rsp-note" role="status">
                    {redirectReason}
                  </p>
                ) : null}
              </div>
            ) : null}
            {googleOnly && !googleAvailable ? (
              <p className="rsp-note" role="alert" data-testid="google-unavailable">
                This form needs Google sign-in, which is not available in this browser. Open this page in Chrome or
                Safari to continue.
              </p>
            ) : null}
            {!googleOnly && googleAvailable ? <div className="rsp-divider">or use email</div> : null}
            {!googleOnly ? (
            <>
            <div className="rsp-tabs" role="tablist" aria-label="Sign in method">
              <button
                type="button"
                role="tab"
                id="rsp-tab-create"
                aria-selected={tab === "create"}
                aria-controls="rsp-panel"
                className={tab === "create" ? "is-active" : ""}
                onClick={() => {
                  setTab("create");
                  setFormError("");
                  setErrors({});
                }}
              >
                Create account
              </button>
              <button
                type="button"
                role="tab"
                id="rsp-tab-login"
                aria-selected={tab === "login"}
                aria-controls="rsp-panel"
                className={tab === "login" ? "is-active" : ""}
                onClick={() => {
                  setTab("login");
                  setFormError("");
                  setErrors({});
                }}
              >
                Log in
              </button>
            </div>

            <form
              id="rsp-panel"
              role="tabpanel"
              aria-labelledby={tab === "create" ? "rsp-tab-create" : "rsp-tab-login"}
              className="rsp-form"
              onFocusCapture={(e) => {
                const target = e.target as HTMLElement;
                if (target.tagName === "INPUT") target.scrollIntoView?.({ block: "center", behavior: "smooth" });
              }}
              onSubmit={(e) => void handleEmailSubmit(e)}
              noValidate
            >
              {tab === "create" ? (
                <div className="rsp-field">
                  <label htmlFor="rsp-name">Full name</label>
                  <input
                    id="rsp-name"
                    ref={nameRef}
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-invalid={errors.name ? true : undefined}
                    aria-describedby={errors.name ? "rsp-name-err" : undefined}
                  />
                  {errors.name ? (
                    <p id="rsp-name-err" className="rsp-error">
                      {errors.name}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <div className="rsp-field">
                <label htmlFor="rsp-email">Email</label>
                <input
                  id="rsp-email"
                  ref={emailRef}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={errors.email ? true : undefined}
                  aria-describedby={errors.email ? "rsp-email-err" : undefined}
                />
                {errors.email ? (
                  <p id="rsp-email-err" className="rsp-error">
                    {errors.email}
                  </p>
                ) : null}
              </div>
              <div className="rsp-field">
                <label htmlFor="rsp-password">Password</label>
                <div className="rsp-password">
                  <input
                    id="rsp-password"
                    ref={passwordRef}
                    type={showPassword ? "text" : "password"}
                    autoComplete={tab === "create" ? "new-password" : "current-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={errors.password ? true : undefined}
                    aria-describedby={errors.password ? "rsp-password-err" : "rsp-password-hint"}
                  />
                  <button
                    type="button"
                    className="rsp-toggle"
                    aria-pressed={showPassword}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                      <circle cx="12" cy="12" r="3" />
                      {showPassword ? <path d="M3 3l18 18" /> : null}
                    </svg>
                  </button>
                </div>
                {errors.password ? (
                  <p id="rsp-password-err" className="rsp-error">
                    {errors.password}
                  </p>
                ) : tab === "create" ? (
                  <p id="rsp-password-hint" className="rsp-hint">
                    8 or more characters.
                  </p>
                ) : null}
              </div>
              {tab === "create" && TURNSTILE_SITE_KEY ? (
                <TurnstileWidget onToken={setTurnstileToken} resetKey={turnstileReset} />
              ) : null}
              {formError ? (
                <p className="rsp-error rsp-form-error" role="alert">
                  {formError}
                  {formError.startsWith("That email and password") ? (
                    <>
                      {" "}
                      <a href="/forgot-password" target="_blank" rel="noopener noreferrer">
                        Forgot password?
                      </a>
                    </>
                  ) : null}
                </p>
              ) : null}
              <button type="submit" className="rsp-primary" disabled={working}>
                {working
                  ? "Please wait"
                  : tab === "create"
                    ? "Create account and submit"
                    : "Log in and submit"}
              </button>
              {tab === "login" ? (
                <a className="rsp-link" href="/forgot-password" target="_blank" rel="noopener noreferrer">
                  Forgot password?
                </a>
              ) : null}
            </form>
            </>
            ) : null}
          </div>
        )}

        {formError && (mode === "consent" || !consentAccepted) ? (
          <p className="rsp-error rsp-form-error" role="alert">
            {formError}
          </p>
        ) : null}

        {mode === "signin" && consentAccepted ? (
          <footer className="rsp-footer">
            <p>
              {CONSENT_SENTENCE}. <a href="/terms" target="_blank" rel="noopener noreferrer">Terms</a>
              {" · "}
              <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</a>
            </p>
          </footer>
        ) : null}
        <p className="rsp-sr" aria-live="polite">
          {announce}
        </p>
      </div>
    </Modal>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
