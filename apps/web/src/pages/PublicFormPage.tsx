import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
} from "react";
import { useParams } from "react-router-dom";
import {
  publicGet,
  publicPost,
  publicAuthedGet,
  publicAuthedPost,
  getToken,
  createPaymentOrder,
  checkResponseExists,
  saveDraft,
  loadDraft,
  deleteDraft,
  emailResumeLink,
  ApiRequestError,
} from "../lib/api";
import { isQuestionVisible } from "../lib/conditions";
import ChoiceOther from "../components/ChoiceOther";
import {
  isOtherAnswer,
  makeOtherAnswer,
  normalizeOtherAnswers,
  OTHER_PREFIX,
  questionAllowsOther,
} from "../lib/otherOption";
import { displayOptions, getShuffleSeed, shuffleWithinSections } from "../lib/shuffle";
import {
  isValidEmail,
  validateQuestionFormat,
  validatePaymentAmountRupees,
} from "../lib/validation";
import { computeReachedSections, nextSectionAfter } from "../lib/sectionJumps";
import {
  isScheduleClosed,
  isFullyBooked,
  shouldShowSeatsCounter,
  seatsLeftLabel,
} from "../lib/capacity";
import { formatCloseLabel } from "../lib/closeTime";
import ReviewBanner from "../components/ReviewBanner";
import { clampResumeSection } from "../lib/resumeSection";
import { plainPipedLabel, resolvePipedLabel } from "../lib/piping";
import { stripRichText } from "../lib/richText";
import RichText from "../components/RichText";
import { isImageUrl, uploadToCloudinary } from "../lib/upload";
import { allowedGroupLabels, buildAccept, validateUploadFile } from "../lib/fileUpload";
import SignaturePad, { type SignaturePadHandle } from "../components/SignaturePad";
import { useForceLightScheme } from "../lib/useForceLightScheme";
import ManualUpiPayment from "../components/ManualUpiPayment";
import ReportFormLink from "../components/ReportFormLink";
import TurnstileWidget from "../components/TurnstileWidget";
import {
  TURNSTILE_LOADING_MESSAGE,
  TURNSTILE_SITE_KEY,
  registerTurnstileReset,
  sendWithTurnstileRetry,
  setTurnstileToken,
  takeTurnstileToken,
} from "../lib/turnstile";
import { formatInr, normalizeUtr, validateManualPayment } from "../lib/manualUpi";
import { ensureFontLoaded, resolveTheme } from "../lib/theme";
import { publicFormVars } from "../lib/publicFormTheme";
import PublicDropdown from "../components/PublicDropdown";
import type { AnswerValue, PublicForm, Question, Section } from "../types";
import { QuestionImage } from "../components/QuestionImage";
import { ImageGallery } from "../components/ImageGallery";
import { getBlockImages } from "../lib/blockImages";
import { GridQuestion } from "../components/GridQuestion";
import { StarRating } from "../components/StarRating";
import TimePicker from "../components/TimePicker";
import FormHeaderCard from "../components/FormHeaderCard";
import StatusScreen from "../components/StatusScreen";
import ConfirmationMessage from "../components/ConfirmationMessage";
import { scrollToSectionTop } from "../lib/sectionScroll";
import { isAnswerMissing } from "../lib/questionTypes";
import { answerableQuestions } from "../lib/questionKinds";
import SignInPrompt, { type AuthSuccess } from "../components/respondent/SignInPrompt";
import AccessGate from "../components/respondent/AccessGate";
import { isIdentityMode, type AccessSupplied } from "../lib/formAccess";
import StorageNotice from "../components/respondent/StorageNotice";
import AlreadyRespondedCard from "../components/respondent/AlreadyRespondedCard";
import { useRespondentFlow } from "../lib/useRespondentFlow";
import { withSnapshot, type PendingRecord, type PendingSnapshot } from "../lib/pendingSubmit";
import { startGoogleRedirect } from "../lib/googleRedirect";
import { actionForSubmitError, rotatesSubmissionKeyOn } from "../lib/respondentSignin";
import { analyticsAllowed, getConsentChoice, reloadIfBundleOutdated } from "../lib/consent";
import { CONSENT_SENTENCE, STORAGE_FALLBACK_NOTE } from "../lib/consentCopy";

// ─── Razorpay Checkout (lazy-loaded) ───────────────────────────────────────

import { loadRazorpayCheckout } from "../lib/razorpay";

// ─── File type helpers ────────────────────────────────────────────────────────

/** Theme variables + font for a form's own page background, accent and font (end screens). */
function themedShell(form: PublicForm): CSSProperties & Record<string, string> {
  const resolved = resolveTheme(form.schema.settings.theme, form.branding?.primaryColor);
  ensureFontLoaded(form.schema.settings.theme?.fontFamily);
  return {
    ...publicFormVars(resolved),
    ...(resolved.fontFamily ? { fontFamily: resolved.fontFamily } : {}),
  } as CSSProperties & Record<string, string>;
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function PublicFormPage() {
  useForceLightScheme();
  const { slug } = useParams<{ slug: string }>();

  const [form, setForm] = useState<PublicForm | null>(null);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [submitError, setSubmitError] = useState("");
  // Inline per-field format errors, keyed by field id ("respondent-email" or a
  // question id). A field appears here only once it has been touched (blur) or a
  // submit/Next attempt surfaced it; clearing to "" removes the message.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Respondent-entered payment amount (rupees, as typed). Only used when the
  // form's payment mode is "respondent"; validated inline before Checkout.
  const [respondentAmount, setRespondentAmount] = useState("");
  // Manual UPI payment details. Deliberately NOT part of `answers` and never
  // saved to drafts (v1).
  const [manualPay, setManualPay] = useState({ utr: "", proofUrl: "" });
  const [manualUploading, setManualUploading] = useState(false);
  // True once the post-payment save failed, so the error banner can explain the
  // payment was received (distinct styling + copy).
  const [paymentSaveFailed, setPaymentSaveFailed] = useState(false);
  // Flipped true when a submit is rejected with FORM_FULL (the form filled
  // between load and submit), so the page re-renders the fully-booked card
  // instead of a generic submit error.
  const [fullyBooked, setFullyBooked] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [quizScore, setQuizScore] = useState<{ earned: number; total: number; percentage: number } | null>(null);
  // Stack of section INDICES the respondent has actually visited, in order.
  // The last element is the current section. Starts at [0]. Jump logic pushes
  // forward targets; Back pops, so skipped sections are never re-shown.
  const [history, setHistory] = useState<number[]>([0]);
  const currentSectionIndex = history[history.length - 1] ?? 0;

  // Moving between sections: the header card top goes to the top of the viewport and the section
  // heading takes focus (no scroll to the page top, so the title block is not scrolled past again).
  const headerCardRef = useRef<HTMLElement | null>(null);
  const sectionHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const shownSectionRef = useRef(currentSectionIndex);
  useEffect(() => {
    if (shownSectionRef.current === currentSectionIndex) return;
    shownSectionRef.current = currentSectionIndex;
    scrollToSectionTop(headerCardRef.current, sectionHeadingRef.current);
  }, [currentSectionIndex]);

  // Fire the 'start' analytics event once per load on first interaction, and
  // stamp the client-measured elapsed time into the submit metadata. Refs so
  // neither re-renders nor re-fires on every keystroke.
  const startFiredRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);

  // Same-session response editing (never persisted — lost on reload by design).
  const [responseId, setResponseId] = useState<string | null>(null);
  const [editToken, setEditToken] = useState<string | null>(null);
  const [editWindowExpiresAt, setEditWindowExpiresAt] = useState<number | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  // A ticking "now" so the confirmation screen hides the edit button client-side
  // once the window passes. UX only — the server re-check is the real guard.
  const [now, setNow] = useState(() => Date.now());

  // ── Partial save / resume later ──
  // The active draft token (from a save response OR the ?resume= param). Held in
  // a ref too so the submit path can read the latest token without re-rendering.
  const [resumeToken, setResumeToken] = useState<string | null>(null);
  const resumeTokenRef = useRef<string | null>(null);
  const [resumeLink, setResumeLink] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [resumeNotice, setResumeNotice] = useState("");
  const [copiedResumeLink, setCopiedResumeLink] = useState(false);
  const [emailedResumeLink, setEmailedResumeLink] = useState(false);
  // Guards the resume-on-load effect so it runs at most once per form load.
  const resumeAttemptedRef = useRef(false);

  useEffect(() => {
    resumeTokenRef.current = resumeToken;
  }, [resumeToken]);

  useEffect(() => {
    if (!editToken || editWindowExpiresAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [editToken, editWindowExpiresAt]);

  useEffect(() => {
    async function loadForm() {
      if (!slug) {
        setError("A form slug is missing.");
        setLoading(false);
        return;
      }
      try {
        const analyticsQuery = getConsentChoice() === "rejected" ? "?analytics=off" : "";
        const data = await publicGet<{ form: PublicForm }>(`/api/forms/public/${slug}${analyticsQuery}`);
        setForm(data.form);
        reloadIfBundleOutdated(data.form.respondentSignin?.consentVersion);
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setError(err.message);
          setErrorCode(err.code);
        } else {
          setError("Unable to load this form.");
        }
      } finally {
        setLoading(false);
      }
    }
    void loadForm();
  }, [slug]);

  // Sections with email as section 0 if needed
  // Per-respondent seed for the shuffle options. Stored per form, so the order
  // is the same on re-render, validation errors and when a draft is resumed.
  // A resumed draft carries its own seed, so the order matches across devices.
  const [draftSeed, setDraftSeed] = useState<string | null>(null);
  const localSeed = useMemo(() => (form ? getShuffleSeed(form.id) : ""), [form]);
  const shuffleSeed = draftSeed ?? localSeed;

  // ── Respondent sign-in at submit ──
  // The identity flow (account, pending record, prompt, restore, auto-submit)
  // lives in useRespondentFlow; the page keeps owning the form state.
  // "Who can respond": the access code / roll number the server accepted at the
  // gate. It is sent again with the submit, order and draft calls (the server
  // re-checks it every time) and kept in the pending record across the Google redirect.
  const [accessChecked, setAccessChecked] = useState<AccessSupplied | null>(null);
  const [gateError, setGateError] = useState("");
  const [accessDenied, setAccessDenied] = useState<{ message: string; canSwitch: boolean } | null>(null);
  const pendingSnapshot = useMemo<PendingSnapshot>(
    () => ({
      answers,
      email,
      history,
      shuffleSeed: shuffleSeed || null,
      respondentAmount,
      manualPay,
      resumeToken,
      access: accessChecked,
    }),
    [answers, email, history, shuffleSeed, respondentAmount, manualPay, resumeToken, accessChecked],
  );
  const restoredFromPendingRef = useRef(false);
  const doSubmitRef = useRef<() => Promise<void>>(async () => {});
  const [alreadyInfo, setAlreadyInfo] = useState<{
    responseId: string | null;
    submittedAt: string | null;
    editToken: string | null;
    editWindowEndsAt: string | null;
    answers: Record<string, unknown> | null;
  } | null>(null);
  const [needsVerify, setNeedsVerify] = useState(false);
  const [verifySent, setVerifySent] = useState(false);

  const flow = useRespondentFlow({
    slug,
    form,
    snapshot: pendingSnapshot,
    restore: (record: PendingRecord, loadedForm: PublicForm) => {
      restoredFromPendingRef.current = true;
      // Restore directly (NOT via updateAnswer) so no 'start' event fires. Answers
      // to questions that no longer exist are dropped, and the section history is
      // clamped to reachable sections.
      const known = new Set(
        loadedForm.schema.sections.flatMap((s) => s.questions.map((q) => q.id)),
      );
      const sameSchema = record.schemaVersion === loadedForm.schema.version;
      const restoredAnswers = Object.fromEntries(
        Object.entries(record.answers).filter(([id]) => sameSchema || known.has(id)),
      ) as Record<string, AnswerValue>;
      setAnswers(restoredAnswers);
      setEmail(record.email);
      if (record.shuffleSeed) setDraftSeed(record.shuffleSeed);
      setRespondentAmount(record.respondentAmount);
      setManualPay(record.manualPay);
      if (record.resumeToken) setResumeToken(record.resumeToken);
      if (record.access) setAccessChecked(record.access);
      const { history: restoredHistory } = clampResumeSection(
        loadedForm.schema.sections,
        restoredAnswers,
        record.history[record.history.length - 1] ?? 0,
      );
      setHistory(restoredHistory.length > 0 ? restoredHistory : [0]);
    },
    autoSubmit: () => void doSubmitRef.current(),
  });
  // Code and roll number forms show the gate instead of the questions until the
  // server has accepted the value.
  const showAccessGate =
    !isEditing && (form?.access?.mode === "code" || form?.access?.mode === "roll_list") && accessChecked === null;
  // With "Shuffle question order" on, questions are reordered inside each
  // section only. Section order and jump rules are untouched.
  const sections = useMemo((): Section[] => {
    if (!form) return [];
    return form.schema.settings.shuffleQuestions === true
      ? shuffleWithinSections(form.schema.sections, shuffleSeed)
      : form.schema.sections;
  }, [form, shuffleSeed]);

  const totalSections = sections.length;
  const isMultiSection = totalSections > 1;
  const currentSection = sections[currentSectionIndex];

  // All questions flattened (for validation)
  const allQuestions = useMemo(
    () => sections.flatMap((s) => s.questions),
    [sections],
  );

  // Questions in current section
  const currentQuestions = currentSection?.questions ?? [];

  const allowPartialSave = form?.schema.settings.allowPartialSave === true;

  // ── Resume-on-load ──
  // Once the form (and its sections) are available, if the URL carries a
  // ?resume=<token> and partial save is on, fetch the draft and pre-fill the
  // form: answers, email, and the saved section (clamped to a reachable one).
  // Runs at most once per load. An unknown/expired token shows a friendly notice
  // and starts fresh, never crashing.
  useEffect(() => {
    if (!form || !slug) return;
    if (resumeAttemptedRef.current) return;
    if (!flow.restoreComplete) return;
    // A stored pending record wins for every submission field.
    if (restoredFromPendingRef.current) return;
    if (!allowPartialSave) return;

    const params = new URLSearchParams(window.location.search);
    const token = params.get("resume");
    if (!token) return;

    resumeAttemptedRef.current = true;

    void (async () => {
      try {
        const draft = await loadDraft(slug, token);
        // Restore directly (NOT via updateAnswer) so the 'start' analytics event
        // doesn't fire from a programmatic restore.
        setAnswers(
          (draft.answers ?? {}) as Record<string, AnswerValue>,
        );
        setEmail(draft.email ?? "");
        // Old drafts have no seed: keep the local one (it is saved next time).
        if (draft.shuffleSeed) setDraftSeed(draft.shuffleSeed);
        setResumeToken(token);
        const { history: restoredHistory } = clampResumeSection(
          form.schema.sections,
          (draft.answers ?? {}) as Record<string, AnswerValue>,
          draft.currentSection,
        );
        setHistory(restoredHistory);
        setResumeNotice("We restored your progress.");
      } catch {
        // Unknown / expired / wrong-form token: clear the param so a reload is
        // clean, tell the respondent, and render an empty form.
        params.delete("resume");
        const cleanSearch = params.toString();
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}`,
        );
        setResumeNotice(
          "That resume link is no longer valid — starting fresh.",
        );
      }
    })();
  }, [form, slug, allowPartialSave, flow.restoreComplete]);

  // A signed-in account that already responded to a one-response form sees the
  // already-responded screen instead of the form.
  useEffect(() => {
    if (!form || !slug) return;
    if (flow.meStatus !== "ok") return;
    if (!flow.required || form.schema.settings.allowMultipleResponses !== false) return;
    let cancelled = false;
    void loadMyResponse(null)
      .then((info) => {
        if (cancelled || !info) return;
        setAlreadyInfo({
          responseId: info.responseId,
          submittedAt: info.submittedAt,
          editToken: info.editToken,
          editWindowEndsAt: info.editWindowEndsAt,
          answers: info.answers,
        });
        flow.removePending();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-check only when the account or form changes
  }, [form, slug, flow.meStatus, flow.required]);

  // /f/<slug>?edit=<responseId> (from My registrations): load the response and
  // enter the existing edit state.
  useEffect(() => {
    if (!form || !slug || !getToken()) return;
    const params = new URLSearchParams(window.location.search);
    const editId = params.get("edit");
    if (!editId) return;
    params.delete("edit");
    const search = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${search ? `?${search}` : ""}`);
    void loadMyResponse(editId)
      .then((info) => {
        if (!info || !info.editToken) {
          setResumeNotice("Editing is not available for this response any more.");
          return;
        }
        setAnswers(info.answers as Record<string, AnswerValue>);
        setResponseId(info.responseId);
        setEditToken(info.editToken);
        setEditWindowExpiresAt(info.editWindowEndsAt ? new Date(info.editWindowEndsAt).getTime() : null);
        setIsEditing(true);
      })
      .catch(() => setResumeNotice("Editing is not available for this response any more."));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per load
  }, [form, slug]);

  // Progress: base the numerator on how many sections have actually been
  // visited (stack depth) so it advances monotonically and never divides by a
  // skipped count. Clamped to [0, 100].
  const progressPercent = totalSections > 0
    ? Math.min(100, Math.max(0, Math.round(((history.length - 1) / totalSections) * 100)))
    : 0;

  function updateAnswer(questionId: string, value: AnswerValue) {
    // First real interaction: start the clock and fire 'start' once, never
    // blocking typing or surfacing an error.
    if (!startFiredRef.current && slug) {
      startFiredRef.current = true;
      startedAtRef.current = Date.now();
      if (analyticsAllowed()) {
        void publicPost(`/api/forms/public/${slug}/track`, { event: "start" }).catch(
          () => {},
        );
      }
    }
    setAnswers((current) => {
      const next = { ...current, [questionId]: value };
      // If this field already shows an error, clear it as soon as the new value
      // is valid (live feedback once touched). Uses the merged `next` value.
      setFieldErrors((errs) => {
        if (!errs[questionId]) return errs;
        const question = allQuestions.find((q) => q.id === questionId);
        if (!question) return errs;
        if (validateQuestionFormat(question, value) === null) {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { [questionId]: _removed, ...rest } = errs;
          return rest;
        }
        return errs;
      });
      return next;
    });
  }

  // Validate one question's format on blur (after it has been touched). Empty
  // values never show a format error here — required-ness is handled on submit.
  function handleFieldBlur(question: Question) {
    const message = validateQuestionFormat(question, answers[question.id]);
    setFieldErrors((errs) => {
      if (message) return { ...errs, [question.id]: message };
      if (!errs[question.id]) return errs;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { [question.id]: _removed, ...rest } = errs;
      return rest;
    });
  }

  function handleEmailBlur() {
    if (!form?.schema.settings.collectEmail) return;
    const value = email.trim();
    let message = "";
    if (value && !isValidEmail(value)) {
      message = "Please enter a valid email address, like name@example.com.";
    }
    setFieldErrors((errs) => {
      if (message) return { ...errs, "respondent-email": message };
      if (!errs["respondent-email"]) return errs;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { "respondent-email": _removed, ...rest } = errs;
      return rest;
    });
  }

  // Scroll to and focus the first element whose id is in `ids`, in DOM order.
  function focusFirstInvalid(ids: string[]) {
    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        (el as HTMLElement).focus({ preventScroll: true });
        return;
      }
    }
  }

  // Collect format errors for every VISIBLE question in the given sections
  // (respecting conditional visibility). Returns the map plus ordered ids so the
  // caller can focus the first offender. Does not include required-ness.
  function collectFormatErrors(sectionsToCheck: Section[]): {
    errors: Record<string, string>;
    orderedIds: string[];
  } {
    const errors: Record<string, string> = {};
    const orderedIds: string[] = [];
    for (const section of sectionsToCheck) {
      for (const q of answerableQuestions(section.questions)) {
        if (!isQuestionVisible(q, answers)) continue;
        const message = validateQuestionFormat(q, answers[q.id]);
        if (message) {
          errors[q.id] = message;
          orderedIds.push(`question-${q.id}`);
        }
      }
    }
    return { errors, orderedIds };
  }

  function handleInputChange(
    questionId: string,
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) {
    const rawValue = event.target.value;
    if (event.target.type === "number") {
      // An empty number input must stay "unanswered" (empty string), not become
      // 0 — otherwise a cleared required field silently passes validation and
      // submits 0. Non-numeric intermediate input is also kept as-is rather than
      // coerced to NaN.
      if (rawValue === "") {
        updateAnswer(questionId, "");
      } else {
        const parsed = Number(rawValue);
        updateAnswer(questionId, Number.isNaN(parsed) ? "" : parsed);
      }
      return;
    }
    updateAnswer(questionId, rawValue);
  }

  function validateSection(questions: Question[]): string {
    const missing = answerableQuestions(questions).find((q) => {
      if (!q.required) return false;
      // Skip questions hidden by conditional logic
      if (!isQuestionVisible(q, answers)) return false;
      return isAnswerMissing(q, answers[q.id]);
    });
    if (missing) return `Please answer: ${stripRichText(missing.label)}`;
    return "";
  }

  function validateAll(): string {
    // Check email
    if (form?.schema.settings.collectEmail) {
      if (!email.trim()) return "Please enter your email address.";
      // The form is noValidate, so check the format ourselves — the server
      // rejects malformed addresses with a generic 400 otherwise.
      if (!isValidEmail(email)) {
        return "Please enter a valid email address, like name@example.com.";
      }
    }
    // Reach-aware: a required question in a section skipped by jump logic must
    // not block submission. The server recomputes this regardless; this only
    // prevents a spurious client-side block.
    const reached = computeReachedSections(sections, answers);
    for (const section of sections) {
      if (!reached.has(section.id)) continue;
      for (const q of answerableQuestions(section.questions)) {
        if (!q.required) continue;
        // Skip questions hidden by conditional logic
        if (!isQuestionVisible(q, answers)) continue;
        if (isAnswerMissing(q, answers[q.id])) return `Please answer: ${stripRichText(q.label)}`;
      }
    }
    return "";
  }

  async function handleNext() {
    setSubmitError("");
    // Format errors for the current section's visible questions.
    const { errors, orderedIds } = currentSection
      ? collectFormatErrors([currentSection])
      : { errors: {}, orderedIds: [] };
    if (orderedIds.length > 0) {
      setFieldErrors((errs) => ({ ...errs, ...errors }));
      setSubmitError("Please fix the highlighted fields before continuing.");
      focusFirstInvalid(orderedIds);
      return;
    }
    const validationError = validateSection(currentQuestions);
    if (validationError) {
      setSubmitError(validationError);
      return;
    }
    const step = nextSectionAfter(sections, currentSectionIndex, answers);
    if (step.kind === "submit") {
      await doSubmit();
      return;
    }
    setHistory((h) => [...h, step.index]);
  }

  function handleBack() {
    setSubmitError("");
    setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h));
  }

  // ── Save & resume later ──
  // Snapshots the current answers (+ email + section) as a draft and shows a
  // resume link. Deliberately does NOT run validateAll/collectFormatErrors — a
  // draft is intentionally incomplete.
  async function handleSaveDraft() {
    if (!slug) return;
    setDraftError("");
    setSavingDraft(true);
    const collectEmail = Boolean(form?.schema.settings.collectEmail);
    const trimmedEmail = email.trim().toLowerCase();
    try {
      const result = await saveDraft(slug, {
        answers,
        ...(collectEmail && trimmedEmail ? { email: trimmedEmail } : {}),
        currentSection: currentSectionIndex,
        ...(shuffleSeed ? { shuffleSeed } : {}),
        ...(resumeToken ? { token: resumeToken } : {}),
        ...(accessChecked ? { access: accessChecked } : {}),
      });
      setResumeToken(result.token);
      setResumeLink(
        `${window.location.origin}/f/${slug}?resume=${result.token}`,
      );
      setCopiedResumeLink(false);
      setEmailedResumeLink(false);
    } catch {
      setDraftError(
        "We couldn't save your progress just now. Please try again.",
      );
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleCopyResumeLink() {
    if (!resumeLink) return;
    try {
      await navigator.clipboard.writeText(resumeLink);
      setCopiedResumeLink(true);
      window.setTimeout(() => setCopiedResumeLink(false), 2500);
    } catch {
      // Clipboard denied (e.g. insecure context): the link is still on-screen
      // for the respondent to copy manually.
      setCopiedResumeLink(false);
    }
  }

  async function handleEmailResumeLink() {
    if (!slug || !resumeToken) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return;
    // Best-effort: the link is always on-screen regardless of delivery outcome.
    await emailResumeLink(slug, resumeToken, trimmedEmail);
    setEmailedResumeLink(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await doSubmit();
  }

  // The payment succeeded but saving the response failed. The saved payment is
  // kept for every error that can be retried, so pressing Submit again never
  // charges twice; the gate errors reopen the prompt instead of the warning.
  function handlePaidSaveError(err: unknown, paymentId: string) {
    const code = err instanceof ApiRequestError ? err.code : null;
    const action = actionForSubmitError(code);
    if (action.kind === "prompt") {
      flow.promptFromServer(action.mode, action.message);
      return;
    }
    if (code === "ALREADY_RESPONDED" || code === "PAYMENT_ORDER_MISMATCH") {
      flow.dropPayment();
      flow.hidePrompt();
      setPaymentSaveFailed(true);
      setSubmitError(
        `Your payment was received (payment id ${paymentId}), and a response from your account already exists. ` +
          "You can see it in My registrations. If something looks wrong, contact the form owner and quote that payment id.",
      );
      return;
    }
    const reason =
      err instanceof ApiRequestError ? mapEditErrorMessage(err) : "an unexpected error occurred.";
    setPaymentSaveFailed(true);
    setSubmitError(
      `Your payment was received but we could not save your response: ${reason} ` +
        "Press Submit to try saving again. You will not be charged twice. " +
        `If it keeps failing, contact the form owner and quote payment id ${paymentId}.`,
    );
  }

  // A reused roll number is a 409 with no responseId (it belongs to someone else).
  function isRollDuplicate(err: ApiRequestError): boolean {
    const details = err.details as { responseId?: unknown } | undefined;
    return form?.access?.mode === "roll_list" && typeof details?.responseId !== "string";
  }
  // Plain rejection from the "Who can respond" gate. A wrong code or roll number
  // sends the respondent back to the gate with the message; for a Google
  // account problem the card offers a different account.
  function showAccessRejection(err: ApiRequestError) {
    flow.hidePrompt();
    const reason = (err.details as { reason?: string } | undefined)?.reason;
    const viaGate = form?.access?.mode === "code" || form?.access?.mode === "roll_list";
    if (viaGate && (err.code === "ALREADY_RESPONDED" || reason === "code" || reason === "roll")) {
      setAccessChecked(null);
      setGateError(err.message);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setAccessDenied({ message: err.message, canSwitch: isIdentityMode(form?.access?.mode) });
  }
  async function verifyAccess(value: string): Promise<string | null> {
    if (!slug || !form?.access) return null;
    const supplied: AccessSupplied = form.access.mode === "code" ? { code: value } : { rollNumber: value };
    try {
      await publicAuthedPost(`/api/forms/public/${slug}/access-check`, { access: supplied });
    } catch (err) {
      return err instanceof ApiRequestError ? err.message : "Could not reach Qivo. Check your connection and try again.";
    }
    setGateError("");
    setAccessChecked(supplied);
    return null;
  }
  // ALREADY_RESPONDED: show the already-responded screen with the stored response.
  async function showAlreadyResponded(err: ApiRequestError) {
    const details = err.details as { responseId?: string } | undefined;
    const id = typeof details?.responseId === "string" ? details.responseId : null;
    flow.removePending();
    flow.hidePrompt();
    const info = await loadMyResponse(id).catch(() => null);
    setAlreadyInfo({
      responseId: info?.responseId ?? id,
      submittedAt: info?.submittedAt ?? null,
      editToken: info?.editToken ?? null,
      editWindowEndsAt: info?.editWindowEndsAt ?? null,
      answers: info?.answers ?? null,
    });
  }

  async function loadMyResponse(responseId: string | null) {
    if (!slug) return null;
    const query = responseId ? `?responseId=${encodeURIComponent(responseId)}` : "";
    const data = await publicAuthedGet<{
      responded: boolean;
      response?: { id: string; submittedAt: string; answers: Record<string, unknown> };
      editToken?: string;
      editWindowEndsAt?: string | null;
    }>(`/api/forms/public/${slug}/my-response${query}`);
    if (!data.responded || !data.response) return null;
    return {
      responseId: data.response.id,
      submittedAt: data.response.submittedAt,
      answers: data.response.answers,
      editToken: data.editToken ?? null,
      editWindowEndsAt: data.editWindowEndsAt ?? null,
    };
  }

  // After sign-in (or consent) the form submits by itself. Free forms keep the
  // prompt open in a busy state until the response is saved; paid forms close it
  // first so Razorpay Checkout never opens over it.
  async function submitAfterAuth() {
    const paidWithoutSaved = form?.payment?.required === true && !flow.pendingRef.current?.payment;
    flow.serverPromptedRef.current = false;
    if (paidWithoutSaved) flow.hidePrompt();
    else flow.setPromptBusy(true);
    try {
      await doSubmitRef.current();
    } finally {
      flow.setPromptBusy(false);
      // Any error that did not reopen the prompt hands control back to the form.
      if (!flow.serverPromptedRef.current) flow.hidePrompt();
    }
  }

  function handleAuthenticated(result: AuthSuccess) {
    flow.onAuthenticated(result.user, result.persisted);
    void submitAfterAuth();
  }

  function startGoogle(): boolean {
    const record = flow.ensurePending(true);
    if (!record) return false;
    const outcome = startGoogleRedirect({
      record: withSnapshot(record, pendingSnapshot),
      clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined,
    });
    return outcome === "started";
  }

  async function doSubmit() {
    setSubmitError("");
    setAccessDenied(null);
    setPaymentSaveFailed(false);

    // Format checks across every reached section's visible questions, plus the
    // respondent email. Collect first so we can focus the first offender.
    const reached = computeReachedSections(sections, answers);
    const reachedSections = sections.filter((s) => reached.has(s.id));
    const { errors, orderedIds } = collectFormatErrors(reachedSections);

    const focusIds = [...orderedIds];
    if (form?.schema.settings.collectEmail) {
      const value = email.trim();
      if (value && !isValidEmail(value)) {
        errors["respondent-email"] =
          "Please enter a valid email address, like name@example.com.";
        focusIds.unshift("respondent-email");
      }
    }

    if (form?.manualUpi?.enabled && !isEditing) {
      const manualErrors = validateManualPayment(
        manualPay,
        form.manualUpi.requireScreenshot !== false,
      );
      if (manualErrors.utr) {
        errors["manual-utr"] = manualErrors.utr;
        focusIds.push("manual-upi-utr");
      }
      if (manualErrors.proof) {
        errors["manual-proof"] = manualErrors.proof;
        focusIds.push("manual-upi-proof");
      }
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors((errs) => ({ ...errs, ...errors }));
      setSubmitError("Please fix the highlighted fields before submitting.");
      focusFirstInvalid(focusIds);
      return;
    }

    const validationError = validateAll();
    if (validationError) {
      setSubmitError(validationError);
      return;
    }

    if (!slug) {
      setSubmitError("A form slug is missing.");
      return;
    }

    // Sign-in gate: only when the server says it is required. Answers are saved
    // first (the prompt opens from an already-stored record), and a switch turned
    // off since the page loaded lets this submit continue anonymously.
    flow.serverPromptedRef.current = false;
    if ((await flow.runGate(isEditing)) === "prompted") return;

    setSubmitting(true);
    try {
      const collectEmail = Boolean(form?.schema.settings.collectEmail);
      const normalizedEmail = email.trim().toLowerCase();
      // Single-use; consuming also asks the widget for a fresh token.
      const turnstileToken = await takeTurnstileToken();
      if (TURNSTILE_SITE_KEY && !turnstileToken) {
        setSubmitError(TURNSTILE_LOADING_MESSAGE);
        return;
      }
      const body: {
        answers: typeof answers;
        email?: string;
        metadata: Record<string, unknown>;
        payment?: {
          razorpayOrderId: string;
          razorpayPaymentId: string;
          razorpaySignature: string;
        };
        manualPayment?: { utr: string; proofUrl?: string };
        turnstileToken?: string;
        submissionKey?: string;
        access?: AccessSupplied;
      } = {
        answers: normalizeOtherAnswers(answers),
        // Not sent on the edit route: the stored response already passed the gate.
        ...(accessChecked && !isEditing ? { access: accessChecked } : {}),
        ...(form?.manualUpi?.enabled && !isEditing
          ? {
              manualPayment: {
                utr: normalizeUtr(manualPay.utr),
                ...(manualPay.proofUrl ? { proofUrl: manualPay.proofUrl } : {}),
              },
            }
          : {}),
        ...(collectEmail ? { email: normalizedEmail } : {}),
        ...(turnstileToken ? { turnstileToken } : {}),
        // Idempotency key: a retry of the same attempt can never create a second response.
        ...(flow.required && flow.pendingRef.current && !isEditing
          ? { submissionKey: flow.pendingRef.current.submissionKey }
          : {}),
        metadata: {
          source: "qivo-web",
          ...(startedAtRef.current
            ? {
                elapsedSeconds: Math.round(
                  (Date.now() - startedAtRef.current) / 1000,
                ),
              }
            : {}),
        },
      };

      if (isEditing && responseId && editToken) {
        // Editing an existing response: re-use the same-session token.
        const result = await sendWithTurnstileRetry(
          (token) =>
            publicPost<{
              quizScore?: { earned: number; total: number; percentage: number };
            }>(`/api/forms/public/${slug}/responses/${responseId}/edit`, {
              ...body,
              turnstileToken: token,
              editToken,
            }),
          turnstileToken,
        );
        if (result?.quizScore) setQuizScore(result.quizScore);
        // Keep the same token/window so the respondent can edit again.
        setIsEditing(false);
        setSubmitted(true);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      // Post the final response (free or paid) and render the confirmation.
      const postResponse = async () => {
        const result = await sendWithTurnstileRetry(
          (token) =>
            publicAuthedPost<{
              response?: { id: string; submittedAt: string };
              quizScore?: { earned: number; total: number; percentage: number };
              editToken?: string;
            }>(`/api/forms/public/${slug}/responses`, { ...body, turnstileToken: token }),
          turnstileToken,
        );
        if (result?.quizScore) setQuizScore(result.quizScore);

        // Capture the edit token + compute the client-side window end for the UI.
        if (result?.editToken && result.response?.id) {
          setResponseId(result.response.id);
          setEditToken(result.editToken);
          setEditWindowExpiresAt(
            computeEditWindowEnd(result.response.submittedAt),
          );
          setNow(Date.now());
        }

        setSubmitted(true);
        // The attempt is done: the pending record (answers, key, saved payment) goes.
        flow.removePending();
        flow.hidePrompt();
        window.scrollTo({ top: 0, behavior: "smooth" });

        // Best-effort: delete the backing draft so a resume link can't resurrect
        // a submitted draft. Never blocks the already-rendered success. Reads the
        // ref so the latest token (set on save or resume) is used.
        const tokenToPrune = resumeTokenRef.current;
        if (slug && tokenToPrune) {
          void deleteDraft(slug, tokenToPrune);
        }
      };

      // ── Paid flow: new responses on payment-required forms only ──
      if (form?.payment?.required) {
        // A paid-but-unsaved payment from an earlier attempt: post it again and
        // never open Checkout a second time.
        const savedPayment = flow.pendingRef.current?.payment;
        if (savedPayment) {
          body.payment = savedPayment;
          try {
            await postResponse();
          } catch (err) {
            handlePaidSaveError(err, savedPayment.razorpayPaymentId);
          }
          return;
        }
        if (form.payment.configured === false) {
          setSubmitError(
            "Payments are temporarily unavailable. Please try again later.",
          );
          return;
        }

        // Pre-check so a known duplicate is not charged then rejected.
        if (
          form.schema.settings.collectEmail &&
          !form.schema.settings.allowMultipleResponses
        ) {
          const check = await checkResponseExists(slug, normalizedEmail);
          if (check.alreadyResponded) {
            setSubmitError("You have already responded to this form.");
            return;
          }
        }

        // Respondent mode: validate the entered amount inline BEFORE opening
        // Checkout. On failure, surface the field error and stop (no order).
        let requestedAmount: number | undefined;
        if (form.payment.mode === "respondent") {
          const amountCheck = validatePaymentAmountRupees(
            respondentAmount,
            form.payment.minAmount ?? 100,
            form.payment.maxAmount ?? 15_000_000,
          );
          if (!amountCheck.ok) {
            setFieldErrors((errs) => ({
              ...errs,
              "respondent-amount": amountCheck.message,
            }));
            setSubmitError("Please enter a valid amount to pay.");
            setSubmitting(false);
            return;
          }
          requestedAmount = amountCheck.paise;
        }

        // Server-side pre-check: validate answers + email BEFORE an order
        // exists, so a payer is never charged for a submission the server would
        // reject. A 400 here surfaces the specific message and opens no Checkout.
        const order = await createPaymentOrder(slug, {
          answers: normalizeOtherAnswers(answers),
          ...(collectEmail ? { email: normalizedEmail } : {}),
          ...(requestedAmount !== undefined ? { requestedAmount } : {}),
          ...(accessChecked ? { access: accessChecked } : {}),
        });
        await loadRazorpayCheckout();
        if (!order.keyId || !window.Razorpay) {
          setSubmitError("Could not start the payment. Please try again.");
          return;
        }

        const checkout = new window.Razorpay({
          key: order.keyId,
          order_id: order.orderId,
          amount: order.amount,
          currency: order.currency,
          ...(form.branding?.workspaceName
            ? { name: form.branding.workspaceName }
            : {}),
          ...(form.payment.description
            ? { description: form.payment.description }
            : {}),
          handler: (resp) => {
            // On a verified payment, submit the answers + razorpay fields. The
            // triple is stored BEFORE the first save attempt and kept on every
            // failure, so a retry reuses it and the respondent is charged once.
            const triple = {
              razorpayOrderId: resp.razorpay_order_id,
              razorpayPaymentId: resp.razorpay_payment_id,
              razorpaySignature: resp.razorpay_signature,
            };
            body.payment = triple;
            flow.patchPending({ payment: triple });
            void (async () => {
              setSubmitting(true);
              try {
                await postResponse();
              } catch (err) {
                handlePaidSaveError(err, triple.razorpayPaymentId);
              } finally {
                setSubmitting(false);
              }
            })();
          },
          modal: {
            ondismiss: () => {
              setSubmitError("Payment cancelled — you can try again.");
              setSubmitting(false);
            },
          },
        });
        checkout.open();
        // Keep `submitting` true while Checkout is open; handler/ondismiss clear it.
        return;
      }

      await postResponse();
    } catch (err) {
      // Free-path FORM_FULL: the form filled between load and submit. Flip into
      // the fully-booked card instead of leaving a confusing generic error.
      if (err instanceof ApiRequestError && err.code === "FORM_FULL") {
        flow.removePending();
        flow.hidePrompt();
        setFullyBooked(true);
        setSubmitting(false);
        return;
      }
      if (err instanceof ApiRequestError) {
        const action = actionForSubmitError(err.code);
        if (action.kind === "prompt") {
          flow.promptFromServer(action.mode, action.message);
          return;
        }
        if (action.kind === "access" || (action.kind === "already-responded" && isRollDuplicate(err))) {
          showAccessRejection(err);
          return;
        }
        if (action.kind === "already-responded") {
          await showAlreadyResponded(err);
          return;
        }
        if (action.kind === "verify-email") {
          flow.hidePrompt();
          setNeedsVerify(true);
          return;
        }
        if (rotatesSubmissionKeyOn(err.code) && flow.pendingRef.current) flow.rotateSubmissionKey();
      }
      if (err instanceof ApiRequestError && err.code === "MANUAL_PAYMENT_DUPLICATE_UTR") {
        setFieldErrors((errs) => ({ ...errs, "manual-utr": err.message }));
        focusFirstInvalid(["manual-upi-utr"]);
        setSubmitError("Please fix the highlighted fields before submitting.");
        return;
      }
      setSubmitError(
        err instanceof ApiRequestError
          ? mapEditErrorMessage(err)
          : "Unable to submit your response.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  // Latest-callback ref so auto-submit and the prompt call the current doSubmit.
  doSubmitRef.current = doSubmit;

  // Client-side edit-window end (ms epoch), or null when open until the server
  // rejects (until_close with no close date). Mirrors the server's derivation.
  function computeEditWindowEnd(submittedAt: string): number | null {
    const mode = form?.schema.settings.responseEditing ?? "disabled";
    if (mode === "timed") {
      const minutes = form?.schema.settings.responseEditMinutes ?? 15;
      return new Date(submittedAt).getTime() + minutes * 60_000;
    }
    if (mode === "until_close") {
      const closeAt = form?.schema.settings.scheduledCloseAt;
      return closeAt ? new Date(closeAt).getTime() : null;
    }
    return null;
  }

  // Map the edit-path 403 codes to the design's user-facing messages.
  function mapEditErrorMessage(err: ApiRequestError): string {
    switch (err.code) {
      case "EDIT_WINDOW_EXPIRED":
        return "Your edit window has closed.";
      case "EDITING_DISABLED":
        return "Editing is no longer allowed.";
      case "INVALID_EDIT_TOKEN":
        return "This edit link is no longer valid.";
      case "FORM_FULL":
        // Cosmetic: the default already returns err.message; kept explicit so
        // the paid-path "payment received but not saved: <reason>" sentence
        // reads cleanly.
        return err.message;
      default:
        return err.message;
    }
  }

  // Begin editing the just-submitted response: answers are still in memory, so
  // re-rendering the form shows them prefilled.
  function startEditing() {
    setIsEditing(true);
    setSubmitted(false);
    setSubmitError("");
    setHistory([0]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Review mode: jump straight to a section; Back pops to where the user was.
  function jumpToSection(index: number) {
    if (index < 0 || index >= totalSections || index === currentSectionIndex) return;
    setHistory((h) => [...h, index]);
  }

  // ─── Loading ───────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <main className="public-form-shell">
        <div className="public-form-loading">
          <div className="skeleton-block" style={{ width: "60%", height: 36, marginBottom: 16 }} />
          <div className="skeleton-block" style={{ width: "80%", height: 18, marginBottom: 32 }} />
          {[1, 2, 3].map((i) => (
            <div key={i} style={{ marginBottom: 24 }}>
              <div className="skeleton-block" style={{ width: "40%", height: 16, marginBottom: 10 }} />
              <div className="skeleton-block" style={{ height: 44 }} />
            </div>
          ))}
        </div>
      </main>
    );
  }

  // ─── Error states ──────────────────────────────────────────────────────────

  if (errorCode === "PUBLIC_FORM_NOT_FOUND" || (!form && !error)) {
    return (
      <StatusScreen icon="lock" tone="error" heading="Form not available">
        <p>This form doesn't exist or hasn't been published yet.</p>
      </StatusScreen>
    );
  }

  if (error || !form) {
    return (
      <StatusScreen icon="alert" tone="error" heading="Something went wrong">
        <p>{error || "Unable to load this form."}</p>
        <button
          type="button"
          className="submit-button"
          style={{ marginTop: 20, maxWidth: 200 }}
          onClick={() => window.location.reload()}
        >
          Try again
        </button>
      </StatusScreen>
    );
  }

  // ─── Success ───────────────────────────────────────────────────────────────

  if (submitted) {
    return (
      <StatusScreen
        icon="check"
        tone="success"
        heading="Response submitted"
        confetti
        accent={themedShell(form)["--pf-accent"]}
        shellStyle={themedShell(form)}
      >
          {quizScore && form.schema.settings.showScore ? (
            <div className="quiz-score-card">
              <p className="quiz-score-label">Your score</p>
              <p className="quiz-score-value">
                {quizScore.earned}/{quizScore.total}
              </p>
              <p className="quiz-score-percent">
                {quizScore.percentage}% correct
              </p>
            </div>
          ) : null}
          <ConfirmationMessage
            text={form.schema.confirmationMessage || "Thank you! Your response has been recorded."}
          />
          {form.manualUpi?.enabled && manualPay.utr ? (
            <div className="manual-upi-notice" role="note">
              <p style={{ margin: "0 0 6px" }}>
                Your payment
                {form.manualUpi.amount !== undefined
                  ? ` of ${formatInr(form.manualUpi.amount)}`
                  : ""}
                {form.manualUpi.payeeName ? ` to ${form.manualUpi.payeeName}` : ""} is not
                confirmed yet. The organiser will check it and confirm your payment. This is
                not instant.
              </p>
              <p style={{ margin: 0 }}>
                UTR submitted: <code>{normalizeUtr(manualPay.utr)}</code>
              </p>
              {editToken ? (
                <p className="muted" style={{ margin: "6px 0 0" }}>
                  Payment details can't be changed when you edit your response.
                </p>
              ) : null}
            </div>
          ) : null}
          {editToken &&
          (editWindowExpiresAt === null || now < editWindowExpiresAt) ? (
            <div style={{ marginTop: 20 }}>
              <button
                type="button"
                className="submit-button"
                style={{ maxWidth: 220 }}
                onClick={startEditing}
              >
                Edit my response
              </button>
              <p
                className="muted"
                style={{ marginTop: 10, fontSize: "0.85rem" }}
              >
                {editWindowExpiresAt === null
                  ? "You can edit your response from this page."
                  : form?.schema.settings.responseEditing === "until_close"
                    ? `You can edit your response until the form closes. ${formatCloseLabel(editWindowExpiresAt)}.`
                    : `You can edit your response until ${new Date(
                        editWindowExpiresAt,
                      ).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                        timeZoneName: "short",
                      })}.`}
              </p>
            </div>
          ) : null}
      </StatusScreen>
    );
  }

  // ─── Fully booked (capacity reached) ────────────────────────────────────────

  // A form past its scheduled close takes precedence: it never shows the
  // fully-booked card (the submit-time FORM_CLOSED is the authoritative gate for
  // that state). Otherwise, show the fully-booked card when either the payload
  // reported 0 seats at load, or a submit raced to full (fullyBooked flag).
  const scheduleClosed = isScheduleClosed(form.schema.settings);

  if (isFullyBooked(form.capacity, fullyBooked, scheduleClosed)) {
    return (
      <StatusScreen icon="ticket" tone="info" heading="Fully booked" shellStyle={themedShell(form)}>
        <p>This form is fully booked — no more responses are being accepted.</p>
      </StatusScreen>
    );
  }

  if (alreadyInfo && !isEditing) {
    const canEditIt = Boolean(alreadyInfo.editToken);
    return (
      <main className="public-form-shell" style={themedShell(form)}>
        <div className="public-form-wrap">
          <AlreadyRespondedCard
            title={form.title}
            submittedAt={alreadyInfo.submittedAt}
            responseId={alreadyInfo.responseId}
            canEdit={canEditIt}
            onEdit={() => {
              if (!alreadyInfo.editToken || !alreadyInfo.responseId) return;
              setAnswers((alreadyInfo.answers ?? {}) as Record<string, AnswerValue>);
              setResponseId(alreadyInfo.responseId);
              setEditToken(alreadyInfo.editToken);
              setEditWindowExpiresAt(
                alreadyInfo.editWindowEndsAt ? new Date(alreadyInfo.editWindowEndsAt).getTime() : null,
              );
              setIsEditing(true);
              setAlreadyInfo(null);
              setHistory([0]);
            }}
          />
        </div>
      </main>
    );
  }

  // ─── Form ─────────────────────────────────────────────────────────────────

  const isLastSection = currentSectionIndex === totalSections - 1;
  const isFirstSection = currentSectionIndex === 0;
  // Back is only shown once the respondent has navigated past the start.
  const canGoBack = history.length > 1;

  const resolved = resolveTheme(
    form.schema.settings.theme,
    form.branding?.primaryColor,
  );
  ensureFontLoaded(form.schema.settings.theme?.fontFamily);

  // Respondent-mode payment derivations (used by the amount input + button).
  const isRespondentPayment =
    form.payment?.required === true && form.payment.mode === "respondent";
  const respondentMinPaise = form.payment?.minAmount ?? 100;
  const respondentMaxPaise = form.payment?.maxAmount ?? 15_000_000;
  // Validate the currently-typed amount (null when not in respondent mode).
  const respondentAmountResult = isRespondentPayment
    ? validatePaymentAmountRupees(
        respondentAmount,
        respondentMinPaise,
        respondentMaxPaise,
      )
    : null;

  // Manual UPI block: shown on the step that submits (the last section, or an
  // earlier section whose jump rules lead straight to submit), never while editing.
  const showsSubmitStep =
    isLastSection ||
    nextSectionAfter(sections, currentSectionIndex, answers).kind === "submit";
  const showManualUpi =
    form.manualUpi?.enabled === true && !isEditing && showsSubmitStep;
  // Neutral warning on the payment step of a form respondents reported as a scam.
  const showFlagBanner =
    form.flagged === true &&
    !isEditing &&
    showsSubmitStep &&
    (showManualUpi || form.payment?.required === true);

  return (
    <main
      className="public-form-shell"
      // A per-form custom background is passed as --qivo-form-bg (not `background`)
      // so the [data-color-scheme="dark"] block can override it with the dark page
      // background — the owner's light bg is shown in light mode only. The cover
      // image and accent apply in both schemes.
      style={{
        ...(publicFormVars(resolved) as CSSProperties),
        ...(resolved.fontFamily ? { fontFamily: resolved.fontFamily } : {}),
      }}
    >
      <div className="public-form-wrap">
        {/* Header: full card on section 1, slim card (one line title) on later sections. */}
        <FormHeaderCard
          title={form.title}
          description={form.description || undefined}
          coverUrl={resolved.coverImageUrl}
          logoUrl={form.branding?.logoUrl ?? undefined}
          logoAlt={form.branding?.workspaceName}
          compact={!isFirstSection}
          sectionLabel={
            isMultiSection
              ? `Section ${currentSectionIndex + 1} of ${totalSections}${currentSection?.title ? ` \u2014 ${currentSection.title}` : ""}`
              : undefined
          }
          cardRef={headerCardRef}
          headingRef={sectionHeadingRef}
        >
          {isEditing ? (<ReviewBanner sections={sections} currentIndex={currentSectionIndex} onJump={jumpToSection} />) : null}
          {/* Seats-left counter. Shown only when capacity is on and seats remain
              (the fully-booked card above handles 0 seats). Read from the load
              payload; the authoritative gate is the atomic submit. */}
          {isFirstSection && shouldShowSeatsCounter(form.capacity) ? (
            <p
              className="public-capacity-counter"
              aria-live="polite"
              style={{
                margin: "10px 0 0",
                fontWeight: 600,
                color: "var(--pf-text, var(--qivo-text-secondary, #475569))",
              }}
            >
              {seatsLeftLabel(form.capacity!)}
            </p>
          ) : null}
        </FormHeaderCard>

        {/* Resume notice (draft restored / invalid link) */}
        {resumeNotice ? (
          <p
            className="public-resume-notice"
            role="status"
            aria-live="polite"
            style={{
              margin: "0 0 16px",
              padding: "10px 14px",
              borderRadius: 10,
              background: "var(--qivo-surface, #f1f5f9)",
              color: "var(--qivo-text-secondary, #475569)",
              fontSize: "0.9rem",
            }}
          >
            {resumeNotice}
          </p>
        ) : null}

        {/* Who can respond: what the respondent will be asked for. */}
        {form.access?.mode === "domain" && form.access.domains.length > 0 ? (
          <p className="access-note" role="note">
            This form is only for people with a {form.access.domains.map((d) => `@${d}`).join(" or ")} email. You will
            sign in with Google when you submit.
          </p>
        ) : null}
        {form.access?.mode === "email_list" ? (
          <p className="access-note" role="note">
            This form is only for invited people. You will sign in with Google when you submit.
          </p>
        ) : null}
        {showAccessGate && form.access ? (
          <AccessGate
            mode={form.access.mode === "code" ? "code" : "roll_list"}
            onVerify={verifyAccess}
            initialError={gateError}
            accent={resolved.accent ?? form.branding?.primaryColor ?? null}
          />
        ) : null}
        {/* Form body */}
        <form onSubmit={handleSubmit} noValidate className="public-form-body" hidden={showAccessGate || undefined}>
          {/* Section progress — themed to the form accent (see
              public-form-polish.css) and kept inside the form card so it reads
              as an intentional indicator, not a stray grey line at the top of
              the page. Multi-section forms only. */}
          {isMultiSection ? (
            <div className="public-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}>
              <div
                className="public-progress-fill"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          ) : null}

          {/* Email field — only on first section */}
          {form.schema.settings.collectEmail && isFirstSection ? (
            <div className="question-field">
              <label htmlFor="respondent-email">
                <span className="question-label">
                  Email address
                  <span className="required-mark" aria-hidden="true"> *</span>
                  <span className="required-text"> (required)</span>
                </span>
              </label>
              <input
                id="respondent-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  // Clear the error as soon as it becomes valid (once touched).
                  setFieldErrors((errs) => {
                    if (!errs["respondent-email"]) return errs;
                    if (isValidEmail(e.target.value.trim())) {
                      // eslint-disable-next-line @typescript-eslint/no-unused-vars
                      const { "respondent-email": _r, ...rest } = errs;
                      return rest;
                    }
                    return errs;
                  });
                }}
                onBlur={handleEmailBlur}
                required
                aria-required="true"
                autoComplete="email"
                placeholder="you@example.com"
                aria-invalid={fieldErrors["respondent-email"] ? true : undefined}
                aria-describedby={
                  fieldErrors["respondent-email"]
                    ? "respondent-email-error"
                    : undefined
                }
              />
              {fieldErrors["respondent-email"] ? (
                <p
                  className="field-error"
                  id="respondent-email-error"
                  role="alert"
                  aria-live="polite"
                >
                  {fieldErrors["respondent-email"]}
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Section questions */}
          {currentSection ? (
            <div className="public-section">
              {currentQuestions.length === 0 ? (
                <p className="muted" style={{ textAlign: "center", padding: "24px 0" }}>
                  This section has no questions.
                </p>
              ) : (
                currentQuestions
                  .filter((question) => isQuestionVisible(question, answers))
                  .map((question) => (
                    <QuestionField
                      key={question.id}
                      question={question}
                      value={answers[question.id]}
                      slug={slug ?? ""}
                      allQuestions={allQuestions}
                      answers={answers}
                      shuffleSeed={shuffleSeed}
                      onChange={updateAnswer}
                      onInputChange={handleInputChange}
                      error={fieldErrors[question.id]}
                      onBlur={() => handleFieldBlur(question)}
                    />
                  ))
              )}
            </div>
          ) : null}

          {showFlagBanner ? (
            <p className="public-flag-banner" role="note">
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3 2.5 20h19L12 3Z" />
                <path d="M12 10v4" />
                <path d="M12 17.2v.1" />
              </svg>
              <span>This form was reported. Verify the payee before paying.</span>
            </p>
          ) : null}
          {/* Respondent-entered payment amount — shown on the last section of a
              respondent-mode form (not while editing a saved response). */}
          {isRespondentPayment && isLastSection && !isEditing ? (
            <div className="public-field">
              <label htmlFor="respondent-amount">
                Amount to pay (₹)
                <span aria-hidden="true" className="required-mark"> *</span>
              </label>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span aria-hidden="true" style={{ color: "#64748b" }}>₹</span>
                <input
                  id="respondent-amount"
                  type="number"
                  min={respondentMinPaise / 100}
                  max={respondentMaxPaise / 100}
                  step="0.01"
                  inputMode="decimal"
                  value={respondentAmount}
                  required
                  aria-required="true"
                  onChange={(e) => {
                    setRespondentAmount(e.target.value);
                    // Clear the inline error once the value becomes valid.
                    setFieldErrors((errs) => {
                      if (!errs["respondent-amount"]) return errs;
                      const check = validatePaymentAmountRupees(
                        e.target.value,
                        respondentMinPaise,
                        respondentMaxPaise,
                      );
                      if (check.ok) {
                        // eslint-disable-next-line @typescript-eslint/no-unused-vars
                        const { "respondent-amount": _r, ...rest } = errs;
                        return rest;
                      }
                      return errs;
                    });
                  }}
                  onBlur={() => {
                    const check = validatePaymentAmountRupees(
                      respondentAmount,
                      respondentMinPaise,
                      respondentMaxPaise,
                    );
                    setFieldErrors((errs) => {
                      if (!check.ok) {
                        return { ...errs, "respondent-amount": check.message };
                      }
                      if (!errs["respondent-amount"]) return errs;
                      // eslint-disable-next-line @typescript-eslint/no-unused-vars
                      const { "respondent-amount": _r, ...rest } = errs;
                      return rest;
                    });
                  }}
                  aria-invalid={
                    fieldErrors["respondent-amount"] ? true : undefined
                  }
                  aria-describedby="respondent-amount-help respondent-amount-error"
                  style={{
                    flex: 1,
                    border: "1px solid #cbd5e1",
                    borderRadius: 10,
                    padding: "10px 12px",
                  }}
                />
              </div>
              <small className="muted" id="respondent-amount-help">
                Enter an amount between ₹
                {(respondentMinPaise / 100).toLocaleString("en-IN")} and ₹
                {(respondentMaxPaise / 100).toLocaleString("en-IN")}.
              </small>
              {fieldErrors["respondent-amount"] ? (
                <p
                  className="field-error"
                  id="respondent-amount-error"
                  role="alert"
                  aria-live="polite"
                >
                  {fieldErrors["respondent-amount"]}
                </p>
              ) : null}
            </div>
          ) : null}

          {showManualUpi && form.manualUpi ? (
            <ManualUpiPayment
              config={form.manualUpi}
              formTitle={form.title}
              slug={slug ?? null}
              value={manualPay}
              onChange={(next) => {
                setManualPay(next);
                setFieldErrors((errs) => {
                  let out = errs;
                  if (errs["manual-utr"] && validateManualPayment(next, false).utr === undefined) {
                    // eslint-disable-next-line @typescript-eslint/no-unused-vars
                    const { "manual-utr": _u, ...rest } = out;
                    out = rest;
                  }
                  if (errs["manual-proof"] && next.proofUrl) {
                    // eslint-disable-next-line @typescript-eslint/no-unused-vars
                    const { "manual-proof": _p, ...rest } = out;
                    out = rest;
                  }
                  return out;
                });
              }}
              errors={{
                ...(fieldErrors["manual-utr"] ? { utr: fieldErrors["manual-utr"] } : {}),
                ...(fieldErrors["manual-proof"] ? { proof: fieldErrors["manual-proof"] } : {}),
              }}
              onBlurUtr={() => {
                const msg = validateManualPayment(manualPay, false).utr;
                setFieldErrors((errs) => {
                  if (msg) return { ...errs, "manual-utr": msg };
                  if (!errs["manual-utr"]) return errs;
                  // eslint-disable-next-line @typescript-eslint/no-unused-vars
                  const { "manual-utr": _u, ...rest } = errs;
                  return rest;
                });
              }}
              onUploadingChange={setManualUploading}
              disabled={submitting}
            />
          ) : null}

          {accessDenied ? (
            <div className="access-denied" role="alert" data-testid="access-denied">
              <p>{accessDenied.message}</p>
              {accessDenied.canSwitch ? (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    setAccessDenied(null);
                    void flow.notYou();
                  }}
                >
                  Use a different account
                </button>
              ) : null}
            </div>
          ) : null}
          {/* Error */}
          {submitError ? (
            <p
              className={`submit-error${paymentSaveFailed ? " payment-warning" : ""}`}
              role="alert"
              aria-live="assertive"
              style={{ marginBottom: 16 }}
            >
              {submitError}
            </p>
          ) : null}

          {needsVerify ? (
            <div className="rsp-note" role="status" style={{ marginBottom: 16 }}>
              <strong>Verify your email to submit.</strong> This form needs a verified email address.{" "}
              <button
                type="button"
                className="rsp-link"
                disabled={verifySent}
                onClick={() => {
                  setVerifySent(true);
                  void publicAuthedPost("/api/auth/request-verification").catch(() => setVerifySent(false));
                }}
              >
                {verifySent ? "Verification email sent" : "Send verification email"}
              </button>
            </div>
          ) : null}
          {flow.required && flow.me && !isEditing ? (
            <p className="rsp-identity" data-testid="identity-line">
              <span>
                Submitting as <strong>{flow.me.name}</strong> ({flow.me.email})
              </span>
              <button type="button" onClick={() => void flow.notYou()}>
                Not you?
              </button>
              <span className="rsp-consent-line">{CONSENT_SENTENCE}.</span>
            </p>
          ) : null}
          {flow.tabOnly ? <p className="rsp-saved-line">{STORAGE_FALLBACK_NOTE}</p> : null}
          {flow.savedLine && !flow.promptMode ? (
            <p className="rsp-saved-line" role="status">
              Your answers are saved on this device.
            </p>
          ) : null}
          <TurnstileWidget onToken={setTurnstileToken} onReady={registerTurnstileReset} />
          {/* Navigation */}
          <div className="public-form-nav">
            {isMultiSection && canGoBack ? (
              <button
                type="button"
                className="secondary-button"
                onClick={handleBack}
              >
                ← Back
              </button>
            ) : <span />}

            {isMultiSection && !isLastSection ? (
              <button
                key="next"
                type="button"
                className="submit-button"
                style={{ flex: 1, maxWidth: 240, ...(resolved.accent ? { background: resolved.accent } : {}) }}
                onClick={() => void handleNext()}
              >
                Next →
              </button>
            ) : (
              <button
                key="submit"
                className="submit-button"
                type="submit"
                style={{ flex: 1, maxWidth: 240, ...(resolved.accent ? { background: resolved.accent } : {}) }}
                disabled={
                  submitting ||
                  manualUploading ||
                  allQuestions.length === 0 ||
                  // Respondent mode: block until a valid amount is entered.
                  (!isEditing &&
                    isRespondentPayment &&
                    !(respondentAmountResult?.ok ?? false))
                }
              >
                {submitting
                  ? isEditing
                    ? "Saving..."
                    : "Submitting..."
                  : isEditing
                    ? "Save changes"
                    : !isEditing && isRespondentPayment
                      ? respondentAmountResult?.ok
                        ? `Pay ₹${(respondentAmountResult.paise / 100).toLocaleString("en-IN")} & Submit`
                        : "Enter amount to pay"
                      : !isEditing &&
                          form.payment?.required &&
                          typeof form.payment.amount === "number"
                        ? `Pay ₹${form.payment.amount / 100} & Submit`
                        : "Submit response"}
              </button>
            )}
          </div>
          {!isEditing &&
          isLastSection &&
          form.payment?.required &&
          typeof form.payment.amount === "number" ? (
            <p className="muted" style={{ textAlign: "center", marginTop: 12 }}>
              A payment of ₹{form.payment.amount / 100} is required to submit
              this form.
            </p>
          ) : null}

          {/* Save & resume later (owner opt-in). Shown on every section while
              not editing a submitted response. A saved draft never charges and
              never submits. */}
          {allowPartialSave && !isEditing ? (
            <div className="public-resume-save" style={{ marginTop: 16 }}>
              <div style={{ textAlign: "center" }}>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void handleSaveDraft()}
                  disabled={savingDraft}
                >
                  {savingDraft ? "Saving…" : "Save & resume later"}
                </button>
              </div>
              {draftError ? (
                <p
                  className="submit-error"
                  role="alert"
                  aria-live="polite"
                  style={{ marginTop: 10, textAlign: "center" }}
                >
                  {draftError}
                </p>
              ) : null}

              {resumeLink ? (
                <div
                  className="public-resume-panel"
                  role="status"
                  aria-live="polite"
                  style={{
                    marginTop: 14,
                    padding: 16,
                    borderRadius: 12,
                    border: "1px solid var(--qivo-input-border, #e2e8f0)",
                    background: "var(--qivo-surface, #f8fafc)",
                  }}
                >
                  <p style={{ margin: "0 0 10px", fontWeight: 600 }}>
                    Your progress is saved. Use this link to come back and
                    finish:
                  </p>
                  <div
                    style={{
                      display: "flex",
                      gap: 8,
                      alignItems: "center",
                      flexWrap: "wrap",
                    }}
                  >
                    <input
                      type="text"
                      readOnly
                      value={resumeLink}
                      aria-label="Your resume link"
                      onFocus={(e) => e.currentTarget.select()}
                      style={{ flex: 1, minWidth: 220 }}
                    />
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void handleCopyResumeLink()}
                    >
                      {copiedResumeLink ? "Copied" : "Copy link"}
                    </button>
                  </div>
                  <p
                    className="muted"
                    style={{ margin: "10px 0 0", fontSize: "0.85rem" }}
                  >
                    This link works for 30 days. Keep it safe — anyone with it
                    can continue your response.
                  </p>

                  {form.schema.settings.collectEmail && email.trim() ? (
                    <div style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => void handleEmailResumeLink()}
                        disabled={emailedResumeLink}
                      >
                        {emailedResumeLink
                          ? "Link sent"
                          : "Email me this link"}
                      </button>
                      {emailedResumeLink ? (
                        <p
                          className="muted"
                          style={{ margin: "8px 0 0", fontSize: "0.85rem" }}
                        >
                          If that address can receive our mail, the link is on
                          its way — and it's also right here.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </form>

        <p className="public-form-brand">Powered by Qivo Forms</p>
        <p className="report-footer">
          <ReportFormLink slug={slug ?? null} />
          <a className="report-link" href="/privacy" target="_blank" rel="noopener noreferrer">Privacy</a>
        </p>
      </div>
      <StorageNotice hidden={Boolean(flow.promptMode)} />
      {flow.promptMode ? (
        <SignInPrompt
          key={flow.pending?.attemptId ?? "prompt"}
          mode={flow.promptMode}
          slug={form.slug}
          attemptId={flow.pending?.attemptId ?? ""}
          workspaceName={form.branding?.workspaceName}
          logoUrl={form.branding?.logoUrl}
          accent={resolved.accent ?? form.branding?.primaryColor ?? null}
          notice={flow.promptNotice}
          busy={flow.promptBusy}
          redirectDisabledReason={flow.redirectDisabledReason}
          answersInMemoryOnly={flow.pending !== null && flow.redirectDisabledReason !== null}
          googleClientId={import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined}
          googleOnly={form.access?.googleOnly === true}
          onAccept={() => {
            flow.onConsentAccepted();
            if (flow.promptMode === "consent") void submitAfterAuth();
          }}
          onReject={flow.reject}
          onClose={flow.closePrompt}
          onAuthenticated={handleAuthenticated}
          onStartGoogleRedirect={startGoogle}
        />
      ) : null}
    </main>
  );
}
// ─── Question Field ───────────────────────────────────────────────────────────

export function QuestionField({
  question,
  value,
  slug,
  allQuestions,
  answers,
  shuffleSeed,
  onChange,
  onInputChange,
  error,
  onBlur,
}: {
  question: Question;
  value: AnswerValue | undefined;
  slug: string;
  allQuestions: Question[];
  answers: Record<string, AnswerValue>;
  /** Respondent seed for shuffled option order; absent = editor order. */
  shuffleSeed?: string | undefined;
  onChange: (questionId: string, value: AnswerValue) => void;
  onInputChange: (
    questionId: string,
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => void;
  error?: string | undefined;
  onBlur?: (() => void) | undefined;
}) {
  const inputId = `question-${question.id}`;
  const descriptionId = `${inputId}-description`;
  const errorId = `${inputId}-error`;
  const description = question.description ?? undefined;

  // Inline validation message shown under the offending field.
  const errorElement = error ? (
    <p className="field-error" id={errorId} role="alert" aria-live="polite">
      {error}
    </p>
  ) : null;

  // File-upload state (unconditional hooks; only used by the FILE_UPLOAD branch)
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0); // 0-100
  // Signature state (unconditional hooks; only used by the SIGNATURE branch)
  const sigRef = useRef<SignaturePadHandle>(null);
  const [sigEmpty, setSigEmpty] = useState(true);
  // MULTI_ENTRY focus management (unconditional hooks; only used by that branch).
  // entryRefs holds the current entry <input> elements by index; addButtonRef is
  // the "+ Add another" button. pendingFocusRef records where focus should move
  // after the next entries re-render (add -> new last input; remove -> neighbor).
  const entryRefs = useRef<Array<HTMLInputElement | null>>([]);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocusRef = useRef<number | "add" | null>(null);

  // Move focus after an add/remove once the new entries have rendered.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    if (target === "add") {
      addButtonRef.current?.focus();
    } else {
      entryRefs.current[target]?.focus();
    }
  });

  async function uploadFileToCloudinary(
    rawFile: File,
    opts?: { skipCompression?: boolean },
  ) {
    setUploadError("");
    setUploading(true);
    setUploadProgress(0);
    try {
      const secureUrl = await uploadToCloudinary(
        slug,
        rawFile,
        (percent) => setUploadProgress(percent),
        question.type === "FILE_UPLOAD" ? { ...opts, questionId: question.id } : opts,
      );
      // Store the delivered URL as the answer.
      onChange(question.id, secureUrl);
    } catch (err) {
      setUploadError(
        err instanceof ApiRequestError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Upload failed. Please try again.",
      );
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }

  // Plain text for aria-labels and alt text; the visible label renders rich text.
  const resolvedLabel = plainPipedLabel(question.label, allQuestions, answers);
  const labelTransform = (s: string) => resolvePipedLabel(s, allQuestions, answers);

  // An empty label (draft in progress) renders nothing for respondents.
  const hasLabel = stripRichText(question.label).trim() !== "";
  // Accessible fallback name for an untitled question ("Question N" among the form's questions).
  const fallbackName = `Question ${Math.max(1, allQuestions.findIndex((q) => q.id === question.id) + 1)}`;
  const label = !hasLabel ? <span className="sr-only">{fallbackName}</span> : (
    <span className="question-label">
      <RichText text={question.label} transform={labelTransform} />
      {question.required ? (
        <>
          <span className="required-mark" aria-hidden="true"> *</span>
          <span className="required-text"> (required)</span>
        </>
      ) : null}
    </span>
  );

  if (question.type === "TEXT_BLOCK") {
    return (
      <div className="question-field question-block">
        {hasLabel ? <h3 className="question-block-title"><RichText text={question.label} transform={labelTransform} /></h3> : null}
        {description ? (
          <div className="muted question-block-text">
            <RichText text={description} block />
          </div>
        ) : null}
        <ImageGallery images={getBlockImages(question)} label={stripRichText(question.label)} />
      </div>
    );
  }

  if (question.type === "IMAGE_BLOCK") {
    return (
      <div className="question-field question-block">
        {question.label && question.label !== "Image" ? (
          <h3 className="question-block-title"><RichText text={question.label} transform={labelTransform} /></h3>
        ) : null}
        {question.imageUrl ? (
          <QuestionImage
            url={question.imageUrl}
            align={question.imageAlign}
            width={question.imageWidth}
            caption={question.imageCaption}
            label={stripRichText(question.label)}
          />
        ) : null}
      </div>
    );
  }

  const descriptionElement =
    description || question.imageUrl ? (
      <>
        {description ? (
          <div className="question-description" id={descriptionId}>
            <RichText text={description} block />
          </div>
        ) : null}
        {question.imageUrl ? (
          <QuestionImage
            url={question.imageUrl}
            align={question.imageAlign}
            width={question.imageWidth}
            caption={question.imageCaption}
            label={stripRichText(question.label)}
          />
        ) : null}
      </>
    ) : null;

  if (question.type === "SINGLE_CHOICE" || question.type === "YES_NO") {
    const options =
      question.type === "YES_NO"
        ? [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]
        : displayOptions(question, shuffleSeed);
    const allowOther = questionAllowsOther(question);
    const otherAnswer = isOtherAnswer(value) ? value : null;

    return (
      <fieldset className="question-field">
        <legend id={`${inputId}-legend`}>{label}</legend>
        {descriptionElement}
        <div
          className="choice-list"
          role="radiogroup"
          aria-labelledby={`${inputId}-legend`}
          aria-required={question.required ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
        >
          {options.map((option) => (
            <label className="choice-item" key={option.value}>
              <input
                type="radio"
                name={question.id}
                value={option.value}
                checked={value === option.value}
                onChange={() => onChange(question.id, option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))}
          {allowOther ? (
            <ChoiceOther
              kind="radio"
              name={question.id}
              inputId={inputId}
              checked={otherAnswer !== null}
              text={otherAnswer === null ? "" : otherAnswer.slice(OTHER_PREFIX.length)}
              invalid={Boolean(error)}
              onCheckedChange={() => onChange(question.id, makeOtherAnswer(""))}
              onTextChange={(text) => onChange(question.id, makeOtherAnswer(text))}
              onBlur={onBlur}
            />
          ) : null}
        </div>
        {errorElement}
      </fieldset>
    );
  }

  if (question.type === "DROPDOWN") {
    return (
      <div className="question-field">
        {hasLabel ? <label id={`${inputId}-label`} htmlFor={inputId}>{label}</label> : null}
        {descriptionElement}
        <PublicDropdown
          id={inputId}
          labelId={hasLabel ? `${inputId}-label` : undefined}
          fallbackLabel={hasLabel ? undefined : fallbackName}
          name={question.id}
          value={typeof value === "string" ? value : ""}
          options={displayOptions(question, shuffleSeed)}
          onChange={(next) => onChange(question.id, next)}
          onBlur={onBlur}
          required={question.required}
          invalid={Boolean(error)}
          describedBy={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
        />
        {errorElement}
      </div>
    );
  }

  if (question.type === "MULTIPLE_CHOICE") {
    const selected = Array.isArray(value) ? value : [];
    const allowOther = questionAllowsOther(question);
    const otherAnswer = selected.find(isOtherAnswer) ?? null;

    function toggleOption(optionValue: string) {
      const next = selected.includes(optionValue)
        ? selected.filter((item) => item !== optionValue)
        : [...selected, optionValue];
      onChange(question.id, next);
    }

    // Replace (or add/remove) the single Other entry, keeping other selections.
    function setOther(next: string | null) {
      const rest = selected.filter((item) => !isOtherAnswer(item));
      onChange(question.id, next === null ? rest : [...rest, next]);
    }

    return (
      <fieldset className="question-field">
        <legend id={`${inputId}-legend`}>{label}</legend>
        {descriptionElement}
        <div
          className="choice-list"
          role="group"
          aria-labelledby={`${inputId}-legend`}
          aria-required={question.required ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
        >
          {displayOptions(question, shuffleSeed).map((option) => (
            <label className="choice-item" key={option.value}>
              <input
                type="checkbox"
                value={option.value}
                checked={selected.includes(option.value)}
                onChange={() => toggleOption(option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))}
          {allowOther ? (
            <ChoiceOther
              kind="checkbox"
              name={question.id}
              inputId={inputId}
              checked={otherAnswer !== null}
              text={otherAnswer === null ? "" : otherAnswer.slice(OTHER_PREFIX.length)}
              invalid={Boolean(error)}
              onCheckedChange={(checked) => setOther(checked ? makeOtherAnswer("") : null)}
              onTextChange={(text) => setOther(makeOtherAnswer(text))}
              onBlur={onBlur}
            />
          ) : null}
        </div>
        {errorElement}
      </fieldset>
    );
  }

  if (question.type === "RATING") {
    const min = question.settings?.min ?? 1;
    const max = question.settings?.max ?? 5;
    const current = typeof value === "number" ? value : null;
    return (
      <fieldset className="question-field">
        <legend id={`${inputId}-legend`}>{label}</legend>
        {descriptionElement}
        <StarRating
          name={question.id}
          min={min}
          max={max}
          value={current}
          onChange={(n) => onChange(question.id, n)}
          labelledBy={`${inputId}-legend`}
          describedBy={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
          required={question.required}
          invalid={Boolean(error)}
        />
        {errorElement}
      </fieldset>
    );
  }
  if (question.type === "MULTIPLE_CHOICE_GRID" || question.type === "CHECKBOX_GRID") {
    return (
      <fieldset className="question-field">
        <legend id={`${inputId}-legend`}>{label}</legend>
        {descriptionElement}
        <GridQuestion
          question={question}
          value={value}
          onChange={onChange}
          describedBy={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
          invalid={Boolean(error)}
        />
        {errorElement}
      </fieldset>
    );
  }  if (question.type === "LONG_TEXT") {
    return (
      <div className="question-field">
        <label htmlFor={inputId}>{label}</label>
        {descriptionElement}
        <textarea
          id={inputId}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onInputChange(question.id, event)}
          onBlur={onBlur}
          aria-required={question.required ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
          rows={5}
          placeholder="Your answer..."
        />
        {errorElement}
      </div>
    );
  }

  // Linear scale
  if (question.type === "LINEAR_SCALE") {
    const min = question.settings?.min ?? 1;
    const max = question.settings?.max ?? 10;
    const minLabel = question.settings?.minLabel ?? "";
    const maxLabel = question.settings?.maxLabel ?? "";
    const current = typeof value === "number" ? value : null;
    const range = Array.from({ length: max - min + 1 }, (_, i) => min + i);

    return (
      <fieldset className="question-field">
        <legend id={`${inputId}-legend`}>{label}</legend>
        {descriptionElement}
        <div
          className="rating-list"
          role="radiogroup"
          aria-labelledby={`${inputId}-legend`}
          aria-required={question.required ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
        >
          {range.map((rating) => (
            <label className="rating-item" key={rating}>
              <input
                type="radio"
                name={question.id}
                value={rating}
                checked={current === rating}
                onChange={() => onChange(question.id, rating)}
              />
              <span>{rating}</span>
            </label>
          ))}
        </div>
        {(minLabel || maxLabel) ? (
          <div className="rating-labels">
            <span>{minLabel}</span>
            <span>{maxLabel}</span>
          </div>
        ) : null}
        {errorElement}
      </fieldset>
    );
  }

  // File upload
  if (question.type === "FILE_UPLOAD") {
    const maxSize = question.settings?.maxFileSizeMB ?? 5;
    const allowedTypes = question.settings?.allowedFileTypes ?? [];
    const uploadedUrl = typeof value === "string" && value.startsWith("http") ? value : "";

    return (
      <div className="question-field">
        <label htmlFor={inputId}>{label}</label>
        {descriptionElement}
        <div
          className="upload-dropzone"
          style={{
            cursor: uploading ? "default" : "pointer",
            opacity: uploading ? 0.7 : 1,
          }}
          onClick={() => { if (!uploading) document.getElementById(inputId)?.click(); }}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " " || e.key === "Spacebar") && !uploading) {
              e.preventDefault();
              document.getElementById(inputId)?.click();
            }
          }}
          role="button"
          tabIndex={0}
          aria-label={`Upload a file for: ${resolvedLabel}`}
          aria-describedby={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
        >
          <input
            id={inputId}
            type="file"
            accept={buildAccept(allowedTypes)}
            style={{ display: "none" }}
            disabled={uploading}
            aria-required={question.required ? true : undefined}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const problem = validateUploadFile(file, question.settings);
              if (problem) {
                setUploadError(problem);
                return;
              }
              void uploadFileToCloudinary(file);
            }}
          />
          {uploading ? (
            <div>
              <p style={{ margin: "0 0 10px", color: "var(--qivo-text-secondary)", fontWeight: 600 }}>
                Uploading… {uploadProgress > 0 ? `${uploadProgress}%` : ""}
              </p>
              <div className="upload-progress-track">
                <div
                  className="upload-progress-fill"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          ) : uploadedUrl ? (
            <div style={{ color: "#16a34a", fontWeight: 600 }}>
              {isImageUrl(uploadedUrl) ? (
                <img
                  src={uploadedUrl}
                  alt={`Uploaded file preview for: ${resolvedLabel}`}
                  style={{
                    maxWidth: "100%",
                    maxHeight: 180,
                    borderRadius: 8,
                    marginBottom: 8,
                    objectFit: "contain",
                  }}
                />
              ) : null}
              <p style={{ margin: 0 }}>
                ✓ File uploaded ·{" "}
                <a
                  href={uploadedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  style={{ color: "var(--qivo-primary)", textDecoration: "underline" }}
                >
                  view
                </a>
                <span className="upload-hint" style={{ display: "block", marginTop: 4 }}>
                  Click to replace
                </span>
              </p>
            </div>
          ) : (
            <>
              <p style={{ margin: "0 0 4px", color: "var(--qivo-text-secondary)", fontWeight: 600 }}>
                Click to upload a file
              </p>
              <p className="upload-hint" style={{ margin: 0 }}>
                Max {maxSize}MB
                {allowedTypes.length > 0 ? ` · ${allowedGroupLabels(allowedTypes).join(", ")}` : ""}
              </p>
            </>
          )}
        </div>
        {uploadError ? (
          <p className="submit-error" style={{ marginTop: 8 }}>{uploadError}</p>
        ) : null}
        {errorElement}
      </div>
    );
  }

  // Signature: draw on a canvas, Save -> upload the PNG to Cloudinary (reusing
  // the FILE_UPLOAD upload path), store the delivered URL as the answer.
  if (question.type === "SIGNATURE") {
    const uploadedUrl = typeof value === "string" && value.startsWith("http") ? value : "";

    return (
      <div className="question-field" role="group" aria-labelledby={`${inputId}-legend`}>
        {/* No native control owns the drawing surface, so the label is linked via
            aria-labelledby on the group (and the canvas keeps its own aria-label). */}
        <label id={`${inputId}-legend`}>{label}</label>
        {descriptionElement}
        {uploadedUrl ? (
          // Reuse the FILE_UPLOAD uploaded-state UI: thumbnail + view + re-sign.
          <div className="upload-dropzone">
            <div style={{ color: "#16a34a", fontWeight: 600 }}>
              {isImageUrl(uploadedUrl) ? (
                <img
                  src={uploadedUrl}
                  alt={`Saved signature for: ${resolvedLabel}`}
                  style={{
                    maxWidth: "100%",
                    maxHeight: 180,
                    borderRadius: 8,
                    marginBottom: 8,
                    objectFit: "contain",
                  }}
                />
              ) : null}
              <p style={{ margin: 0 }}>
                ✓ Signature saved ·{" "}
                <a
                  href={uploadedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "var(--qivo-primary)", textDecoration: "underline" }}
                >
                  view
                </a>
              </p>
              <button
                type="button"
                onClick={() => {
                  sigRef.current?.clear();
                  setSigEmpty(true);
                  onChange(question.id, null);
                }}
                style={{
                  marginTop: 8,
                  fontSize: "0.85rem",
                  color: "var(--qivo-primary)",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
              >
                Re-sign
              </button>
            </div>
          </div>
        ) : (
          <>
            <SignaturePad
              ref={sigRef}
              disabled={uploading}
              onChange={(empty) => setSigEmpty(empty)}
              ariaLabel={resolvedLabel}
            />
            {uploading ? (
              <div style={{ marginTop: 10 }}>
                <p style={{ margin: "0 0 10px", color: "var(--qivo-text-secondary)", fontWeight: 600 }}>
                  Uploading… {uploadProgress > 0 ? `${uploadProgress}%` : ""}
                </p>
                <div className="upload-progress-track">
                  <div
                    className="upload-progress-fill"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={sigEmpty || uploading}
                onClick={async () => {
                  const file = await sigRef.current?.toPngFile();
                  // Bypass maybeCompressImage — keep the PNG crisp (Finding #1).
                  if (file) await uploadFileToCloudinary(file, { skipCompression: true });
                }}
                style={{
                  marginTop: 10,
                  padding: "8px 16px",
                  borderRadius: 10,
                  border: "1px solid var(--qivo-input-border)",
                  background: sigEmpty ? "var(--qivo-surface)" : "var(--qivo-primary)",
                  color: sigEmpty ? "var(--qivo-text-muted)" : "#fff",
                  fontWeight: 600,
                  cursor: sigEmpty || uploading ? "default" : "pointer",
                }}
              >
                Save signature
              </button>
            )}
          </>
        )}
        {uploadError ? (
          <p className="submit-error" style={{ marginTop: 8 }}>{uploadError}</p>
        ) : null}
        {errorElement}
      </div>
    );
  }

  // Multi-entry: dynamic list of text inputs
  if (question.type === "MULTI_ENTRY") {
    // Mirrors MAX_MULTI_ENTRY_COUNT in apps/api/src/modules/forms/form.service.ts —
    // keep both in sync.
    const MAX_MULTI_ENTRY_COUNT = 50;
    const entries: string[] = Array.isArray(value)
      ? (value as string[])
      : [""];
    const atCap = entries.length >= MAX_MULTI_ENTRY_COUNT;

    function updateEntry(idx: number, text: string) {
      const next = [...entries];
      next[idx] = text;
      onChange(question.id, next);
    }

    function addEntry() {
      if (entries.length >= MAX_MULTI_ENTRY_COUNT) return;
      // Focus the newly added (now last) input after it renders.
      pendingFocusRef.current = entries.length;
      onChange(question.id, [...entries, ""]);
    }

    function removeEntry(idx: number) {
      const next = entries.filter((_, i) => i !== idx);
      // Move focus to a sensible neighbour: the previous entry, or the first if
      // the first was removed; the add button when no entries would remain.
      if (next.length === 0) {
        pendingFocusRef.current = "add";
      } else {
        pendingFocusRef.current = Math.max(0, idx - 1);
      }
      onChange(question.id, next.length > 0 ? next : [""]);
    }

    return (
      <div className="question-field" role="group" aria-labelledby={`${inputId}-legend`}>
        <label id={`${inputId}-legend`} htmlFor={`${inputId}-0`}>{label}</label>
        {descriptionElement}
        <div style={{ display: "grid", gap: 8 }}>
          {entries.map((entry, idx) => (
            <div
              key={idx}
              style={{ display: "flex", gap: 8, alignItems: "center" }}
            >
              <input
                ref={(el) => {
                  entryRefs.current[idx] = el;
                }}
                id={idx === 0 ? `${inputId}-0` : undefined}
                className="multi-entry-input"
                type="text"
                value={entry}
                onChange={(e) => updateEntry(idx, e.target.value)}
                onBlur={idx === entries.length - 1 ? onBlur : undefined}
                placeholder={`Entry ${idx + 1}`}
                aria-label={`${resolvedLabel} — entry ${idx + 1}`}
                aria-required={question.required && idx === 0 ? true : undefined}
                aria-invalid={error && idx === 0 ? true : undefined}
                aria-describedby={
                  [
                    description && idx === 0 ? descriptionId : null,
                    error && idx === 0 ? errorId : null,
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
              />
              {entries.length > 1 ? (
                <button
                  type="button"
                  className="multi-entry-remove"
                  onClick={() => removeEntry(idx)}
                  aria-label={`Remove entry ${idx + 1}`}
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {atCap ? (
          <p className="upload-hint" style={{ marginTop: 8 }}>
            Maximum {MAX_MULTI_ENTRY_COUNT} entries
          </p>
        ) : (
          <button
            ref={addButtonRef}
            type="button"
            className="multi-entry-add"
            onClick={addEntry}
            aria-label="Add another entry"
          >
            + Add another
          </button>
        )}
        {errorElement}
      </div>
    );
  }


  if (question.type === "TIME") {
    // Themed picker: shows "04:24 PM", stores "HH:MM" (24 hour). Named by its plain label.
    const legendId = `${inputId}-legend`;
    return (
      <fieldset className="question-field pf-time-field">
        <legend id={legendId}>{label}</legend>
        {descriptionElement}
        <TimePicker
          id={inputId}
          value={typeof value === "string" ? value : ""}
          onChange={(v) => onChange(question.id, v)}
          labelledBy={legendId}
          describedBy={
            [description ? descriptionId : null, error ? errorId : null]
              .filter(Boolean)
              .join(" ") || undefined
          }
          required={question.required}
          invalid={Boolean(error)}
          onClose={onBlur}
        />
        {errorElement}
      </fieldset>
    );
  }



  const inputType =
    question.type === "EMAIL" ? "email"
    : question.type === "NUMBER" ? "number"
    : question.type === "DATE" ? "date"
    : question.type === "URL" ? "url"
    : question.type === "PHONE" ? "tel"
    : "text";

  const placeholder =
    question.type === "EMAIL" ? "your@email.com"
    : question.type === "NUMBER" ? "Enter a number"
    : question.type === "URL" ? "https://example.com"
    : question.type === "PHONE" ? "+91 98765 43210"
    : question.type === "DATE" ? ""
    : "Your answer...";

  return (
    <div className="question-field">
      <label htmlFor={inputId}>{label}</label>
      {descriptionElement}
      <input
        id={inputId}
        type={inputType}
        value={typeof value === "string" || typeof value === "number" ? value : ""}
        onChange={(event) => onInputChange(question.id, event)}
        onBlur={onBlur}
        aria-required={question.required ? true : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          [description ? descriptionId : null, error ? errorId : null]
            .filter(Boolean)
            .join(" ") || undefined
        }
        placeholder={placeholder}
      />
      {errorElement}
    </div>
  );
}
