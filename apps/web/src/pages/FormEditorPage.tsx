import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  Fragment,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiRequestError } from "../lib/api";
import { PIPING_TOKEN_RE } from "../lib/piping";
import { buildEditorThemeVars, readableTextOn } from "../lib/editorTheme";
import { computeToolbarTop, createLeaveDelay, insertAfterId, moveItem, shouldCollapseOnPointerDown } from "../lib/editorSelection";
import {
  applySectionOrder,
  dropTargetIndex,
  moveSection,
  orderQuestionsBySections,
  questionsWithLaterConditions,
  sectionMoveAnnouncement,
  sectionsWithBackwardJumps,
} from "../lib/sectionOrder";
import { uploadEditorImage, validateImageFile } from "../lib/upload";
import WebhooksTabPanel from "../components/WebhooksTabPanel";
import { ManualPaymentCell, ManualPaymentSummaryBar } from "../components/ManualPaymentReview";
import {
  getManualPayment,
  isValidPayeeName,
  isValidUpiId,
  paiseToRupeesInput,
  rupeesToPaise,
} from "../lib/manualUpi";
import { useManualPaymentReview } from "../lib/useManualPaymentReview";
import { answerableQuestions, displayNumber, isAnswerable } from "../lib/questionKinds";
import PopoverMenu, { type PopoverMenuItem } from "../components/PopoverMenu";
import Logo from "../components/Logo";
import QuestionTypeSelect from "../components/QuestionTypeSelect";
import { GridEditor } from "../components/GridEditor";
import { IMAGE_SIZES } from "../components/QuestionImage";
import { BlockGalleryEditor } from "../components/BlockGalleryEditor";
import { getBlockImages, type BlockImage } from "../lib/blockImages";
import Modal from "../components/Modal";
import Select from "../components/Select";
import FontPicker from "../components/FontPicker";
import ColorPicker from "../components/ColorPicker";
import { InvitePeople } from "../components/InvitePeople";
import { defaultSettingsFor, isGridType } from "../lib/questionTypes";
import ChoiceOptionsEditor from "../components/ChoiceOptionsEditor";
import DateTimePicker from "../components/DateTimePicker";
import { useToast } from "../components/Toast";
import { useEntitlements, featureAllowed, featureMessage } from "../lib/entitlements";
import LockedHint from "../components/LockedHint";
import PlanBanner from "../components/PlanBanner";
import { usePlanErrorHandler } from "../components/PlanLimitDialog";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import RichTextField from "../components/richtext/RichTextField";
import { prefetchRichTextCore } from "../components/richtext/loadCore";
import { stripRichText } from "../lib/richText";
import { questionNumber, questionOptionLabel } from "../lib/questionLabels";
import { useAutoGrow } from "../lib/useAutoGrow";
import {
  MAX_CONDITION_RULES,
  choiceOptionsOf,
  defaultMatch,
  isChoiceController,
  normalizeConditions,
  ruleIssue,
  summarizeConditions,
  summarizeRule,
} from "../lib/conditions";
import { useKeyboardSafeEditor } from "../lib/useKeyboardSafeEditor";
import LimitCounter from "../components/LimitCounter";
import LuckyDrawDialog from "../components/LuckyDrawDialog";
import { FORM_DESCRIPTION_MAX, QUESTION_DESCRIPTION_MAX, QUESTION_LABEL_MAX, SECTIONS_PER_FORM_MAX, TEXT_BLOCK_DESCRIPTION_MAX } from "../lib/limits";
import { flushBatch, type FailedSave } from "../lib/autosaveQueue";
import { describeSaveError } from "../lib/friendlyErrors";
import {
  describeIssue,
  validateHeader,
  validateQuestion,
  type FieldIssue,
} from "../lib/editorValidation";
import {
  clearUnsaved,
  draftKey,
  findRestorable,
  questionFingerprint,
  readCheckpoints,
  writeCheckpoint,
  type Checkpoint,
  type DraftLabel,
} from "../lib/editorDraft";
import RichText from "../components/RichText";
import {
  ClipboardCheckIcon,
  DuplicateIcon,
  EyeIcon,
  GripIcon,
  HomeIcon,
  ImageIcon,
  ImagePlusIcon,
  RedoIcon,
  SaveIcon,
  UndoIcon,
  KebabIcon,
  InviteIcon,
  LinkIcon,
  LockIcon,
  UnlockIcon,
  PlusIcon,
  QuestionTypeIcon,
  SectionIcon,
  TextBlockIcon,
  TrashIcon,
} from "../components/questionIcons";
import {
  DEFAULT_ACCENT,
  ensureFontLoaded,
  resolveTheme,
} from "../lib/theme";
import {
  JUMP_TARGET_SUBMIT,
  type FormRecord,
  type Question,
  type QuestionType,
  type ConditionGroup,
  type ConditionGroupRule,
  type SectionJumpRule,
  type ManualPaymentStatus,
} from "../types";

// ─── Types ───────────────────────────────────────────────────────────────────

type MemberRecord = {
  id: string;
  role: string;
  user: { id: string; name: string; email: string };
};

type VersionRecord = {
  id: string;
  versionNumber: number;
  title: string;
  createdBy: string;
  createdAt: string;
  publishedAt: string | null;
};

type HistoryEntry = {
  questions: Question[];
  /** Section ids in order, present when the step moved sections. */
  sectionOrder?: string[];
};

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  SHORT_TEXT: "Short answer",
  LONG_TEXT: "Paragraph",
  EMAIL: "Email",
  NUMBER: "Number",
  DATE: "Date",
  SINGLE_CHOICE: "Single choice",
  MULTIPLE_CHOICE: "Checkboxes",
  DROPDOWN: "Dropdown",
  RATING: "Rating",
  YES_NO: "Yes / No",
  PHONE: "Phone number",
  URL: "URL",
  FILE_UPLOAD: "File upload",
  SIGNATURE: "Signature",
  LINEAR_SCALE: "Linear scale",
  MULTI_ENTRY: "Multi-Entry",
  TIME: "Time",
  MULTIPLE_CHOICE_GRID: "Multiple choice grid",
  CHECKBOX_GRID: "Checkbox grid",
  TEXT_BLOCK: "Title and description",
  IMAGE_BLOCK: "Image",
};

/** Questions created this session: their optional Description row starts open. */
const freshQuestionIds = new Set<string>();
const LOGIC_OPERATOR_OPTIONS = [
  { value: "equals", label: "equals" },
  { value: "not_equals", label: "not equals" },
  { value: "contains", label: "contains" },
  { value: "not_empty", label: "is answered" },
];

const CHOICE_TYPES = new Set<QuestionType>(["SINGLE_CHOICE", "MULTIPLE_CHOICE", "DROPDOWN"]);
const RATING_TYPES = new Set<QuestionType>(["RATING", "LINEAR_SCALE"]);
const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";

// Convert a datetime-local value (local wall-clock, no timezone) into a full
// ISO instant (…Z) the backend's z.string().datetime() accepts. Empty or
// invalid input becomes null.
function toIsoInstant(local: string): string | null {
  if (!local) return null;
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Convert a stored ISO instant back into the YYYY-MM-DDTHH:mm shape a
// datetime-local input expects, in the viewer's local timezone. Empty or
// invalid input becomes "".
function toDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function FormEditorPage({ userId = "" }: { userId?: string } = {}) {
  const { formId } = useParams<{ formId: string }>();
  const navigate = useNavigate();

  const [form, setForm] = useState<FormRecord | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  // Sections (id + title + jumpRules), ordered. Derived from the form schema on
  // load. jumpRules round-trip so a save never silently wipes them.
  const [sections, setSections] = useState<
    Array<{ id: string; title: string; jumpRules?: SectionJumpRule[] }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Transient confirmations go to the toast region (visible wherever the user is
  // working), not to a banner pinned at the top of the page.
  const toast = useToast();
  const setMessage = useCallback((text: string) => { if (text) toast.show(text); }, [toast]);

  // ─── Plan entitlements (workspace-scoped once the form is loaded) ──────────
  const entitlements = useEntitlements(form?.workspaceId, { enabled: Boolean(form?.workspaceId) });
  const { handlePlanError, dialog: planLimitDialog } = usePlanErrorHandler();
  // The banner is for workspace OWNER/ADMINs; /api/workspaces carries my role.
  const [myWorkspaceRole, setMyWorkspaceRole] = useState("");
  useEffect(() => {
    if (!form?.workspaceId) return;
    let cancelled = false;
    api
      .get<{ workspaces: Array<{ id: string; role: string }> }>("/api/workspaces")
      .then((data) => {
        if (cancelled) return;
        setMyWorkspaceRole(data.workspaces.find((w) => w.id === form.workspaceId)?.role ?? "");
      })
      .catch(() => { /* non-critical */ });
    return () => { cancelled = true; };
  }, [form?.workspaceId]);

  const publishLocked = entitlements.data ? !featureAllowed(entitlements.data.features.publishForm) : false;
  const publishLockMessage = featureMessage(entitlements.data?.features.publishForm) ?? "";
  const manualUpiLocked = entitlements.data ? !featureAllowed(entitlements.data.features.manualUpi) : false;
  const manualUpiLockMessage = featureMessage(entitlements.data?.features.manualUpi) ?? "";

  // Autosave
  type SaveStatus = "idle" | "saving" | "saved" | "error" | "offline";
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Pending saves keyed by questionId so edits to different questions within
  // the debounce window are all flushed (previously a single slot dropped all
  // but the last-edited question's changes).
  const pendingSaves = useRef<Map<string, Question>>(new Map());
  // Questions the server (or the pre-send limit check) rejected. They are kept in local state,
  // never re-sent automatically (that would loop), and shown with their reason until edited or retried.
  const failedSaves = useRef<Map<string, FailedSave>>(new Map());
  const [failedMessages, setFailedMessages] = useState<Map<string, string>>(new Map());
  const [saveFailure, setSaveFailure] = useState("");
  const saveFailureRef = useRef("");
  function updateSaveFailure(message: string) {
    saveFailureRef.current = message;
    setSaveFailure(message);
  }
  // Newest in-memory state for callbacks that outlive a render (flushes, draft writes, unload guard).
  const latest = useRef<{ form: FormRecord | null; questions: Question[]; sections: Array<{ id: string; title: string; jumpRules?: SectionJumpRule[] }> }>({ form: null, questions: [], sections: [] });
  const loadedRef = useRef(false);
  const draftStorageKey = draftKey(userId, formId ?? "");
  // A local draft newer than the server copy (offered for restore after a reload).
  const [restorable, setRestorable] = useState<Checkpoint | null>(null);

  // Undo history (local state only, not persisted). Lengths are mirrored into
  // state so the Undo/Redo buttons' disabled state re-renders correctly.
  const history = useRef<HistoryEntry[]>([]);
  const [undoDepth, setUndoDepth] = useState(0);
  const [redoDepth, setRedoDepth] = useState(0);

  // Settings
  const [collectEmail, setCollectEmail] = useState(false);
  const [allowMultipleResponses, setAllowMultipleResponses] = useState(true);
  const [allowPartialSave, setAllowPartialSave] = useState(false);
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState("");
  const [scheduledPublishAt, setScheduledPublishAt] = useState("");
  const [scheduledCloseAt, setScheduledCloseAt] = useState("");
  const [quizMode, setQuizMode] = useState(false);
  const [showScore, setShowScore] = useState(false);
  const [responseNotification, setResponseNotification] = useState<"off" | "immediate" | "daily">("off");
  const [sendConfirmationEmail, setSendConfirmationEmail] = useState(false);
  const [responseEditing, setResponseEditing] = useState<"disabled" | "timed" | "until_close">("disabled");
  const [responseEditMinutes, setResponseEditMinutes] = useState(15);
  const [paymentEnabled, setPaymentEnabled] = useState(false);
  // Server-derived boolean: is this form's workspace allowed to use Razorpay?
  // Fail closed until the form has loaded. `paymentWasEnabled` = legacy form
  // saved with payments ON in a workspace that is no longer allowed.
  const [paymentsAllowed, setPaymentsAllowed] = useState(false);
  const [paymentWasEnabled, setPaymentWasEnabled] = useState(false);
  // "fixed" = owner sets one amount; "respondent" = payer enters the amount.
  const [paymentMode, setPaymentMode] = useState<"fixed" | "respondent">(
    "fixed",
  );
  // Rupee text inputs; converted to/from paise at load/save.
  const [paymentAmountRupees, setPaymentAmountRupees] = useState("");
  // Respondent-mode optional bounds (rupees, as typed).
  const [paymentMinRupees, setPaymentMinRupees] = useState("");
  const [paymentMaxRupees, setPaymentMaxRupees] = useState("");
  const [paymentDescription, setPaymentDescription] = useState("");
  // Response capacity ("seats left"). Off by default; limit kept as text so an
  // empty field during editing doesn't fight the number input.
  const [capacityEnabled, setCapacityEnabled] = useState(false);
  const [capacityLimit, setCapacityLimit] = useState("");
  // Manual UPI payment (no gateway). Mutually exclusive with Razorpay above.
  const [manualUpiEnabled, setManualUpiEnabled] = useState(false);
  const [upiId, setUpiId] = useState("");
  const [payeeName, setPayeeName] = useState("");
  const [upiAmountRupees, setUpiAmountRupees] = useState("");
  const [upiInstructions, setUpiInstructions] = useState("");
  const [upiRequireScreenshot, setUpiRequireScreenshot] = useState(true);
  const [paymentTurnedOffNote, setPaymentTurnedOffNote] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Appearance (per-form theme). "" means inherit / default.
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [accentColor, setAccentColor] = useState("");
  const [backgroundColor, setBackgroundColor] = useState("");
  const [fontFamily, setFontFamily] = useState("");
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverError, setCoverError] = useState("");
  // Live Appearance values -> CSS vars scoped to the Builder canvas.
  const editorThemeVars = useMemo(
    () => buildEditorThemeVars({ accent: accentColor, background: backgroundColor, fontFamily }),
    [accentColor, backgroundColor, fontFamily],
  );
  useEffect(() => {
    ensureFontLoaded(fontFamily || undefined);
  }, [fontFamily]);
  // Per-question image upload (one shared hidden file input).
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const imageTargetId = useRef<string | null>(null);
  const [imageUpload, setImageUpload] = useState<{ id: string; percent: number } | null>(null);
  const [imageError, setImageError] = useState<{ id: string; message: string } | null>(null);

  // Approval workflow
  const [showReviewPanel, setShowReviewPanel] = useState(false);
  const [reviewers, setReviewers] = useState<MemberRecord[]>([]);
  const [selectedReviewer, setSelectedReviewer] = useState("");
  const [reviewMessage, setReviewMessage] = useState("");
  const [submittingForReview, setSubmittingForReview] = useState(false);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewing, setReviewing] = useState(false);

  // Drag state
  const dragIndex = useRef<number | null>(null);
  // Screen-reader announcement for keyboard reordering, and the section whose
  // skip-logic editor should open (nonce bumps re-trigger the same section).
  const [reorderNote, setReorderNote] = useState("");
  const [jumpSignal, setJumpSignal] = useState<{ sectionId: string; nonce: number } | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  // Section drag: index being dragged, where the drop line shows, and the dragged id.
  const sectionDragFrom = useRef<number | null>(null);
  const [sectionDrop, setSectionDrop] = useState<{ index: number; after: boolean } | null>(null);
  const [draggingSectionId, setDraggingSectionId] = useState<string | null>(null);

  // Active question (for progressive disclosure)
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);

  // Question under the pointer (floating buttons follow it while nothing is selected)
  const [hoveredQuestionId, setHoveredQuestionId] = useState<string | null>(null);
  const [toolbarTop, setToolbarTop] = useState(0);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [showPublished, setShowPublished] = useState(false);
  // The toolbar stays on the last hovered card while the pointer is anywhere in
  // the builder area (cards, gaps, toolbar); it resets ~150ms after leaving it.
  const toolbarLeave = useMemo(() => createLeaveDelay(() => setHoveredQuestionId(null), 150), []);
  useEffect(() => () => toolbarLeave.cancel(), [toolbarLeave]);
  // Newly inserted card to scroll into view once it has rendered.
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
  const [pendingSectionScroll, setPendingSectionScroll] = useState<string | null>(null);

  // Inline description editing (real-time: state updates per keystroke, saved debounced)
  const [editingDesc, setEditingDesc] = useState(false);
  const descTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const descBeforeEdit = useRef("");
  const descLastSaved = useRef("");
  const descDirty = useRef(false);

  // Inline title editing
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  // Workspace tabs
  type EditorTab = "builder" | "responses" | "settings" | "appearance" | "webhooks";
  const [activeTab, setActiveTab] = useState<EditorTab>("builder");

  // ─── Load ──────────────────────────────────────────────────────────────────

  // Fetch form/questions/sections and settings/theme into state. Does NOT touch
  // the initial `loading` flag so it can be reused for in-place refreshes.
  async function reloadEditorData() {
    if (!formId) return;
    // Local edits that have not reached the server are re-applied on top of the fresh copy,
    // so a reload (e.g. after deleting a section) can never drop them.
    const unsaved = new Map<string, Question>();
    for (const q of pendingSaves.current.values()) unsaved.set(q.id, q);
    for (const f of failedSaves.current.values()) unsaved.set(f.question.id, latest.current.questions.find((q) => q.id === f.question.id) ?? f.question);
    const [formData, questionsData] = await Promise.all([
      api.get<{ form: FormRecord }>(`/api/forms/${formId}`),
      api.get<{ questions: Question[] }>(`/api/forms/${formId}/questions`),
    ]);
    setForm(formData.form);
    setQuestions(questionsData.questions.map((q) => unsaved.get(q.id) ?? q));
    const schema = formData.form.schema;
    setSections(
      (schema.sections ?? []).map((s) => ({
        id: s.id,
        title: s.title,
        ...(s.jumpRules ? { jumpRules: s.jumpRules } : {}),
      })),
    );
    setCollectEmail(schema.settings?.collectEmail ?? false);
    setAllowMultipleResponses(schema.settings?.allowMultipleResponses ?? true);
    setAllowPartialSave(schema.settings?.allowPartialSave ?? false);
    setShuffleQuestions(schema.settings?.shuffleQuestions ?? false);
    setConfirmationMessage(schema.confirmationMessage ?? "");
    setScheduledPublishAt(toDatetimeLocal(schema.settings?.scheduledPublishAt));
    setScheduledCloseAt(toDatetimeLocal(schema.settings?.scheduledCloseAt));
    setQuizMode(schema.settings?.quizMode ?? false);
    setShowScore(schema.settings?.showScore ?? false);
    setResponseNotification(schema.settings?.responseNotification ?? "off");
    setSendConfirmationEmail(schema.settings?.sendConfirmationEmail ?? false);
    setResponseEditing(schema.settings?.responseEditing ?? "disabled");
    setResponseEditMinutes(schema.settings?.responseEditMinutes ?? 15);
    const payment = schema.settings?.payment;
    const allowed = formData.form.paymentsAllowed === true;
    setPaymentsAllowed(allowed);
    setPaymentWasEnabled(payment?.enabled === true && !allowed);
    setPaymentEnabled(allowed && (payment?.enabled ?? false));
    // Missing mode => fixed (back-compat).
    const mode = payment?.mode ?? "fixed";
    setPaymentMode(mode);
    setPaymentAmountRupees(
      payment && "amount" in payment && typeof payment.amount === "number"
        ? String(payment.amount / 100)
        : "",
    );
    setPaymentMinRupees(
      payment && "minAmount" in payment && typeof payment.minAmount === "number"
        ? String(payment.minAmount / 100)
        : "",
    );
    setPaymentMaxRupees(
      payment && "maxAmount" in payment && typeof payment.maxAmount === "number"
        ? String(payment.maxAmount / 100)
        : "",
    );
    setPaymentDescription(payment?.description ?? "");
    const manualUpi = schema.settings?.manualUpi;
    setManualUpiEnabled(manualUpi?.enabled === true);
    setUpiId(manualUpi?.upiId ?? "");
    setPayeeName(manualUpi?.payeeName ?? "");
    setUpiAmountRupees(
      typeof manualUpi?.amount === "number" ? paiseToRupeesInput(manualUpi.amount) : "",
    );
    setUpiInstructions(manualUpi?.instructions ?? "");
    setUpiRequireScreenshot(manualUpi?.requireScreenshot !== false);
    setPaymentTurnedOffNote(false);
    const capacity = schema.settings?.capacity;
    setCapacityEnabled(capacity?.enabled ?? false);
    setCapacityLimit(
      capacity && typeof capacity.limit === "number"
        ? String(capacity.limit)
        : "",
    );
    const theme = schema.settings?.theme;
    setCoverImageUrl(theme?.coverImageUrl ?? "");
    setAccentColor(theme?.accentColor ?? "");
    setBackgroundColor(theme?.backgroundColor ?? "");
    setFontFamily(theme?.fontFamily ?? "");
    return { form: formData.form, questions: questionsData.questions };
  }

  useEffect(() => {
    latest.current = { form, questions, sections };
  });

  useEffect(() => {
    async function loadEditor() {
      if (!formId) { setError("A form ID is missing."); setLoading(false); return; }
      try {
        const loaded = await reloadEditorData();
        if (loaded) {
          loadedRef.current = true;
          const serverSections = (loaded.form.schema.sections ?? []).map((s) => ({ id: s.id, title: s.title, ...(s.jumpRules ? { jumpRules: s.jumpRules } : {}) }));
          setRestorable(
            findRestorable(readCheckpoints(draftStorageKey), {
              updatedAt: loaded.form.updatedAt,
              payload: { title: loaded.form.title, description: loaded.form.description ?? "", questions: loaded.questions, sections: serverSections },
            }),
          );
        }
      } catch (err) {
        setError(err instanceof ApiRequestError ? err.message : "Unable to load editor.");
      } finally {
        setLoading(false);
      }
    }
    void loadEditor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formId]);

  // ─── Undo / Redo ────────────────────────────────────────────────────────────

  const redoStack = useRef<HistoryEntry[]>([]);
  const lastHistoryPush = useRef<number>(0);

  function syncHistoryDepth() {
    setUndoDepth(history.current.length);
    setRedoDepth(redoStack.current.length);
  }

  function pushHistory(current: Question[]) {
    // Don't push if less than 500ms since last push (debounce for rapid typing)
    // The React Compiler lint analyses this component now that the marker-textarea hook is gone; these handlers only run from events.
    // eslint-disable-next-line react-hooks/purity
    const now = Date.now();
    if (now - lastHistoryPush.current < 500 && history.current.length > 0) {
      // Update the latest entry instead
      history.current[history.current.length - 1] = { questions: current };
      return;
    }
    lastHistoryPush.current = now;
    history.current = [...history.current.slice(-29), { questions: current }];
    // Clear redo stack when a new action is performed
    redoStack.current = [];
    syncHistoryDepth();
  }

  function undo() {
    if (history.current.length === 0) return;
    const prev = history.current.pop();
    if (prev) {
      // Push current state to redo, restore previous, and persist the restore
      // so the server doesn't drift from the reverted local state.
      redoStack.current.push(prev.sectionOrder ? { questions, sectionOrder: sections.map((s) => s.id) } : { questions });
      restoreEntry(prev);
      syncHistoryDepth();
    }
  }

  function redo() {
    if (redoStack.current.length === 0) return;
    const next = redoStack.current.pop();
    if (next) {
      // Push current state to undo
      history.current.push(next.sectionOrder ? { questions, sectionOrder: sections.map((s) => s.id) } : { questions });
      restoreEntry(next);
      syncHistoryDepth();
    }
  }

  // Apply an undo/redo entry. A section step also restores the section order (and the
  // question grouping that follows it) on the server.
  function restoreEntry(entry: HistoryEntry) {
    if (entry.sectionOrder) {
      const nextSections = applySectionOrder(sections, entry.sectionOrder);
      setSections(nextSections);
      setQuestions(orderQuestionsBySections(entry.questions, nextSections));
      void persistSectionOrder(nextSections);
    } else {
      setQuestions(entry.questions);
    }
    persistQuestionSet(entry.questions);
  }

  // After an undo/redo, push each changed question to the server so the DB
  // matches the restored local state (autosave only fires on direct edits).
  function persistQuestionSet(restored: Question[]) {
    if (!formId) return;
    for (const q of restored) {
      pendingSaves.current.set(q.id, q);
    }
    scheduleAutosaveFlush();
  }

  // Keyboard shortcuts. The handler closes over lots of frequently-changing
  // state (questions, activeQuestionId, undo/redo). To avoid re-binding the
  // window listener on every render (the old code had no dep array), we keep the
  // latest handler in a ref and register the listener exactly once.
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const currentKeyHandler = (e: KeyboardEvent) => {
    const isCtrl = e.ctrlKey || e.metaKey;
    // The rich text editor (contenteditable) owns Ctrl+Z/Y, Tab and Delete while the caret is in it.
    const inRichText = Boolean((e.target as HTMLElement | null)?.closest?.("[role='textbox']"));

    // Ctrl+Z/Y for undo/redo
    if (isCtrl && !inRichText) {
      if (e.key === "z" && !e.shiftKey) { e.preventDefault(); undo(); return; }
      if (e.key === "z" && e.shiftKey) { e.preventDefault(); redo(); return; }
      if (e.key === "y") { e.preventDefault(); redo(); return; }
    }

    // Tab / Shift+Tab to navigate between cards (only when not in an input)
    if (e.key === "Tab" && activeQuestionId) {
      const target = e.target as HTMLElement;
      const isInInput = inRichText || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
      if (!isInInput) {
        e.preventDefault();
        const currentIdx = questions.findIndex((q) => q.id === activeQuestionId);
        if (e.shiftKey) {
          if (currentIdx > 0) setActiveQuestionId(questions[currentIdx - 1].id);
        } else {
          if (currentIdx < questions.length - 1) setActiveQuestionId(questions[currentIdx + 1].id);
        }
      }
    }

    // Escape collapses the open question (unless a dialog owns the key)
    if (e.key === "Escape" && activeQuestionId && !(e.target as HTMLElement).closest?.("[role='dialog'], [role='listbox']")) {
      setActiveQuestionId(null);
    }

    // Delete key to remove active card (only when not in input)
    if (e.key === "Delete" && activeQuestionId) {
      const target = e.target as HTMLElement;
      const isInInput = inRichText || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
      if (!isInInput) {
        e.preventDefault();
        if (confirm("Delete this question?")) {
          // eslint-disable-next-line react-hooks/immutability
          void deleteEditorQuestion(activeQuestionId);
        }
      }
    }
  };

  // Keep the ref pointing at the latest handler (updated in an effect, not
  // during render), then bind the window listener exactly once.
  useEffect(() => {
    keyHandlerRef.current = currentKeyHandler;
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // Collapse the open question when the pointer goes down outside it. Clicks
  // inside cards, popovers/dialogs, the floating buttons and the top bar are
  // ignored (see shouldCollapseOnPointerDown).
  useEffect(() => {
    if (!activeQuestionId) return;
    const onPointerDown = (e: PointerEvent) => {
      if (shouldCollapseOnPointerDown(e.target)) setActiveQuestionId(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [activeQuestionId]);

  // Keep the floating add buttons beside the selected card (else the hovered
  // card, else pinned near the top of the viewport).
  useEffect(() => {
    const canvas = canvasRef.current;
    const toolbar = toolbarRef.current;
    if (!canvas || !toolbar) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const followId = activeQuestionId ?? hoveredQuestionId;
      const card = followId
        ? canvas.querySelector<HTMLElement>(`[data-question-id="${CSS.escape(followId)}"]`)
        : null;
      const canvasRect = canvas.getBoundingClientRect();
      const cardRect = card?.getBoundingClientRect();
      const next = computeToolbarTop({
        anchorTop: cardRect ? cardRect.top - canvasRect.top : null,
        anchorHeight: cardRect?.height ?? 0,
        canvasViewportTop: canvasRect.top,
        canvasHeight: canvasRect.height,
        toolbarHeight: toolbar.offsetHeight,
        stickyOffset: 80,
      });
      setToolbarTop((prev) => (prev === next ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    observer?.observe(canvas);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [activeQuestionId, hoveredQuestionId, questions.length, sections.length, loading, activeTab]);

  // Phones: open card just below the sticky header; focused field stays above the keyboard.
  const keyboardHeight = useKeyboardSafeEditor(activeQuestionId, canvasRef);

  // Scroll a freshly inserted question/section into view.
  useEffect(() => {
    const id = pendingScrollId ?? pendingSectionScroll;
    if (!id) return;
    const selector = pendingScrollId ? `[data-question-id="${CSS.escape(id)}"]` : `[data-section-id="${CSS.escape(id)}"]`;
    const el = canvasRef.current?.querySelector<HTMLElement>(selector);
    if (!el) return;
    // Phones: the active-card effect (useKeyboardSafeEditor) positions new questions below the header.
    const narrow = typeof window.matchMedia === "function" && window.matchMedia("(max-width: 768px)").matches;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!(narrow && pendingScrollId)) el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    // Brief highlight ring (CSS handles prefers-reduced-motion) so the new block is easy to spot.
    el.classList.add("just-added");
    window.setTimeout(() => el.classList.remove("just-added"), 1200);
    setPendingScrollId(null);
    setPendingSectionScroll(null);
  }, [pendingScrollId, pendingSectionScroll, questions, sections]);

  // ─── Form description (inline, real-time) ─────────────────────────────────

  async function saveDescription(value: string): Promise<boolean> {
    if (!formId) return true;
    const trimmed = value.trim();
    const tooLong = validateHeader({ description: trimmed })[0];
    if (tooLong) {
      // Never send what the API will reject; keep the text and the draft.
      setSaveStatus("error");
      updateSaveFailure(tooLong.message);
      descDirty.current = true;
      writeDraftCheckpoint("Unsaved changes");
      return false;
    }
    setSaveStatus("saving");
    try {
      const data = await api.patch<{ form: FormRecord }>(`/api/forms/${formId}`, {
        description: trimmed ? trimmed : null,
      });
      descLastSaved.current = value;
      if (!descTimer.current) descDirty.current = false;
      setForm((current) => (current ? { ...current, updatedAt: data.form.updatedAt } : current));
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus((s) => (s === "saved" ? "idle" : s)), 3000);
      if (failedSaves.current.size === 0) updateSaveFailure("");
      writeDraftCheckpoint("Last saved");
      if (!hasUnsaved()) clearUnsaved(draftStorageKey);
      return true;
    } catch (err) {
      const message = describeSaveError(err, { subject: "The form description" });
      setError(message);
      updateSaveFailure(message);
      setSaveStatus(err instanceof ApiRequestError ? "error" : "offline");
      descDirty.current = true;
      writeDraftCheckpoint("Unsaved changes");
      return false;
    }
  }

  function changeDescription(value: string) {
    setForm((current) => (current ? { ...current, description: value } : current));
    descDirty.current = true;
    if (descTimer.current) clearTimeout(descTimer.current);
    descTimer.current = setTimeout(() => {
      descTimer.current = null;
      void saveDescription(value);
    }, 800);
  }

  function startEditingDescription() {
    descBeforeEdit.current = form?.description ?? "";
    descLastSaved.current = descBeforeEdit.current;
    setEditingDesc(true);
  }

  // Blur commits: flush any pending debounce immediately.
  function commitDescription() {
    if (descTimer.current) { clearTimeout(descTimer.current); descTimer.current = null; }
    const value = form?.description ?? "";
    if (value !== descLastSaved.current) void saveDescription(value);
    else descDirty.current = false;
    setEditingDesc(false);
  }

  // Escape cancels: restore the pre-edit text (and re-save it if a debounced save already went out).
  function cancelDescription() {
    if (descTimer.current) { clearTimeout(descTimer.current); descTimer.current = null; }
    const before = descBeforeEdit.current;
    setForm((current) => (current ? { ...current, description: before } : current));
    if (before !== descLastSaved.current) void saveDescription(before);
    else descDirty.current = false;
    setEditingDesc(false);
  }

  // Warm the rich text engine in idle time so the first tap on a field is instant.
  useEffect(() => {
    prefetchRichTextCore();
  }, []);

  // ─── Question mutations ───────────────────────────────────────────────────

  function updateQuestionLocal(questionId: string, patch: Partial<Question>) {
    // Push current state to history before modifying
    pushHistory(questions);
    // Editing a rejected question clears its error; the next flush validates it again.
    if (failedSaves.current.delete(questionId)) {
      setFailedMessages(new Map(Array.from(failedSaves.current, ([id, f]) => [id, f.message])));
      if (failedSaves.current.size === 0) updateSaveFailure("");
    }
    setQuestions((current) => {
      const updated = current.map((q) => (q.id === questionId ? { ...q, ...patch } : q));
      // Queue this question for autosave (keyed, so concurrent edits to
      // different questions are all saved rather than overwriting each other).
      const question = updated.find((q) => q.id === questionId);
      if (question) {
        pendingSaves.current.set(questionId, question);
        scheduleAutosaveFlush();
      }
      return updated;
    });
  }

  function scheduleAutosaveFlush() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      void flushAutosaves();
    }, 1500);
  }

  // Flushes run one after another so "Save now" waits for a save already in flight.
  const flushChain = useRef<Promise<void>>(Promise.resolve());
  function flushAutosaves(): Promise<void> {
    const run = flushChain.current.then(flushAutosavesOnce);
    flushChain.current = run.catch(() => undefined);
    return run;
  }

  async function flushAutosavesOnce() {
    if (!formId || pendingSaves.current.size === 0) return;

    // Snapshot and clear the queue so edits made during the flush are batched
    // into the next flush rather than lost.
    const batch = Array.from(pendingSaves.current.values());
    pendingSaves.current.clear();

    setSaveStatus("saving");
    const result = await flushBatch(batch, {
      validate: (question) => {
        const issue = validateQuestion(question)[0];
        return issue ? describeIssue(latest.current.questions, issue) : null;
      },
      describe: (err, question) => describeSaveError(err, { questions: latest.current.questions, questionId: question.id }),
      save: async (question) => {
        const data = await api.patch<{ form?: { updatedAt?: string } }>(`/api/forms/${formId}/questions/${question.id}`, {
          label: question.label,
          type: question.type,
          description: question.description,
          required: question.required,
          options: question.options,
          settings: question.settings,
          conditions: question.conditions,
          conditionGroup: question.conditionGroup,
          // null deletes the stored key on the server (image removed).
          imageUrl: question.imageUrl ?? null,
          imageCaption: question.imageUrl ? (question.imageCaption || null) : null,
          ...(question.imageUrl && question.imageAlign ? { imageAlign: question.imageAlign } : {}),
          imageWidth: question.imageUrl ? (question.imageWidth ?? null) : null,
        });
        const updatedAt = data?.form?.updatedAt;
        if (updatedAt) setForm((cur) => (cur ? { ...cur, updatedAt } : cur));
      },
    });

    // A question edited again while this flush ran is already back in pendingSaves with newer
    // text: that newer copy wins, so only record failures for questions not re-queued.
    const nextFailures = new Map(failedSaves.current);
    for (const id of result.saved) nextFailures.delete(id);
    for (const [id, f] of result.failed) {
      if (pendingSaves.current.has(id)) continue;
      nextFailures.set(id, f);
    }
    failedSaves.current = nextFailures;
    setFailedMessages(new Map(Array.from(nextFailures, ([id, f]) => [id, f.message])));

    // Network failure: keep these queued; they are sent when the connection returns.
    for (const q of result.requeue) if (!pendingSaves.current.has(q.id)) pendingSaves.current.set(q.id, q);

    if (result.requeue.length > 0) {
      setSaveStatus("offline");
      writeDraftCheckpoint("Unsaved changes");
    } else if (nextFailures.size > 0) {
      setSaveStatus("error");
      updateSaveFailure(Array.from(nextFailures.values())[0]!.message);
      writeDraftCheckpoint("Unsaved changes");
    } else {
      updateSaveFailure("");
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus((s) => s === "saved" ? "idle" : s), 3000);
      writeDraftCheckpoint("Last saved");
      if (!hasUnsaved()) clearUnsaved(draftStorageKey);
    }
  }

  // Nothing unsaved: no queued edits, no rejected edits, no pending description save.
  function hasUnsaved(): boolean {
    return (
      pendingSaves.current.size > 0 ||
      failedSaves.current.size > 0 ||
      saveTimer.current !== null ||
      descTimer.current !== null ||
      descDirty.current
    );
  }

  // Writes the whole in-memory form to localStorage (debounced by callers; size-guarded in the lib).
  function writeDraftCheckpoint(label: DraftLabel) {
    if (!formId || !loadedRef.current) return;
    const cur = latest.current;
    writeCheckpoint(draftStorageKey, {
      label,
      // eslint-disable-next-line react-hooks/purity
      savedAt: Date.now(),
      serverUpdatedAt: cur.form?.updatedAt ?? null,
      payload: { title: cur.form?.title ?? "", description: cur.form?.description ?? "", questions: cur.questions, sections: cur.sections },
    });
  }

  // Manual retry of everything that was rejected or is still queued.
  function retrySave() {
    void saveNow();
  }

  // Puts rejected questions back in the queue (newest local copy), so a manual save retries them.
  function requeueFailed() {
    for (const f of failedSaves.current.values()) {
      if (!pendingSaves.current.has(f.question.id)) {
        pendingSaves.current.set(f.question.id, latest.current.questions.find((q) => q.id === f.question.id) ?? f.question);
      }
    }
    failedSaves.current = new Map();
  }
  // Offline/online toasts. Failed autosaves are re-queued, so reconnecting retries them.
  const online = useOnlineStatus(() => {
    if (pendingSaves.current.size > 0) void flushAutosaves();
    else setSaveStatus((s) => (s === "offline" ? "idle" : s));
  });

  // "Save now": flush the debounced description and question edits immediately.
  // Resolves true when nothing is left unsaved.
  const [savingNow, setSavingNow] = useState(false);
  async function saveNow(opts: { silent?: boolean } = {}): Promise<boolean> {
    if (!formId) return true;
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    requeueFailed();
    setSavingNow(true);
    let ok = true;
    try {
      if (descTimer.current) {
        clearTimeout(descTimer.current);
        descTimer.current = null;
      }
      if (descDirty.current) {
        const value = form?.description ?? "";
        if (value !== descLastSaved.current) ok = await saveDescription(value);
        else descDirty.current = false;
      }
      await flushAutosaves();
      ok = ok && pendingSaves.current.size === 0 && failedSaves.current.size === 0 && !descDirty.current;
    } catch {
      ok = false;
    } finally {
      setSavingNow(false);
    }
    if (ok) {
      if (!opts.silent) toast.show("Saved");
      setError("");
    } else {
      toast.show(
        saveFailureRef.current
          ? `Not saved: ${saveFailureRef.current}`
          : "Could not save your changes. They are kept on this device. Check your connection and try again.",
        "error",
      );
      const firstFailed = Array.from(failedSaves.current.values())[0];
      if (firstFailed) revealIssue(firstFailed.question.id, validateQuestion(firstFailed.question)[0]);
    }
    return ok;
  }

  // Home: save first when anything is pending, then leave. A failed save asks before leaving.
  async function goHome() {
    const pending = hasUnsaved() || saveStatus === "saving";
    if (pending) {
      const ok = await saveNow({ silent: true });
      if (!ok && !confirm("Some changes could not be saved. They are kept on this device and offered for restore next time. Leave anyway?")) return;
    }
    navigate("/dashboard");
  }

  // Scrolls to and highlights the offending question (and field), so the user sees what to fix.
  function revealIssue(questionId: string, issue?: FieldIssue) {
    setActiveQuestionId(questionId);
    setPendingScrollId(questionId);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = issue ? document.getElementById(issue.elementId) : null;
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "auto" });
        el.focus({ preventScroll: true });
      }
    }));
  }

  // Re-applies the saved local draft through the normal save path: nothing on the server is
  // deleted first, and any rejection surfaces again with the friendly message.
  async function restoreDraft() {
    const draft = restorable;
    if (!draft || !formId) return;
    setRestorable(null);
    const current = latest.current;
    pushHistory(current.questions);

    // Sections the server no longer has are created again (title only), then questions that
    // exist only in the draft are created as blank questions and given their draft content
    // through the normal save queue, so any rejection surfaces again with the friendly message.
    const sectionMap = new Map<string, string>();
    for (const s of current.sections) sectionMap.set(s.id, s.id);
    const newSections: Array<{ id: string; title: string; jumpRules?: SectionJumpRule[] }> = [];
    let failedCreates = 0;
    for (const s of draft.payload.sections) {
      if (sectionMap.has(s.id)) continue;
      try {
        const data = await api.post<{ section: { id: string; title: string } }>(`/api/forms/${formId}/sections`, { title: s.title || undefined });
        sectionMap.set(s.id, data.section.id);
        newSections.push({ id: data.section.id, title: data.section.title });
      } catch {
        failedCreates++;
      }
    }
    if (newSections.length > 0) setSections((cur) => [...cur, ...newSections]);

    const serverIds = new Set(current.questions.map((q) => q.id));
    const idMap = new Map<string, string>();
    for (const q of current.questions) idMap.set(q.id, q.id);
    const createdQuestions: Question[] = [];
    for (const d of draft.payload.questions) {
      if (serverIds.has(d.id)) continue;
      const sectionId = d.sectionId ? sectionMap.get(d.sectionId) : undefined;
      try {
        const data = await api.post<{ question: Question }>(`/api/forms/${formId}/questions`, {
          label: "",
          type: "SHORT_TEXT",
          required: false,
          ...(sectionId ? { sectionId } : {}),
        });
        const base: Question = { ...d, id: data.question.id, ...(sectionId ? { sectionId } : {}) };
        idMap.set(d.id, data.question.id);
        createdQuestions.push(base);
        pendingSaves.current.set(base.id, base);
      } catch {
        failedCreates++;
      }
    }

    const draftById = new Map(draft.payload.questions.map((q) => [q.id, q]));
    const merged = current.questions.map((q) => {
      const d = draftById.get(q.id);
      if (!d || questionFingerprint(d) === questionFingerprint(q)) return q;
      const next: Question = { ...d, ...(q.sectionId ? { sectionId: q.sectionId } : {}) };
      pendingSaves.current.set(q.id, next);
      return next;
    });
    let all = [...merged, ...createdQuestions];

    // Order: the draft's order first, then anything the draft does not know about.
    const wanted = draft.payload.questions.map((q) => idMap.get(q.id)).filter((id): id is string => Boolean(id));
    const rank = new Map(wanted.map((id, i) => [id, i]));
    const ordered = [...all].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
    const orderChanged = ordered.some((q, i) => q.id !== all[i]?.id);
    if (orderChanged) {
      all = ordered;
      try {
        await api.post(`/api/forms/${formId}/questions/reorder`, { questionIds: all.map((q) => q.id) });
      } catch {
        failedCreates++;
      }
    }
    setQuestions(all);

    // Section titles and skip-logic rules.
    for (const s of draft.payload.sections) {
      const target = current.sections.find((x) => x.id === s.id);
      if (!target) continue;
      const rulesDiffer = JSON.stringify(s.jumpRules ?? []) !== JSON.stringify(target.jumpRules ?? []);
      const titleDiffers = s.title.trim() !== "" && s.title !== target.title;
      if (titleDiffers || rulesDiffer) {
        await patchSection(s.id, {
          ...(titleDiffers ? { title: s.title } : {}),
          ...(rulesDiffer ? { jumpRules: s.jumpRules ?? [] } : {}),
        });
      }
    }

    if (draft.payload.title && draft.payload.title !== current.form?.title) void saveTitle(draft.payload.title);
    if (draft.payload.description.trim() !== (current.form?.description ?? "").trim()) changeDescription(draft.payload.description);
    toast.show(
      failedCreates > 0
        ? `Restored your unsaved changes. ${failedCreates} item${failedCreates === 1 ? "" : "s"} could not be recreated.`
        : "Restored your unsaved changes. Saving\u2026",
    );
    scheduleAutosaveFlush();
  }

  function discardDraft() {
    clearUnsaved(draftStorageKey);
    setRestorable(null);
  }

  // Warn on tab close / reload while anything is unsaved, and save-then-navigate for in-app links.
  const leaveRef = useRef<(path: string) => void>(() => undefined);
  useEffect(() => {
    leaveRef.current = (path: string) => {
      void (async () => {
        const ok = await saveNow({ silent: true });
        if (ok || confirm("Some changes could not be saved. They are kept on this device and offered for restore next time. Leave anyway?")) navigate(path);
      })();
    };
  });
  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!hasUnsaved()) return;
      e.preventDefault();
      e.returnValue = "";
    }
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!hasUnsaved()) return;
      e.preventDefault();
      e.stopPropagation();
      leaveRef.current(`${url.pathname}${url.search}${url.hash}`);
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
    // hasUnsaved only reads refs, so the first closure stays correct.
  }, []);

  // Local checkpoint of unsaved work, debounced. Skipped while everything is saved.
  useEffect(() => {
    if (!loadedRef.current || !hasUnsaved()) return;
    const timer = setTimeout(() => writeDraftCheckpoint("Unsaved changes"), 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions, sections, form?.title, form?.description]);

  async function saveTitle(newTitle: string) {
    if (!formId || !newTitle.trim()) return;
    setSaveStatus("saving");
    try {
      const data = await api.patch<{ form: FormRecord }>(`/api/forms/${formId}`, { title: newTitle.trim() });
      setForm(data.form);
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus((s) => s === "saved" ? "idle" : s), 3000);
    } catch (err) {
      const message = describeSaveError(err, { subject: "The form title" });
      setError(message);
      updateSaveFailure(message);
      setSaveStatus("error");
      writeDraftCheckpoint("Unsaved changes");
    }
    setEditingTitle(false);
  }

  async function deleteEditorQuestion(questionId: string) {
    if (!formId) return;
    pushHistory(questions);
    setSaving(true); setMessage(""); setError("");
    try {
      await api.delete(`/api/forms/${formId}/questions/${questionId}`);
      setQuestions((current) => current.filter((q) => q.id !== questionId));
      setMessage("Question deleted.");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to delete.");
    } finally {
      setSaving(false);
    }
  }

  async function duplicateQuestion(question: Question) {
    if (!formId) return;
    setSaving(true);
    try {
      await createAfterSelected(
        {
          label: `${question.label} (copy)`,
          type: question.type,
          required: question.required,
          ...(question.description ? { description: question.description } : {}),
          ...(question.options ? { options: question.options } : {}),
          ...(question.settings ? { settings: question.settings } : {}),
          ...(question.imageUrl ? { imageUrl: question.imageUrl } : {}),
          ...(question.imageUrl && question.imageAlign ? { imageAlign: question.imageAlign } : {}),
          ...(question.imageUrl && question.imageWidth ? { imageWidth: question.imageWidth } : {}),
          ...(question.imageUrl && question.imageCaption ? { imageCaption: question.imageCaption } : {}),
        },
        {
          anchor: question,
          done: "Question duplicated.",
          misplaced: "Question duplicated, but could not be placed after the original. Drag it to reorder.",
          failure: "Unable to duplicate.",
          activate: false,
        },
      );
    } finally {
      setSaving(false);
    }
  }

  /**
   * Create an item on the server and place it right after the anchor (the selected
   * item by default; the end of the list when there is none). Returns the created
   * item, or null when the create itself failed.
   */
  async function createAfterSelected(
    payload: Record<string, unknown>,
    opts: { anchor?: Question | null; done?: string; misplaced?: string; failure?: string; activate?: boolean } = {},
  ): Promise<Question | null> {
    if (!formId) return null;
    setMessage(""); setError("");
    // Insert right after the anchor (in its section); append when there is none.
    const anchor = opts.anchor !== undefined ? opts.anchor : (questions.find((q) => q.id === activeQuestionId) ?? null);
    const anchorSectionId = anchor ? (anchor.sectionId ?? sections[0]?.id) : undefined;
    try {
      const data = await api.post<{ question: Question }>(
        `/api/forms/${formId}/questions`,
        {
          ...(anchorSectionId ? { sectionId: anchorSectionId } : {}),
          ...payload,
        },
      );
      const created: Question = anchorSectionId ? { ...data.question, sectionId: anchorSectionId } : data.question;
      freshQuestionIds.add(created.id);
      const reordered = insertAfterId(questions, created, anchor ? anchor.id : null);
      // The question now exists on the server (at the end). Always show it locally; only
      // place it after the anchor when the reorder succeeds so local state matches the server.
      let placed = true;
      if (anchor) {
        placed = false;
        for (let attempt = 0; attempt < 2 && !placed; attempt++) {
          try {
            await api.post(`/api/forms/${formId}/questions/reorder`, { questionIds: reordered.map((q) => q.id) });
            placed = true;
          } catch {
            // retry once, then fall back to the server order (end of list)
          }
        }
        if (placed) pushHistory(questions);
      }
      setQuestions((current) => insertAfterId(current, created, placed && anchor ? anchor.id : null));
      if (opts.activate !== false) {
        setActiveQuestionId(created.id);
        setPendingScrollId(created.id);
      }
      setMessage(
        placed
          ? (opts.done ?? "Question added.")
          : (opts.misplaced ?? "Question added, but could not be placed after the selected one. Drag it to reorder."),
      );
      return created;
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : (opts.failure ?? "Unable to add question."));
      return null;
    }
  }

  // The + in a section row: insert after the selected question when it belongs to this
  // section, otherwise append to the end of this section.
  async function addQuestionFromRow(sectionId?: string) {
    const active = questions.find((q) => q.id === activeQuestionId);
    const activeSectionId = active ? (active.sectionId ?? sections[0]?.id) : undefined;
    if (!sectionId || (active && activeSectionId === sectionId)) {
      await createAfterSelected({ label: "", type: "SHORT_TEXT", required: false });
      return;
    }
    await addQuestionToSection(sectionId);
  }

  // Toolbar actions: each inserts right after the selected item.
  async function addToolbarQuestion() {
    await createAfterSelected({
      label: "",
      type: "SINGLE_CHOICE",
      required: false,
      options: [{ value: "option_1", label: "Option 1" }],
    });
  }

  async function addTextBlock() {
    await createAfterSelected(
      { label: "", type: "TEXT_BLOCK", required: false },
      { done: "Title and description added.", misplaced: "Title and description added, but could not be placed after the selected item. Drag it to reorder." },
    );
  }

  async function addImageBlock() {
    const created = await createAfterSelected(
      { label: "Image", type: "IMAGE_BLOCK", required: false },
      { done: "Image added.", misplaced: "Image added, but could not be placed after the selected item. Drag it to reorder." },
    );
    if (created) pickImageFor(created.id);
  }

  // ─── Question images ──────────────────────────────────────────────────────

  function pickImageFor(questionId: string) {
    imageTargetId.current = questionId;
    imageInputRef.current?.click();
  }

  async function handleQuestionImageFile(file: File) {
    const id = imageTargetId.current;
    imageTargetId.current = null;
    if (!formId || !id) return;
    const problem = validateImageFile(file);
    if (problem) {
      setImageError({ id, message: problem });
      return;
    }
    setImageError(null);
    setImageUpload({ id, percent: 0 });
    try {
      const url = await uploadEditorImage(formId, file, (percent) => setImageUpload({ id, percent }));
      const current = questions.find((q) => q.id === id);
      updateQuestionLocal(id, { imageUrl: url, imageAlign: current?.imageAlign ?? "LEFT" });
    } catch (err) {
      setImageError({ id, message: err instanceof Error ? err.message : "Upload failed. Please try again." });
    } finally {
      setImageUpload(null);
    }
  }

  async function addSection() {
    if (!formId) return;
    setMessage(""); setError("");
    if (sections.length >= SECTIONS_PER_FORM_MAX) {
      setError(`A form can have at most ${SECTIONS_PER_FORM_MAX} sections.`);
      return;
    }
    try {
      // With a selected question, the new section starts right after it (later
      // questions of that section move into the new one); otherwise it is appended.
      const anchor = questions.find((q) => q.id === activeQuestionId) ?? null;
      const data = await api.post<{ section: { id: string; title: string } }>(
        `/api/forms/${formId}/sections`,
        anchor ? { afterQuestionId: anchor.id } : {},
      );
      if (anchor) {
        // Refresh in place so questions re-group under their sections.
        await reloadEditorData();
        setPendingSectionScroll(data.section.id);
      } else {
        setSections((current) => [...current, { id: data.section.id, title: data.section.title }]);
        setPendingSectionScroll(data.section.id);
      }
      setMessage("Section added. Use “+ Question” within it to add questions.");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to add section.");
    }
  }

  // Shared optimistic section PATCH used by both the title-blur rename and the
  // jump-rule editor, so both edits go through one request shape.
  async function patchSection(
    sectionId: string,
    patch: { title?: string; jumpRules?: SectionJumpRule[] },
  ) {
    if (!formId) return;
    setSections((current) =>
      current.map((s) => {
        if (s.id !== sectionId) return s;
        const next = { ...s };
        if (patch.title !== undefined) next.title = patch.title;
        if (patch.jumpRules !== undefined) next.jumpRules = patch.jumpRules;
        return next;
      }),
    );
    try {
      await api.patch(`/api/forms/${formId}/sections/${sectionId}`, patch);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to update section.");
    }
  }

  async function renameSection(sectionId: string, title: string) {
    if (!formId || !title.trim()) return;
    await patchSection(sectionId, { title: title.trim() });
  }

  async function deleteSectionById(sectionId: string) {
    if (!formId) return;
    if (sections.length <= 1) {
      setError("A form must keep at least one section.");
      return;
    }
    if (!confirm("Delete this section? Its questions move to the previous section.")) return;
    setError(""); setMessage("");
    try {
      await api.delete(`/api/forms/${formId}/sections/${sectionId}`);
      // Refresh in place so questions re-group under their new section correctly.
      await reloadEditorData();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to delete section.");
    }
  }

  async function addQuestionToSection(sectionId: string) {
    if (!formId) return;
    setError(""); setMessage("");
    try {
      const data = await api.post<{ question: Question }>(
        `/api/forms/${formId}/questions`,
        { label: "", type: "SHORT_TEXT", required: false, sectionId },
      );
      freshQuestionIds.add(data.question.id);
      setQuestions((current) => [...current, { ...data.question, sectionId }]);
      setActiveQuestionId(data.question.id);
      setPendingScrollId(data.question.id);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to add question.");
    }
  }

  // ─── Drag and drop ────────────────────────────────────────────────────────

  function handleDragStart(index: number) {
    dragIndex.current = index;
    setDraggingIndex(index);
  }

  function handleDragOver(event: DragEvent, index: number) {
    // A section is being dragged: the section group shows the drop line instead.
    if (sectionDragFrom.current !== null) return;
    event.preventDefault();
    setDragOverIndex(index);
  }

  function handleDragEnd() {
    setDragOverIndex(null);
    setDraggingIndex(null);
    dragIndex.current = null;
  }

  async function handleDrop(event: DragEvent, dropIndex: number) {
    event.preventDefault();
    setDragOverIndex(null);

    const fromIndex = dragIndex.current;
    if (fromIndex === null || fromIndex === dropIndex) { dragIndex.current = null; return; }

    dragIndex.current = null;
    await reorderTo(fromIndex, dropIndex);
  }

  /** Move a question between global indices and persist the new order. */
  async function reorderTo(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex) return;
    pushHistory(questions);
    const reordered = moveItem(questions, fromIndex, toIndex);
    setQuestions(reordered);
    const moved = questions[fromIndex];
    if (moved) {
      setReorderNote(`Moved question to position ${reordered.findIndex((q) => q.id === moved.id) + 1} of ${reordered.length}.`);
    }

    if (!formId) return;
    try {
      await api.post(`/api/forms/${formId}/questions/reorder`, {
        questionIds: reordered.map((q) => q.id),
      });
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to save order.");
    }
  }

  // ─── Section drag and drop ────────────────────────────────────────────────

  /** Save the section order. A failed save reloads the server copy so the screen never drifts. */
  async function persistSectionOrder(ordered: Array<{ id: string }>) {
    if (!formId) return;
    try {
      await api.post(`/api/forms/${formId}/sections/reorder`, { sectionIds: ordered.map((s) => s.id) });
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to save section order.");
      try { await reloadEditorData(); } catch { /* keep the local order */ }
    }
  }

  /** Move a whole section (with its questions) to a new index and save it. */
  async function reorderSectionTo(fromIndex: number, toIndex: number) {
    const moved = sections[fromIndex];
    if (!moved || fromIndex === toIndex || toIndex < 0 || toIndex >= sections.length) return;
    // Sections always get their own undo step (no typing debounce).
    lastHistoryPush.current = 0;
    history.current = [...history.current.slice(-29), { questions, sectionOrder: sections.map((s) => s.id) }];
    redoStack.current = [];
    syncHistoryDepth();
    const nextSections = moveSection(sections, fromIndex, toIndex);
    setSections(nextSections);
    setQuestions(orderQuestionsBySections(questions, nextSections));
    setReorderNote(sectionMoveAnnouncement(moved.title, toIndex + 1, sections.length));
    await persistSectionOrder(nextSections);
  }

  function handleSectionDragStart(event: DragEvent<HTMLElement>, index: number) {
    const section = sections[index];
    if (!section) return;
    sectionDragFrom.current = index;
    setDraggingSectionId(section.id);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", section.id);
    const row = event.currentTarget.closest(".editor-section-row");
    if (row) event.dataTransfer.setDragImage(row, 24, 20);
  }

  function handleSectionDragOver(event: DragEvent<HTMLElement>, index: number) {
    if (sectionDragFrom.current === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    setSectionDrop((cur) => (cur && cur.index === index && cur.after === after ? cur : { index, after }));
    // Scroll the page while the pointer is held near the top or bottom edge.
    const edge = 90;
    if (event.clientY < edge) window.scrollBy(0, -18);
    else if (event.clientY > window.innerHeight - edge) window.scrollBy(0, 18);
  }

  function handleSectionDrop(event: DragEvent<HTMLElement>, index: number) {
    const from = sectionDragFrom.current;
    if (from === null) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    handleSectionDragEnd();
    void reorderSectionTo(from, dropTargetIndex(from, index, after));
  }

  function handleSectionDragEnd() {
    sectionDragFrom.current = null;
    setSectionDrop(null);
    setDraggingSectionId(null);
  }

  // ─── Approval ─────────────────────────────────────────────────────────────

  async function loadReviewers() {
    if (!form) return;
    try {
      const data = await api.get<{ members: MemberRecord[] }>(
        `/api/members?workspaceId=${encodeURIComponent(form.workspaceId)}`,
      );
      const eligible = data.members.filter((m) => m.role === "OWNER" || m.role === "ADMIN");
      setReviewers(eligible);
      if (eligible.length > 0 && !selectedReviewer) setSelectedReviewer(eligible[0].user.id);
    } catch { /* silently fail */ }
  }

  async function openReviewPanel() { setShowReviewPanel(true); await loadReviewers(); }

  async function submitForReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formId || !selectedReviewer) return;
    setSubmittingForReview(true); setError(""); setMessage("");
    try {
      const data = await api.post<{ form: FormRecord }>(
        `/api/approvals/${formId}/submit-for-review`,
        { reviewerId: selectedReviewer, ...(reviewMessage.trim() ? { message: reviewMessage.trim() } : {}) },
      );
      setForm(data.form); setShowReviewPanel(false); setReviewMessage("");
      setMessage("Form submitted for review.");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to submit for review.");
    } finally { setSubmittingForReview(false); }
  }

  async function handleReviewDecision(decision: "APPROVED" | "CHANGES_REQUESTED" | "REJECTED") {
    if (!formId) return;
    setReviewing(true); setError(""); setMessage("");
    try {
      const data = await api.post<{ form: FormRecord }>(
        `/api/approvals/${formId}/review`,
        { decision, ...(reviewComment.trim() ? { comment: reviewComment.trim() } : {}) },
      );
      setForm(data.form); setReviewComment("");
      setMessage({ APPROVED: "Form approved!", CHANGES_REQUESTED: "Changes requested.", REJECTED: "Form rejected." }[decision] ?? "Done.");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to submit review.");
    } finally { setReviewing(false); }
  }

  /** `persist` saves the theme right away (header card); the Appearance tab leaves that to its Save button. */
  async function handleCoverUpload(file: File, persist = false) {
    if (!formId) return;
    setCoverError("");
    const problem = validateImageFile(file);
    if (problem) {
      setCoverError(problem);
      return;
    }
    setUploadingCover(true);
    try {
      const url = await uploadEditorImage(formId, file);
      setCoverImageUrl(url);
      if (persist) await saveFormSettings({ preventDefault: () => {} }, { coverImageUrl: url });
    } catch (err) {
      setCoverError(
        err instanceof ApiRequestError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Upload failed. Please try again.",
      );
    } finally {
      setUploadingCover(false);
    }
  }

  async function removeBanner() {
    setCoverError("");
    setCoverImageUrl("");
    await saveFormSettings({ preventDefault: () => {} }, { coverImageUrl: "" });
  }

  async function saveFormSettings(
    event: { preventDefault: () => void },
    overrides?: { coverImageUrl?: string },
  ) {
    event.preventDefault();
    if (!formId) return;
    setSavingSettings(true); setError(""); setMessage("");
    // Build the theme from set fields only. An empty object clears all theming
    // back to inherit/default (the API does a whole-object replace on `theme`).
    const theme: Record<string, string> = {};
    const coverToSave = overrides?.coverImageUrl ?? coverImageUrl;
    if (coverToSave) theme.coverImageUrl = coverToSave;
    if (accentColor) theme.accentColor = accentColor;
    if (backgroundColor) theme.backgroundColor = backgroundColor;
    if (fontFamily) theme.fontFamily = fontFamily;

    // Build the payment block per the selected mode. `mode` is ALWAYS sent
    // (regardless of `enabled`) so disabling payment never loses the mode or
    // its bounds. Fixed carries a bounded `amount`; respondent carries optional
    // min/max (never `amount`). All ₹↔paise conversion mirrors the server
    // discipline (integer paise in [100, 15_000_000], ≤ 2 decimals).
    //
    // Parse a rupee string to integer paise within [100, 15_000_000]; returns
    // null on anything the server would reject (non-finite, >2 decimals,
    // out-of-range).
    const toBoundedPaise = (raw: string): number | null => {
      const rupees = Number(raw);
      if (!Number.isFinite(rupees) || rupees < 0) return null;
      const paise = Math.round(rupees * 100);
      if (Math.abs(paise / 100 - rupees) > 1e-9) return null;
      if (paise < 100 || paise > 15_000_000) return null;
      return paise;
    };

    type FixedPayment = {
      enabled: boolean;
      mode: "fixed";
      amount: number;
      description?: string;
    };
    type RespondentPayment = {
      enabled: boolean;
      mode: "respondent";
      minAmount?: number;
      maxAmount?: number;
      description?: string;
    };
    let payment: FixedPayment | RespondentPayment;
    const desc = paymentDescription.trim();

    if (paymentMode === "respondent") {
      // Bounds are optional. Validate each present bound and min <= max.
      let minAmount: number | undefined;
      let maxAmount: number | undefined;
      if (paymentMinRupees.trim() !== "") {
        const p = toBoundedPaise(paymentMinRupees);
        if (p == null) {
          setSavingSettings(false);
          setError(
            "Minimum must be at least ₹1 (up to ₹1,50,000, max 2 decimals).",
          );
          return;
        }
        minAmount = p;
      }
      if (paymentMaxRupees.trim() !== "") {
        const p = toBoundedPaise(paymentMaxRupees);
        if (p == null) {
          setSavingSettings(false);
          setError(
            "Maximum must be at least ₹1 (up to ₹1,50,000, max 2 decimals).",
          );
          return;
        }
        maxAmount = p;
      }
      if (minAmount != null && maxAmount != null && minAmount > maxAmount) {
        setSavingSettings(false);
        setError("Minimum amount must not exceed the maximum.");
        return;
      }
      payment = { enabled: paymentsAllowed && paymentEnabled, mode: "respondent" };
      if (minAmount != null) payment.minAmount = minAmount;
      if (maxAmount != null) payment.maxAmount = maxAmount;
      if (desc) payment.description = desc;
    } else {
      // Fixed: `amount` is required by the API schema in every case. When
      // enabled, validate the owner's entry; when disabled, carry the current
      // value (or the ₹1 floor) so turning payment back on preserves it.
      if (paymentsAllowed && paymentEnabled) {
        const amountPaise = toBoundedPaise(paymentAmountRupees);
        if (amountPaise == null || amountPaise < 100) {
          setSavingSettings(false);
          setError(
            "Enter a payment amount of at least ₹1 (up to ₹1,50,000, max 2 decimals).",
          );
          return;
        }
        payment = { enabled: true, mode: "fixed", amount: amountPaise };
        if (desc) payment.description = desc;
      } else {
        const currentPaise = toBoundedPaise(paymentAmountRupees);
        payment = {
          enabled: false,
          mode: "fixed",
          amount: currentPaise ?? 100,
        };
        if (desc) payment.description = desc;
      }
    }

    // Build the capacity block. `limit` is ALWAYS a valid integer in
    // [1, 1_000_000] (mirroring how payment always sends a valid amount), so
    // disabling capacity never loses the saved limit. When enabled, validate
    // the owner's entry; when disabled, carry the current value (or 1).
    let capacity: { enabled: boolean; limit: number };
    const parsedLimit = Math.trunc(Number(capacityLimit));
    if (capacityEnabled) {
      if (
        !Number.isFinite(Number(capacityLimit)) ||
        !Number.isInteger(parsedLimit) ||
        parsedLimit < 1 ||
        parsedLimit > 1_000_000
      ) {
        setSavingSettings(false);
        setError("Enter a maximum of responses between 1 and 1,000,000.");
        return;
      }
      capacity = { enabled: true, limit: parsedLimit };
    } else {
      const carried =
        Number.isInteger(parsedLimit) &&
        parsedLimit >= 1 &&
        parsedLimit <= 1_000_000
          ? parsedLimit
          : 1;
      capacity = { enabled: false, limit: carried };
    }

    // Build the manual UPI block. When enabled, validate (same rules as the
    // server); when disabled, still send the valid fields so they survive
    // turning it off, and skip anything invalid or empty.
    const upiIdTrimmed = upiId.trim();
    const payeeTrimmed = payeeName.trim();
    const instructionsTrimmed = upiInstructions.trim();
    const amountPaise = upiAmountRupees.trim() ? rupeesToPaise(upiAmountRupees) : null;
    if (manualUpiEnabled) {
      if (!isValidUpiId(upiIdTrimmed)) {
        setSavingSettings(false);
        setError("Enter a valid UPI ID like name@bank.");
        return;
      }
      if (!isValidPayeeName(payeeTrimmed)) {
        setSavingSettings(false);
        setError("Enter the payee name respondents will see (up to 60 characters).");
        return;
      }
      if (upiAmountRupees.trim() && amountPaise == null) {
        setSavingSettings(false);
        setError("UPI amount must be between ₹1 and ₹1,50,000 with at most 2 decimals, or left empty.");
        return;
      }
    }
    const manualUpi = {
      enabled: manualUpiEnabled,
      requireScreenshot: upiRequireScreenshot,
      ...(isValidUpiId(upiIdTrimmed) ? { upiId: upiIdTrimmed } : {}),
      ...(isValidPayeeName(payeeTrimmed) ? { payeeName: payeeTrimmed } : {}),
      ...(amountPaise != null ? { amount: amountPaise } : {}),
      ...(instructionsTrimmed && instructionsTrimmed.length <= 300
        ? { instructions: instructionsTrimmed }
        : {}),
    };

    if (scheduledPublishAt && blockUntitledQuestions()) {
      setSavingSettings(false);
      return;
    }
    try {
      const data = await api.patch<{ form: FormRecord }>(
        `/api/forms/${formId}/settings`,
        {
          collectEmail,
          allowMultipleResponses,
          allowPartialSave,
          shuffleQuestions,
          confirmationMessage,
          scheduledPublishAt: toIsoInstant(scheduledPublishAt),
          scheduledCloseAt: toIsoInstant(scheduledCloseAt),
          quizMode,
          showScore,
          responseNotification,
          sendConfirmationEmail,
          responseEditing,
          responseEditMinutes,
          payment,
          manualUpi,
          theme,
          capacity,
        },
      );
      setForm(data.form); setMessage("Settings saved.");
      if (!paymentsAllowed) setPaymentWasEnabled(false);
    } catch (err) {
      if (err instanceof ApiRequestError && handlePlanError(err)) return;
      setError(err instanceof ApiRequestError ? err.message : "Unable to save settings.");
    } finally { setSavingSettings(false); }
  }

  // Drafts may keep an empty question title; going live (publish or schedule) may not.
  function blockUntitledQuestions(): boolean {
    const answerableList = answerableQuestions(questions);
    const at = answerableList.findIndex((q) => !stripRichText(q.label).trim());
    if (at < 0) return false;
    const missing = answerableList.filter((q) => !stripRichText(q.label).trim()).length;
    setMessage("");
    setError(missing > 1 ? `Question ${at + 1} has no title (and ${missing - 1} more). Add titles before publishing.` : `Question ${at + 1} has no title. Add a title before publishing.`);
    const id = answerableList[at]!.id;
    revealIssue(id, { elementId: `editor-label-${id}` } as FieldIssue);
    return true;
  }
  // Publishes a draft/approved form, or reopens a closed one (same endpoint, same
  // validation, and a fresh version snapshot).
  async function publishEditorForm() {
    if (!formId) return;
    const reopening = form?.status === "CLOSED";
    if (blockUntitledQuestions()) return;
    setSaving(true); setMessage(""); setError("");
    try {
      // Flush pending autosaves first so the published version has the latest edits.
      await flushAutosaves();
      await api.post(`/api/forms/${formId}/publish`);
      setForm((f) => f ? { ...f, status: "PUBLISHED" } : f);
      if (reopening) setMessage("Form reopened. It is accepting responses again.");
      else setShowPublished(true);
    } catch (err) {
      if (err instanceof ApiRequestError && handlePlanError(err)) return;
      setError(err instanceof ApiRequestError ? err.message : "Unable to publish.");
    } finally { setSaving(false); }
  }

  async function copyFormLink() {
    if (!form) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/f/${form.slug}`);
      setMessage("Link copied.");
    } catch {
      setError("Unable to copy the link. Copy it from the Share page.");
    }
  }
  async function closeEditorForm() {
    if (!formId) return;
    setSaving(true); setMessage(""); setError("");
    try {
      await api.post(`/api/forms/${formId}/close`);
      setForm((f) => f ? { ...f, status: "CLOSED" } : f);
      setConfirmClose(false);
      setMessage("Form closed. No longer accepting responses.");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to close.");
    } finally { setSaving(false); }
  }

  // ─── Render guards ────────────────────────────────────────────────────────

  if (loading) {
    return (
      <main className="editor-shell">
        <div className="editor-header" style={{ maxWidth: 980, margin: "0 auto 24px" }}>
          <div className="skeleton-block" style={{ width: 320, height: 40 }} />
        </div>
        {[1, 2, 3].map((i) => (
          <div key={i} className="editor-card" style={{ marginBottom: 16 }}>
            <div className="skeleton-block" style={{ width: "60%", height: 20, marginBottom: 12 }} />
            <div className="skeleton-block" style={{ width: "40%", height: 16 }} />
          </div>
        ))}
      </main>
    );
  }

  if (error && !form) {
    return (
      <main className="page-shell">
        <div className="status-card error-card">
          <h1>Unable to load editor</h1>
          <p>{error}</p>
          <Link to="/dashboard">Back to dashboard</Link>
        </div>
      </main>
    );
  }

  if (!form) return null;

  const canSubmitForReview = form.status === "DRAFT" || form.status === "CHANGES_REQUESTED";
  const canReview = form.status === "PENDING_REVIEW";
  const canPublish = form.status === "APPROVED" || form.status === "DRAFT";
  const isPublished = form.status === "PUBLISHED";
  const isClosed = form.status === "CLOSED";

  return (
    <main className="editor-shell">
      {/* ── Sticky Top Nav ── */}
      <nav className="editor-topnav">
        <div className="editor-topnav-inner">
          {/* Left: logo + title */}
          <div className="editor-topnav-left">
            <Link to="/dashboard" className="editor-topnav-logo" aria-label="Qivo - back to forms" title="Back to forms"><Logo size="md" iconOnly /></Link>
            {editingTitle ? (
              <input
                className="editor-topnav-title-input"
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void saveTitle(titleDraft)}
                onKeyDown={(e) => { if (e.key === "Enter") void saveTitle(titleDraft); if (e.key === "Escape") setEditingTitle(false); }}
                autoFocus
              />
            ) : (
              <button
                className="editor-topnav-title"
                type="button"
                onClick={() => { setEditingTitle(true); setTitleDraft(form.title); }}
                title="Click to rename"
              >
                {form.title}
              </button>
            )}
            <SaveStatusBadge status={saveStatus} reason={saveFailure} onRetry={retrySave} />
            {!online || saveStatus === "offline" ? <span className="editor-offline-dot" role="img" aria-label="Offline" title="Offline" /> : null}
          </div>

          {/* Right: actions */}
          <div className="editor-topnav-actions">
            <button
              className="editor-topnav-btn"
              type="button"
              onClick={undo}
              disabled={undoDepth === 0}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
            ><UndoIcon size={22} /></button>
            <button
              className="editor-topnav-btn"
              type="button"
              onClick={redo}
              disabled={redoDepth === 0}
              aria-label="Redo"
              title="Redo (Ctrl+Y)"
            ><RedoIcon size={22} /></button>

            <Link className="editor-topnav-btn" to={`/forms/${formId}/preview`} aria-label="Preview" title="Preview"><EyeIcon size={22} /></Link>

            <button
              className="editor-topnav-btn hide-narrow"
              type="button"
              onClick={() => setShowInvite(true)}
              aria-label="Invite people"
              title="Invite people"
              data-tooltip="Invite people"
            >
              <InviteIcon size={20} />
            </button>
            {isPublished ? (
              <button className="editor-topnav-btn hide-narrow" type="button" onClick={() => void copyFormLink()} aria-label="Copy link" title="Copy link">
                <LinkIcon size={20} />
              </button>
            ) : null}
            {isPublished ? (
              <button className="editor-topnav-btn danger hide-narrow" type="button" disabled={saving} onClick={() => setConfirmClose(true)} aria-label="Close form" title="Close form">
                <LockIcon size={20} />
              </button>
            ) : null}
            {isClosed ? (
              <button className="editor-topnav-btn hide-narrow" type="button" disabled={saving} onClick={() => void publishEditorForm()} aria-label="Reopen form" title="Reopen form">
                <UnlockIcon size={20} />
              </button>
            ) : null}
            {canSubmitForReview ? (
              <button className="editor-topnav-btn hide-narrow" type="button" disabled={saving} onClick={() => void openReviewPanel()} title="Submit for review" aria-label="Submit for review"><ClipboardCheckIcon size={20} /></button>
            ) : null}
            {canPublish ? (
              <LockedHint locked={publishLocked} message={publishLockMessage} inline>
                <button
                  className="editor-topnav-publish"
                  type="button"
                  disabled={saving}
                  onClick={() => void publishEditorForm()}
                >
                  {saving ? "Publishing..." : form.status === "APPROVED" ? "Publish \u2713" : "Publish"}
                </button>
              </LockedHint>
            ) : null}
            {isClosed ? (
              <button className="editor-topnav-publish" type="button" disabled={saving} onClick={() => void publishEditorForm()}>
                {saving ? "Reopening..." : "Reopen"}
              </button>
            ) : null}
            {isPublished ? (
              <span className="editor-topnav-state" role="status">Published</span>
            ) : null}
            <PopoverMenu
              label="More actions"
              trigger={<KebabIcon size={20} />}
              triggerClassName="editor-topnav-btn"
              items={[
                { id: "invite", label: "Invite people", onSelect: () => setShowInvite(true) },
                { id: "copy", label: "Copy link", onSelect: () => void copyFormLink(), hidden: !isPublished },
                { id: "share", label: "Share / QR code", href: `/forms/${formId}/share`, hidden: !isPublished },
                { id: "close", label: "Close form", onSelect: () => setConfirmClose(true), hidden: !isPublished },
                { id: "reopen", label: "Reopen form", onSelect: () => void publishEditorForm(), hidden: !isClosed },
                { id: "review", label: "Submit for review", onSelect: () => void openReviewPanel(), hidden: !canSubmitForReview },
              ]}
            />          </div>
        </div>
      </nav>

      {entitlements.data?.billing && (entitlements.data.billing.state === "GRACE" || entitlements.data.billing.state === "LAPSED") && entitlements.data.organisation ? (
        <PlanBanner
          orgId={entitlements.data.organisation.id}
          state={entitlements.data.billing.state as "GRACE" | "LAPSED"}
          paidUntil={entitlements.data.billing.paidUntil}
          graceEndsAt={entitlements.data.billing.graceEndsAt}
          role={myWorkspaceRole}
        />
      ) : null}

      {confirmClose ? (
        <Modal title="Close this form?" role="alertdialog" onClose={() => { if (!saving) setConfirmClose(false); }}>
          <p className="muted">Responders will no longer be able to submit. You can reopen it any time.</p>
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={() => setConfirmClose(false)} disabled={saving} data-autofocus>Cancel</button>
            <button type="button" className="danger-button" onClick={() => void closeEditorForm()} disabled={saving}>{saving ? "Closing..." : "Close form"}</button>
          </div>
        </Modal>
      ) : null}
      {showInvite && formId ? (
        <Modal title="Invite people" onClose={() => setShowInvite(false)} wide>
          <InvitePeople formId={formId} embedded />
        </Modal>
      ) : null}
      {showPublished ? (
        <Modal title="Your form is published" onClose={() => setShowPublished(false)}>
          <p className="muted">Anyone with this link can respond.</p>
          <input
            className="modal-link"
            type="text"
            readOnly
            aria-label="Form link"
            value={`${window.location.origin}/f/${form.slug}`}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={() => { setShowPublished(false); setShowInvite(true); }}>Invite people</button>
            <button type="button" className="primary-button" data-autofocus onClick={() => void copyFormLink()}>Copy link</button>
          </div>
        </Modal>
      ) : null}
      {error ? <p className="submit-error" role="alert">{error}</p> : null}
      {restorable ? (
        <div className="editor-draft-banner" role="status" data-testid="draft-banner">
          <span>
            You have unsaved changes from {new Date(restorable.savedAt).toLocaleString()} that never reached the server.
          </span>
          <span className="editor-draft-banner-actions">
            <button type="button" className="primary-button compact" onClick={() => void restoreDraft()}>Restore my unsaved changes</button>
            <button type="button" className="secondary-button compact" onClick={discardDraft}>Discard</button>
          </span>
        </div>
      ) : null}
      {planLimitDialog}

      {/* ── Workspace Tabs ── */}
      <div className="editor-tabs">
        <button type="button" className={`editor-tab ${activeTab === "builder" ? "active" : ""}`} onClick={() => setActiveTab("builder")}>
          Builder
        </button>
        <button type="button" className={`editor-tab ${activeTab === "responses" ? "active" : ""}`} onClick={() => setActiveTab("responses")}>
          Responses
        </button>
        <button type="button" className={`editor-tab ${activeTab === "settings" ? "active" : ""}`} onClick={() => setActiveTab("settings")}>
          Settings
        </button>
        <button type="button" className={`editor-tab ${activeTab === "appearance" ? "active" : ""}`} onClick={() => setActiveTab("appearance")}>
          Appearance
        </button>
        <button type="button" className={`editor-tab ${activeTab === "webhooks" ? "active" : ""}`} onClick={() => setActiveTab("webhooks")}>
          Webhooks
        </button>
      </div>

      {/* ── TAB: Builder ── */}
      {activeTab === "builder" ? (
        <div className="editor-themed" style={editorThemeVars as CSSProperties}>

      {/* ── Review panel (admin) ── */}
      {canReview ? (
        <section className="editor-card" style={{ maxWidth: 980, margin: "0 auto 20px" }}>
          <div className="editor-card-header">
            <div><p className="eyebrow">Review required</p><h2>Awaiting your review</h2></div>
          </div>
          <p className="muted" style={{ marginBottom: 16 }}>Review questions below, then approve or request changes.</p>
          <div className="question-field">
            <label htmlFor="review-comment">Comment (optional)</label>
            <textarea id="review-comment" rows={3} value={reviewComment} onChange={(e) => setReviewComment(e.target.value)} placeholder="Add feedback..." />
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
            <button className="secondary-button" type="button" disabled={reviewing} onClick={() => void handleReviewDecision("APPROVED")} style={{ background: "var(--color-success-text)", color: "var(--color-on-primary)", border: "none" }}>{reviewing ? "..." : "Approve"}</button>
            <button className="secondary-button" type="button" disabled={reviewing} onClick={() => void handleReviewDecision("CHANGES_REQUESTED")} style={{ background: "var(--color-warning-text)", color: "var(--color-on-primary)", border: "none" }}>{reviewing ? "..." : "Request changes"}</button>
            <button className="danger-button" type="button" disabled={reviewing} onClick={() => void handleReviewDecision("REJECTED")}>{reviewing ? "..." : "Reject"}</button>
          </div>
        </section>
      ) : null}

      {/* ── Submit for review panel ── */}
      {showReviewPanel ? (
        <section className="editor-card" style={{ maxWidth: 980, margin: "0 auto 20px" }}>
          <div className="editor-card-header">
            <div><p className="eyebrow">Approval workflow</p><h2>Submit for review</h2></div>
            <button className="back-button inline-button" type="button" onClick={() => setShowReviewPanel(false)}>Cancel</button>
          </div>
          <form onSubmit={submitForReview}>
            <div className="question-field">
              <label htmlFor="reviewer-select">Select reviewer</label>
              {reviewers.length === 0
                ? <p className="muted">No eligible reviewers found (needs Owner or Admin role).</p>
                : (
                  <Select id="reviewer-select" value={selectedReviewer} onChange={setSelectedReviewer} options={reviewers.map((r) => ({ value: r.user.id, label: r.user.name, meta: r.role }))} />
                )}
            </div>
            <div className="question-field">
              <label htmlFor="review-msg">Message (optional)</label>
              <textarea id="review-msg" rows={3} value={reviewMessage} onChange={(e) => setReviewMessage(e.target.value)} placeholder="Notes for the reviewer..." />
            </div>
            <button className="secondary-button" type="submit" disabled={submittingForReview || !selectedReviewer || reviewers.length === 0}>
              {submittingForReview ? "Submitting..." : "Send for review"}
            </button>
          </form>
        </section>
      ) : null}

      {/* ── Changes requested banner ── */}
      {form.status === "CHANGES_REQUESTED" ? (
        <div style={{ maxWidth: 980, margin: "0 auto 20px", background: "var(--color-warning-tint)", border: "1px solid var(--color-warning-text)", borderRadius: 12, padding: "16px 20px", color: "var(--color-warning-text)" }}>
          <strong>Changes requested</strong>
          <p style={{ margin: "6px 0 0" }}>Edit the questions below and resubmit when ready.</p>
        </div>
      ) : null}

      {/* ── Form Header Card (accent-bordered) ── */}
      <section className="editor-form-header-card">
        <div className="editor-form-header-accent" />
        {/* Hidden pickers: banner (header card) and per-question images. */}
        <input
          ref={coverInputRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          accept={IMAGE_ACCEPT}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleCoverUpload(file, true);
            e.target.value = "";
          }}
        />
        <input
          ref={imageInputRef}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          accept={IMAGE_ACCEPT}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleQuestionImageFile(file);
            e.target.value = "";
          }}
        />
        {/* Cover image control: icon only, top-right corner of the card. */}
        <div className={`editor-form-cover-ctl${coverImageUrl ? " has-image" : ""}`}>
          {coverImageUrl ? (
            <PopoverMenu
              label="Change cover image"
              trigger={<ImagePlusIcon size={22} />}
              triggerClassName="editor-cover-btn"
              items={[
                { id: "change", label: "Change image", icon: <ImageIcon size={16} />, onSelect: () => coverInputRef.current?.click(), disabled: uploadingCover },
                { id: "remove", label: "Remove image", icon: <TrashIcon size={16} />, onSelect: () => void removeBanner(), disabled: uploadingCover, danger: true },
              ]}
            />
          ) : (
            <button
              type="button"
              className="editor-cover-btn"
              aria-label="Add cover image"
              title={uploadingCover ? "Uploading..." : "Add cover image"}
              disabled={uploadingCover}
              onClick={() => coverInputRef.current?.click()}
            >
              <ImagePlusIcon size={22} />
            </button>
          )}
        </div>
        <div className={coverImageUrl ? "editor-form-banner has-image" : "editor-form-banner"}>
          {coverImageUrl ? (
            <img className="editor-form-banner-img" src={coverImageUrl} alt="Form banner" />
          ) : null}
          {uploadingCover ? <small className="muted">Uploading...</small> : null}
          {coverError ? <p className="submit-error" role="alert">{coverError}</p> : null}
        </div>
        <div className="editor-form-header-content">
          <h2 className="editor-form-header-title">{form.title}</h2>
          {editingDesc ? (
            <RichTextField
              variant="block"
              className="editor-form-header-desc editor-form-header-desc-btn"
              value={form.description ?? ""}
              onChange={changeDescription}
              ariaLabel="Form description"
              placeholder="Add a description"
              invalid={(form.description ?? "").length > FORM_DESCRIPTION_MAX}
              autoFocus
              onEscape={cancelDescription}
              onBlurCommit={commitDescription}
            />
          ) : (
            <div
              role="button"
              tabIndex={0}
              className={`editor-form-header-desc editor-form-header-desc-btn${form.description ? "" : " is-empty"}`}
              onClick={startEditingDescription}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); startEditingDescription(); } }}
              title="Click to edit description"
              aria-label={form.description ? "Edit form description" : "Add a description"}
            >
              {form.description ? <div className="rich-text-pre"><RichText text={form.description} block /></div> : "No description"}
            </div>
          )}
          {editingDesc ? <LimitCounter noun="Description" length={(form.description ?? "").length} limit={FORM_DESCRIPTION_MAX} /> : null}
          <div className="editor-form-header-meta">
            <span className={`status-pill status-${form.status.toLowerCase()}`}>
              {form.status.replace(/_/g, " ")}
            </span>
            <span className="muted" style={{ fontSize: "0.78rem" }}>
              Updated {new Date(form.updatedAt).toLocaleDateString()}
            </span>
          </div>
        </div>
      </section>

      {/* ── Questions ── */}
      <section className="editor-questions" aria-label="Questions">
        {questions.length === 0 && sections.length <= 1 ? (
          <div className="empty-state" style={{ textAlign: "center", padding: "32px 0" }}>
            <p className="muted">No questions yet.</p>
            <button className="secondary-button compact" type="button" onClick={() => void addQuestionFromRow(sections[0]?.id)} style={{ marginTop: 12 }}>
              <PlusIcon size={16} /> Add question
            </button>
          </div>
        ) : (
          <div className="editor-canvas-with-toolbar" ref={canvasRef} onPointerEnter={() => toolbarLeave.cancel()} onPointerLeave={() => toolbarLeave.schedule()}>
            <div className="sr-only" role="status" aria-live="polite">{reorderNote}</div>
            <div className="editor-question-list">
              {(() => {
                // Group questions by section while preserving each card's GLOBAL
                // index into the flat `questions` array so drag-drop stays valid.
                const groups =
                  sections.length > 0
                    ? sections
                    : [{ id: "__default__", title: "" }];
                // Only show section chrome when there's more than one section.
                const showSectionChrome = sections.length > 1;
                const backwardSections = sectionsWithBackwardJumps(sections);
                const laterConditions = questionsWithLaterConditions(questions);
                return groups.map((section, sectionIndex) => {
                  const sectionQuestions = questions
                    .map((q, index) => ({ q, index }))
                    .filter(({ q }) =>
                      section.id === "__default__"
                        ? true
                        : (q.sectionId ?? sections[0]?.id) === section.id,
                    );
                  // In-section questions (the real Question objects) — the
                  // trigger-question source for the jump editor.
                  const inSectionQuestions = answerableQuestions(questions).filter(
                    (q) => !isGridType(q.type) && (q.sectionId ?? sections[0]?.id) === section.id,
                  );
                  // Sections strictly AFTER this one in document order are the
                  // only valid forward jump targets.
                  const laterSections = sections.slice(sectionIndex + 1);
                  return (
                    <div
                      key={section.id}
                      className={`editor-section-group${draggingSectionId === section.id ? " is-section-dragging" : ""}${sectionDrop?.index === sectionIndex && draggingSectionId !== section.id ? (sectionDrop.after ? " section-drop-after" : " section-drop-before") : ""}`}
                      data-section-id={section.id}
                      onDragOver={showSectionChrome ? (e) => handleSectionDragOver(e, sectionIndex) : undefined}
                      onDrop={showSectionChrome ? (e) => handleSectionDrop(e, sectionIndex) : undefined}
                    >
                      {/* One straight row: [section name] [+ add question] [trash]. A form with a
                          single section has no name or trash, only the + (same row layout). */}
                      <div className={`editor-section-header editor-section-row${showSectionChrome ? "" : " is-single"}`}>
                        {showSectionChrome ? (
                          <input
                            type="text"
                            className="editor-section-title-input"
                            defaultValue={section.title}
                            onBlur={(e) => {
                              if (e.target.value.trim() && e.target.value.trim() !== section.title) {
                                void renameSection(section.id, e.target.value);
                              }
                            }}
                            aria-label="Section title"
                          />
                        ) : null}
                        <button
                          type="button"
                          className="editor-row-icon-btn"
                          aria-label="Add question"
                          title="Add question"
                          onClick={() => void addQuestionFromRow(section.id)}
                        >
                          <PlusIcon size={22} />
                        </button>
                        {showSectionChrome ? (
                          <button
                            type="button"
                            className="editor-row-icon-btn is-danger"
                            aria-label="Delete section"
                            title="Delete section"
                            onClick={() => void deleteSectionById(section.id)}
                          >
                            <TrashIcon size={20} />
                          </button>
                        ) : null}
                        {showSectionChrome ? (
                          <button
                            type="button"
                            className="editor-row-icon-btn editor-section-grip"
                            aria-label={`Reorder section ${section.title.trim() || sectionIndex + 1}`}
                            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                            title="Drag to move this section with its questions (or press Arrow Up / Arrow Down)"
                            draggable
                            onDragStart={(e) => handleSectionDragStart(e, sectionIndex)}
                            onDragEnd={handleSectionDragEnd}
                            onKeyDown={(e) => {
                              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                              e.preventDefault();
                              e.stopPropagation();
                              void reorderSectionTo(sectionIndex, sectionIndex + (e.key === "ArrowUp" ? -1 : 1));
                            }}
                          >
                            <GripIcon />
                          </button>
                        ) : null}
                      </div>

                      {showSectionChrome && backwardSections.has(section.id) ? (
                        <p className="editor-section-warning" role="alert">
                          This jump goes back to an earlier section and may loop. It is ignored for respondents and blocks publishing until you change or remove it.
                        </p>
                      ) : null}

                      {showSectionChrome ? (
                        <SectionJumpEditor
                          rules={section.jumpRules ?? []}
                          inSectionQuestions={inSectionQuestions}
                          numberingList={answerableQuestions(questions)}
                          laterSections={laterSections}
                          openSignal={jumpSignal?.sectionId === section.id ? jumpSignal.nonce : 0}
                          onChange={(nextRules) =>
                            void patchSection(section.id, {
                              title: section.title,
                              jumpRules: nextRules,
                            })
                          }
                        />
                      ) : null}

                      {sectionQuestions.map(({ q: question, index }) => (
                        <QuestionCard
                          key={question.id}
                          question={question}
                          index={index}
                          displayNum={displayNumber(questions, question.id)}
                          sectionCount={sections.length}
                          sectionRuleCount={section.jumpRules?.length ?? 0}
                          conditionComesLater={laterConditions.has(question.id)}
                          onMove={(delta) => {
                            const pos = sectionQuestions.findIndex((entry) => entry.index === index);
                            const target = sectionQuestions[pos + delta];
                            if (target) void reorderTo(index, target.index);
                          }}
                          onEditSectionLogic={() =>
                            setJumpSignal((cur) => ({ sectionId: section.id, nonce: (cur?.nonce ?? 0) + 1 }))
                          }
                          total={questions.length}
                          saving={saving}
                          isDragOver={dragOverIndex === index}
                          isDragging={draggingIndex === index}
                          allQuestions={questions}
                          isQuizMode={quizMode}
                          isActive={activeQuestionId === question.id}
                          onActivate={() => setActiveQuestionId(question.id)}
                          onHover={(hovering) => { if (hovering) { toolbarLeave.cancel(); setHoveredQuestionId(question.id); } }}
                          onDragStart={() => handleDragStart(index)}
                          onDragOver={(e) => handleDragOver(e, index)}
                          onDrop={(e) => void handleDrop(e, index)}
                          onDragEnd={handleDragEnd}
                          onChange={updateQuestionLocal}
                          onDelete={() => void deleteEditorQuestion(question.id)}
                          onDuplicate={() => void duplicateQuestion(question)}
                          onAddImage={() => pickImageFor(question.id)}
                          uploadBlockImage={formId ? (file, onProgress) => uploadEditorImage(formId, file, onProgress) : undefined}
                          imageUploadPercent={imageUpload?.id === question.id ? imageUpload.percent : null}
                          imageError={imageError?.id === question.id ? imageError.message : ""}
                          saveFailure={failedMessages.get(question.id) ?? ""}
                        />
                      ))}

                    </div>
                  );
                });
              })()}
            </div>

            {/* Floating creation toolbar */}
            <div className={`editor-floating-toolbar${keyboardHeight > 0 ? " is-keyboard-open" : ""}`} role="toolbar" aria-orientation="vertical" aria-label="Add to form" ref={toolbarRef} style={{ ["--toolbar-top" as string]: `${toolbarTop}px` }}>
              {/* The actions only read refs when clicked (React Compiler lint false positive). */}
              {/* eslint-disable-next-line react-hooks/refs */}
              {([
                { id: "home", label: "Back to forms", icon: <HomeIcon size={22} />, run: goHome },
                {
                  id: "save",
                  label: "Save now",
                  icon: savingNow ? <span className="editor-spinner" aria-hidden="true" /> : <SaveIcon size={22} />,
                  run: () => saveNow(),
                  disabled: savingNow,
                  divider: true,
                },
                { id: "question", label: "Add question", icon: <PlusIcon size={22} />, run: addToolbarQuestion },
                { id: "text", label: "Add title and description", icon: <TextBlockIcon size={22} />, run: addTextBlock },
                { id: "image", label: "Add image", icon: <ImageIcon size={22} />, run: addImageBlock },
                { id: "section", label: "Add section", icon: <SectionIcon size={22} />, run: addSection },
              ] as { id: string; label: string; icon: ReactNode; run: () => unknown; disabled?: boolean; divider?: boolean }[]).map((action) => (
                <Fragment key={action.id}>
                  <button
                    className="editor-floating-btn"
                    type="button"
                    aria-label={action.label}
                    title={action.label}
                    data-tooltip={action.label}
                    disabled={action.disabled}
                    aria-busy={action.id === "save" && savingNow ? true : undefined}
                    onClick={() => void action.run()}
                  >
                    {action.icon}
                  </button>
                  {action.divider ? <span className="editor-floating-divider" aria-hidden="true" /> : null}
                </Fragment>
              ))}
            </div>
            {/* Phones: room for the on-screen keyboard so the last question can scroll above it. */}
            <div className="editor-keyboard-spacer" aria-hidden="true" style={{ height: keyboardHeight }} />
          </div>
        )}
      </section>

      {/* ── Version history ── */}
      <VersionHistory formId={formId!} />

        </div>
      ) : null}

      {/* ── TAB: Responses ── */}
      {activeTab === "responses" ? (
        <ResponsesTabPanel formId={formId!} formTitle={form.title} questions={answerableQuestions(questions)} hasManualUpi={Boolean(form.schema?.settings?.manualUpi)} />
      ) : null}

      {/* ── TAB: Webhooks ── */}
      {activeTab === "webhooks" ? (
        <WebhooksTabPanel
          formId={formId!}
          locked={entitlements.data ? !featureAllowed(entitlements.data.features.webhooks) : false}
          lockMessage={featureMessage(entitlements.data?.features.webhooks) ?? undefined}
        />
      ) : null}

      {/* ── TAB: Settings ── */}
      {activeTab === "settings" ? (
        <section className="editor-card settings-card">
          <div className="editor-card-header">
            <div><p className="eyebrow">Settings</p><h2>Form configuration</h2></div>
            <button className="secondary-button compact" type="button" onClick={(e) => void saveFormSettings(e)} disabled={savingSettings}>
              {savingSettings ? "Saving..." : "Save all"}
            </button>
          </div>
          <form onSubmit={saveFormSettings}>
            <SettingsGroup title="Collection" description="How responses are collected" summary={`${collectEmail ? "Email required" : "Anonymous"} · ${allowMultipleResponses ? "Multiple allowed" : "One per person"}`}>
              <label className="settings-toggle"><input type="checkbox" checked={collectEmail} onChange={(e) => setCollectEmail(e.target.checked)} /><span><strong>Collect email addresses</strong><small>Ask respondents to provide their email.</small></span></label>
              <label className="settings-toggle"><input type="checkbox" checked={allowMultipleResponses} onChange={(e) => setAllowMultipleResponses(e.target.checked)} /><span><strong>Allow multiple responses</strong><small>Let the same person submit more than once.</small></span></label>
              <label className="settings-toggle"><input type="checkbox" checked={allowPartialSave} onChange={(e) => setAllowPartialSave(e.target.checked)} /><span><strong>Let respondents save and resume later</strong><small>They get a link to come back and finish.</small></span></label>
              <label className="settings-toggle"><input type="checkbox" checked={quizMode} onChange={(e) => setQuizMode(e.target.checked)} /><span><strong>Quiz mode</strong><small>Enable scoring — set correct answers per question.</small></span></label>
              {quizMode ? (<label className="settings-toggle"><input type="checkbox" checked={showScore} onChange={(e) => setShowScore(e.target.checked)} /><span><strong>Show score after submission</strong><small>Respondent sees their score.</small></span></label>) : null}
              <label className="settings-toggle"><input type="checkbox" checked={shuffleQuestions} onChange={(e) => setShuffleQuestions(e.target.checked)} /><span><strong>Shuffle question order</strong><small>Each respondent sees the questions in a different order within each section. Sections, jump rules, titles and images keep their place. Your editor, responses and exports stay in the order you set.</small></span></label>
              {shuffleQuestions && questions.some((q) => normalizeConditions(q) !== null) ? (<p className="settings-note settings-note-warning" role="note">Some questions only appear based on other answers. With shuffling, such a question can come before the one it depends on and stays hidden until that question is answered.</p>) : null}
              {quizMode && !shuffleQuestions ? (<p className="settings-note" role="note">Tip: shuffle question order, and shuffle options on each question, to make answers harder to copy in a quiz.</p>) : null}
              <div className="question-field"><label htmlFor="s-response-notification">Email me about new responses</label><Select id="s-response-notification" value={responseNotification} onChange={(v) => setResponseNotification(v as "off" | "immediate" | "daily")} options={[{ value: "off", label: "Off" }, { value: "immediate", label: "Immediately" }, { value: "daily", label: "Daily digest" }]} /><small className="muted">Get notified by email when this form receives responses.</small></div>
              <label className="settings-toggle" style={collectEmail ? undefined : { opacity: 0.5 }}><input type="checkbox" checked={sendConfirmationEmail} disabled={!collectEmail} onChange={(e) => setSendConfirmationEmail(e.target.checked)} /><span><strong>Send respondents a confirmation email</strong><small>{collectEmail ? "Email respondents a copy of their submission." : "Turn on 'Collect email addresses' to enable."}</small></span></label>
            </SettingsGroup>
            <SettingsGroup title="Access & Schedule" description="When the form opens and closes" summary={`${scheduledPublishAt ? "Scheduled" : "Manual publish"} · ${scheduledCloseAt ? "Auto-close set" : "No close date"}`}>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                <div className="question-field" style={{ flex: 1, minWidth: 200 }}><label htmlFor="s-publish">Scheduled publish</label><DateTimePicker id="s-publish" value={scheduledPublishAt} onChange={setScheduledPublishAt} disabled={publishLocked} /><small className="muted">{publishLocked ? `Scheduling is paused — ${publishLockMessage}` : "Form becomes public at this time."}</small></div>
                <div className="question-field" style={{ flex: 1, minWidth: 200 }}><label htmlFor="s-close">Scheduled close</label><DateTimePicker id="s-close" value={scheduledCloseAt} onChange={setScheduledCloseAt} {...(scheduledPublishAt ? { min: scheduledPublishAt } : {})} /><small className="muted">Stops accepting responses at this time.</small></div>
              </div>
              <div className="question-field"><label htmlFor="s-response-editing">Let respondents edit their response</label><Select id="s-response-editing" value={responseEditing} onChange={(v) => setResponseEditing(v as "disabled" | "timed" | "until_close")} options={[{ value: "disabled", label: "Off" }, { value: "timed", label: "Allow editing for a few minutes" }, { value: "until_close", label: "Allow editing until the form closes" }]} /><small className="muted">Respondents can correct their own just-submitted response in the same session.</small></div>
              {responseEditing === "timed" ? (<div className="question-field"><label htmlFor="s-response-edit-minutes">Editing window (minutes)</label><input id="s-response-edit-minutes" type="number" min={1} max={1440} value={responseEditMinutes} onChange={(e) => setResponseEditMinutes(Math.max(1, Math.min(1440, Number(e.target.value) || 1)))} style={{ width: "100%", border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} /><small className="muted">How long after submitting a respondent can edit (1–1440).</small></div>) : null}
            </SettingsGroup>
            <SettingsGroup title="Presentation" description="What respondents see after submitting" summary={confirmationMessage ? "Custom message set" : "Default message"}>
              <div className="question-field"><label htmlFor="s-confirm">Confirmation message</label><textarea id="s-confirm" rows={3} value={confirmationMessage} onChange={(e) => setConfirmationMessage(e.target.value)} placeholder="Thanks for your response." /><small className="muted">Shown to respondents after they submit.</small></div>
            </SettingsGroup>
            <SettingsGroup title="Payments" description="Require a payment before respondents can submit" summary={paymentEnabled ? (paymentMode === "respondent" ? "Required · payer enters amount" : `Required · ₹${paymentAmountRupees || "0"}`) : "Off"}>
              {!paymentsAllowed ? (
                <div role="note" className="muted" style={{ border: "1px solid var(--color-warning-text)", background: "var(--color-warning-tint)", borderRadius: 10, padding: "10px 12px", marginBottom: 12 }}>
                  <p style={{ margin: 0 }}>Online card/UPI payments are limited to approved workspaces. Collect payments with the manual UPI option instead.</p>
                  {paymentWasEnabled ? (
                    <p style={{ margin: "8px 0 0", fontWeight: 600 }}>Payments were enabled on this form earlier. Respondents can't pay right now, and saving settings will turn payments off.</p>
                  ) : null}
                </div>
              ) : null}
              <label className="settings-toggle" style={!paymentsAllowed ? { opacity: 0.6 } : undefined}><input type="checkbox" checked={paymentsAllowed && paymentEnabled} disabled={!paymentsAllowed || manualUpiEnabled} onChange={(e) => { setPaymentEnabled(e.target.checked); if (e.target.checked) setPaymentTurnedOffNote(false); }} /><span><strong>Require payment to submit</strong><small>{manualUpiEnabled ? "Turn off manual UPI to use Razorpay." : "Respondents pay with Razorpay before their response is saved."}</small></span></label>
              {paymentsAllowed && paymentEnabled ? (
                <>
                  <div className="question-field">
                    <label htmlFor="s-payment-mode">Payment amount</label>
                    <Select id="s-payment-mode" value={paymentMode} onChange={(v) => setPaymentMode(v as "fixed" | "respondent")} options={[{ value: "fixed", label: "Fixed amount" }, { value: "respondent", label: "Respondent enters amount" }]} />
                    <small className="muted">{paymentMode === "respondent" ? "The respondent types the amount they pay (donations / pay-what-you-want)." : "Every respondent pays the same amount you set."}</small>
                  </div>
                  {paymentMode === "fixed" ? (
                    <div className="question-field">
                      <label htmlFor="s-payment-amount">Amount (₹)</label>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span aria-hidden="true" style={{ color: "var(--color-text-subtle)" }}>₹</span>
                        <input id="s-payment-amount" type="number" min={1} max={150000} step="0.01" inputMode="decimal" value={paymentAmountRupees} onChange={(e) => setPaymentAmountRupees(e.target.value)} placeholder="100" style={{ flex: 1, border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} />
                      </div>
                      <small className="muted">Fixed amount per response. Minimum ₹1 (up to ₹1,50,000).</small>
                    </div>
                  ) : (
                    <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                      <div className="question-field" style={{ flex: 1, minWidth: 160 }}>
                        <label htmlFor="s-payment-min">Minimum (₹, optional)</label>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span aria-hidden="true" style={{ color: "var(--color-text-subtle)" }}>₹</span>
                          <input id="s-payment-min" type="number" min={1} max={150000} step="0.01" inputMode="decimal" value={paymentMinRupees} onChange={(e) => setPaymentMinRupees(e.target.value)} placeholder="1" style={{ flex: 1, border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} />
                        </div>
                        <small className="muted">Lowest allowed. Defaults to ₹1 if blank.</small>
                      </div>
                      <div className="question-field" style={{ flex: 1, minWidth: 160 }}>
                        <label htmlFor="s-payment-max">Maximum (₹, optional)</label>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span aria-hidden="true" style={{ color: "var(--color-text-subtle)" }}>₹</span>
                          <input id="s-payment-max" type="number" min={1} max={150000} step="0.01" inputMode="decimal" value={paymentMaxRupees} onChange={(e) => setPaymentMaxRupees(e.target.value)} placeholder="1,50,000" style={{ flex: 1, border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} />
                        </div>
                        <small className="muted">Highest allowed. Defaults to ₹1,50,000 if blank.</small>
                      </div>
                    </div>
                  )}
                  <div className="question-field">
                    <label htmlFor="s-payment-description">Payment description (optional)</label>
                    <textarea id="s-payment-description" rows={2} maxLength={300} value={paymentDescription} onChange={(e) => setPaymentDescription(e.target.value)} placeholder="Shown to the respondent in Checkout." />
                    <small className="muted">Up to 300 characters.</small>
                  </div>
                  <small className="muted">Razorpay keys must be set on the server to collect live payments.</small>
                </>
              ) : null}
            </SettingsGroup>
            <SettingsGroup title="UPI payment (manual)" description="Collect payments directly to your UPI ID, no gateway needed" summary={manualUpiEnabled ? `On · ${upiId || "no UPI ID"}` : "Off"}>
              <div role="note" className="manual-upi-notice">
                Qivo can't confirm that money arrived. Compare each UTR with your bank or UPI app before marking a response Verified. Only use a UPI ID you are comfortable showing publicly.
              </div>
              <div role="note" className="manual-upi-notice">
                A seat is reserved as soon as a response is submitted, even before you verify the payment. Delete rejected responses to free their seats.
              </div>
              <label className="settings-toggle" style={manualUpiLocked && !manualUpiEnabled ? { opacity: 0.6 } : undefined}><input type="checkbox" checked={manualUpiEnabled} disabled={manualUpiLocked && !manualUpiEnabled} onChange={(e) => { const on = e.target.checked; setManualUpiEnabled(on); if (on && paymentEnabled) { setPaymentEnabled(false); setPaymentTurnedOffNote(true); } if (!on) setPaymentTurnedOffNote(false); }} /><span><strong>Accept manual UPI payments</strong><small>Respondents pay your UPI ID in their own UPI app, then enter the UTR{upiRequireScreenshot ? " and upload a screenshot" : ""}.</small></span></label>
              {manualUpiLocked && !manualUpiEnabled ? (<p role="note" className="muted" style={{ margin: 0, fontSize: "0.85em" }}>{manualUpiLockMessage} <a href="/plans" className="locked-hint-link">See plans</a></p>) : null}
              {paymentTurnedOffNote ? (<p role="status" className="muted">Online payments were turned off because a form can use only one payment method.</p>) : null}
              {manualUpiEnabled ? (
                <>
                  <div className="question-field"><label htmlFor="s-upi-id">UPI ID</label><input id="s-upi-id" type="text" autoComplete="off" maxLength={100} value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="name@bank" style={{ width: "100%", border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} /><small className="muted">Shown publicly to everyone who opens this form.</small></div>
                  <div className="question-field"><label htmlFor="s-upi-payee">Payee name</label><input id="s-upi-payee" type="text" autoComplete="off" maxLength={60} value={payeeName} onChange={(e) => setPayeeName(e.target.value)} placeholder="Name shown in the payer's UPI app" style={{ width: "100%", border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} /><small className="muted">Respondents compare this with the name their UPI app shows.</small></div>
                  <div className="question-field">
                    <label htmlFor="s-upi-amount">Amount ({"\u20B9"}, optional)</label>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span aria-hidden="true" style={{ color: "var(--color-text-subtle)" }}>{"\u20B9"}</span>
                      <input id="s-upi-amount" type="number" min={1} max={150000} step="0.01" inputMode="decimal" value={upiAmountRupees} onChange={(e) => setUpiAmountRupees(e.target.value)} placeholder="Leave empty to state the amount in the instructions" style={{ flex: 1, border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} />
                    </div>
                    <small className="muted">Fixed amount, ₹1 to ₹1,50,000.</small>
                  </div>
                  <div className="question-field"><label htmlFor="s-upi-instructions">Instructions (optional)</label><textarea id="s-upi-instructions" rows={3} maxLength={300} value={upiInstructions} onChange={(e) => setUpiInstructions(e.target.value)} placeholder="e.g. Pay the registration fee, then enter the UTR below." /><small className="muted">{upiInstructions.length}/300 · plain text only.</small></div>
                  <label className="settings-toggle"><input type="checkbox" checked={upiRequireScreenshot} onChange={(e) => setUpiRequireScreenshot(e.target.checked)} /><span><strong>Require payment screenshot</strong><small>The UTR is always required. A screenshot helps you verify faster.</small></span></label>
                </>
              ) : null}
            </SettingsGroup>
            <SettingsGroup title="Capacity" description="Cap the number of responses this form accepts" summary={capacityEnabled ? `Limited · ${capacityLimit || "0"} max` : "Unlimited"}>
              <label className="settings-toggle"><input type="checkbox" checked={capacityEnabled} onChange={(e) => setCapacityEnabled(e.target.checked)} /><span><strong>Limit the number of responses</strong><small>Stop accepting responses once the maximum is reached (e.g. event seats). Raise the limit later to reopen.</small></span></label>
              {capacityEnabled ? (
                <div className="question-field">
                  <label htmlFor="s-capacity-limit">Maximum responses</label>
                  <input id="s-capacity-limit" type="number" min={1} max={1000000} step={1} inputMode="numeric" value={capacityLimit} onChange={(e) => setCapacityLimit(e.target.value)} placeholder="120" style={{ width: "100%", border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} />
                  <small className="muted">The form shows "X of N seats left" and becomes fully booked at this count. Between 1 and 1,000,000.</small>
                </div>
              ) : null}
            </SettingsGroup>
          </form>
        </section>
      ) : null}

      {/* ── TAB: Appearance ── */}
      {activeTab === "appearance" ? (
        <section className="editor-card settings-card">
          <div className="editor-card-header">
            <div><p className="eyebrow">Appearance</p><h2>Theme &amp; branding</h2></div>
            <button className="secondary-button compact" type="button" onClick={(e) => void saveFormSettings(e)} disabled={savingSettings}>
              {savingSettings ? "Saving..." : "Save all"}
            </button>
          </div>

          <div className="appearance-layout">
            {/* Controls */}
            <div className="appearance-controls">
              {/* Cover image */}
              <div className="ap-field">
                <span className="field-label" id="a-cover-label">Cover image</span>
                <p className="field-help">Shown as a banner at the top of the form.</p>
                {form.status === "PUBLISHED" ? (
                  <div className="ap-file">
                    <input
                      id="a-cover-file"
                      className="ap-file-input"
                      type="file"
                      accept="image/*"
                      aria-labelledby="a-cover-label"
                      disabled={uploadingCover}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleCoverUpload(file);
                        e.target.value = "";
                      }}
                    />
                    <label htmlFor="a-cover-file" className="btn btn-secondary">
                      {uploadingCover ? "Uploading\u2026" : "Upload image"}
                    </label>
                    <span className="ap-file-name" title={coverImageUrl || undefined}>
                      {coverImageUrl ? coverFileName(coverImageUrl) : "No image selected"}
                    </span>
                    {coverImageUrl ? (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCoverImageUrl("")}>
                        Remove
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div className="ap-file">
                    <p className="field-help">Publish the form to upload a cover image, or paste an image URL below.</p>
                    {coverImageUrl ? (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCoverImageUrl("")}>
                        Remove
                      </button>
                    ) : null}
                  </div>
                )}
                {coverError ? <p className="submit-error ap-error" role="alert">{coverError}</p> : null}
                <input
                  className="input ap-url"
                  type="url"
                  aria-label="Cover image URL"
                  value={coverImageUrl}
                  onChange={(e) => setCoverImageUrl(e.target.value)}
                  placeholder="https://example.com/cover.jpg"
                />
              </div>

              <ColorPicker
                id="a-accent"
                showContrast
                label="Accent color"
                help="Overrides the workspace brand color for this form."
                value={accentColor}
                fallback={DEFAULT_ACCENT}
                onChange={setAccentColor}
                resetLabel="Reset to workspace color"
                placeholder="Workspace color"
              />

              <ColorPicker
                id="a-bg"
                label="Background color"
                value={backgroundColor}
                fallback="#f8fafc"
                onChange={setBackgroundColor}
                placeholder="Default"
              />

              {/* Font */}
              <div className="ap-field">
                <label className="field-label" htmlFor="a-font">Font</label>
                <FontPicker id="a-font" value={fontFamily} onChange={setFontFamily} />
              </div>
            </div>
            {/* Live preview */}
            <AppearancePreview
              title={form.title}
              coverImageUrl={coverImageUrl}
              accentColor={accentColor}
              backgroundColor={backgroundColor}
              fontFamily={fontFamily}
            />
          </div>
        </section>
      ) : null}

    </main>
  );
}

/** File name shown next to the cover picker: the last path segment of the image URL. */
function coverFileName(url: string): string {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : url;
  } catch {
    return url;
  }
}

/**
 * Scaled-down live preview of the public form header + a sample question,
 * reusing resolveTheme + ensureFontLoaded so it matches the real public form.
 * It intentionally resolves the per-form theme only (no workspace primaryColor);
 * the caption notes that the workspace brand color applies on the live form.
 */
function AppearancePreview({
  title,
  coverImageUrl,
  accentColor,
  backgroundColor,
  fontFamily,
}: {
  title: string;
  coverImageUrl: string;
  accentColor: string;
  backgroundColor: string;
  fontFamily: string;
}) {
  const resolved = resolveTheme({
    ...(coverImageUrl ? { coverImageUrl } : {}),
    ...(accentColor ? { accentColor } : {}),
    ...(backgroundColor ? { backgroundColor } : {}),
    ...(fontFamily ? { fontFamily } : {}),
  });
  ensureFontLoaded(fontFamily || undefined);
  const previewAccent = resolved.accent ?? DEFAULT_ACCENT;

  return (
    <div className="appearance-preview">
      <p className="eyebrow" style={{ marginBottom: 8 }}>Live preview</p>
      <div
        style={{
          border: "1px solid var(--color-border)",
          borderRadius: 12,
          padding: 16,
          background: resolved.background ?? "#ffffff",
          ...(resolved.fontFamily ? { fontFamily: resolved.fontFamily } : {}),
        }}
      >
        {resolved.coverImageUrl ? (
          <img
            src={resolved.coverImageUrl}
            alt=""
            style={{ width: "100%", height: "auto", borderRadius: 8, marginBottom: 12, objectFit: "cover" }}
          />
        ) : null}
        <h3 style={{ margin: "0 0 12px" }}>{title || "Form title"}</h3>
        <div className="question-field" style={{ marginBottom: 12 }}>
          <label><span className="question-label">Sample question</span></label>
          <input type="text" placeholder="Your answer..." disabled style={{ width: "100%", border: "1px solid var(--color-border-strong)", borderRadius: 10, padding: "10px 12px" }} />
        </div>
        <button type="button" className="submit-button is-preview-only" style={{ background: previewAccent, color: readableTextOn(previewAccent), maxWidth: 200 }} aria-disabled="true" tabIndex={-1} onClick={(e) => e.preventDefault()}>
          Submit response
        </button>
      </div>
      <small className="muted" style={{ display: "block", marginTop: 8 }}>
        Workspace brand color is applied on the live form.
      </small>
    </div>
  );
}

// ─── Question Card ────────────────────────────────────────────────────────────

/**
 * Editor-only helper: replaces each `{{id}}` token in a raw label with the
 * referenced question's label wrapped in brackets, e.g.
 * `Confirm {{question_x}}'s size` -> `Confirm [Team captain name]'s size`.
 * Unknown ids become `[unknown reference]`. This gives the author a readable
 * sense of the token without live answers; it never reaches respondents.
 */
function previewLabelWithPlaceholders(label: string, allQuestions: Question[]): string {
  // `.replace` with a fresh call manages the global regex's lastIndex safely.
  return stripRichText(label).replace(PIPING_TOKEN_RE, (_match, id: string) => {
    const ref = allQuestions.find((q) => q.id === id);
    return ref ? `[${stripRichText(ref.label).trim() || "Untitled question"}]` : "[unknown reference]";
  });
}

function QuestionCard({
  question,
  index,
  displayNum,
  saving,
  isDragOver,
  isDragging,
  allQuestions,
  isQuizMode,
  isActive,
  sectionCount,
  sectionRuleCount,
  conditionComesLater = false,
  onActivate,
  onHover,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onChange,
  onDelete,
  onDuplicate,
  onMove,
  onEditSectionLogic,
  onAddImage,
  uploadBlockImage,
  imageUploadPercent = null,
  imageError = "",
  saveFailure = "",
}: {
  question: Question;
  index: number;
  /** 1-based number among answerable questions; null for display blocks. */
  displayNum: number | null;
  total: number;
  saving: boolean;
  isDragOver: boolean;
  isDragging: boolean;
  allQuestions: Question[];
  isQuizMode: boolean;
  isActive: boolean;
  /** Number of sections in the form. */
  sectionCount: number;
  /** Number of skip-logic rules on this question's section. */
  sectionRuleCount: number;
  /** The question's condition uses a question that now comes after it. */
  conditionComesLater?: boolean;
  onActivate: () => void;
  onHover: (hovering: boolean) => void;
  onDragStart: () => void;
  onDragOver: (e: DragEvent<HTMLElement>) => void;
  onDrop: (e: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onChange: (id: string, patch: Partial<Question>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  /** Move within the question's section by one step (-1 up, +1 down). */
  onMove: (delta: -1 | 1) => void;
  /** Open the skip-logic editor of this question's section. */
  onEditSectionLogic: () => void;
  /** Opens the image file picker for this card (add or change). */
  onAddImage?: () => void;
  /** Uploads one gallery image of a title-and-description block. */
  uploadBlockImage?: (file: File, onProgress: (percent: number) => void) => Promise<string>;
  /** Upload progress (0-100) while this card's image uploads, else null. */
  imageUploadPercent?: number | null;
  imageError?: string;
  /** Why the last save of this question failed ("" when it did not). */
  saveFailure?: string;
}) {
  const isChoice = CHOICE_TYPES.has(question.type);
  const isRating = RATING_TYPES.has(question.type);
  const answerable = isAnswerable(question);
  const hasTokens = question.label.match(PIPING_TOKEN_RE) !== null;
  // Rich text (bold/italic/underline/link) for titles and descriptions; image blocks have none.
  const richLabel = question.type !== "IMAGE_BLOCK";
  // The formatting toolbar of the title renders in this slot (between the title and the type select on phones).
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
  // Image blocks keep a plain title; it grows with its text.
  const plainTitleRef = useRef<HTMLTextAreaElement | null>(null);
  useAutoGrow(plainTitleRef, question.label, { minRows: 1 });
  const issues = validateQuestion(question);
  const issueFor = (field: FieldIssue["field"], index?: number) =>
    issues.find((i) => i.field === field && i.index === index && i.kind === "too_long");

  // Rows that stay hidden until asked for (or already in use).
  const [showDesc, setShowDesc] = useState(Boolean(question.description) || freshQuestionIds.has(question.id));
  const [showRef, setShowRef] = useState(hasTokens);
  const [conditionSignal, setConditionSignal] = useState(0);

  const answerableAll = answerableQuestions(allQuestions);
  // Only questions BEFORE this one can be piped or used in conditions.
  const earlierQuestions = answerableAll.filter(
    (q) => q.id !== question.id && !isGridType(q.type) && allQuestions.indexOf(q) < allQuestions.indexOf(question),
  );
  const conditionCount = normalizeConditions(question)?.rules.length ?? 0;

  // "Other" is free text, so it exists for multiple choice and checkboxes only.
  const allowsOther = question.type === "SINGLE_CHOICE" || question.type === "MULTIPLE_CHOICE";
  const otherOn = question.settings?.allowOther === true;
  const shuffleOn = isChoice && question.settings?.shuffleOptions === true;

  function setAllowOther(on: boolean) {
    onChange(question.id, { settings: { ...question.settings, allowOther: on } });
  }

  function setShuffleOptions(on: boolean) {
    onChange(question.id, { settings: { ...question.settings, shuffleOptions: on } });
  }

  function changeType(newType: QuestionType) {
    // Preserve compatible data, reset type-specific fields
    const patch: Partial<Question> = { type: newType };
    // Reset options if switching away from choice types
    if (!CHOICE_TYPES.has(newType) && CHOICE_TYPES.has(question.type)) {
      patch.options = undefined;
    }
    // Add default options if switching TO choice types
    if (CHOICE_TYPES.has(newType) && !question.options?.length) {
      patch.options = [{ value: "option_1", label: "Option 1" }];
    }
    // Reset settings for rating/scale
    if (RATING_TYPES.has(newType) && question.settings?.min === undefined) {
      patch.settings = { ...question.settings, min: 1, max: newType === "LINEAR_SCALE" ? 10 : 5 };
    }
    if (isGridType(newType) && !question.settings?.rows?.length) {
      patch.settings = { ...question.settings, ...defaultSettingsFor(newType) };
    }
    // SIGNATURE reads no settings; clear any leftover FILE_UPLOAD
    // settings for tidiness (they would be inert otherwise).
    if (newType === "SIGNATURE") {
      patch.settings = undefined;
    }
    // A dropdown cannot take free text, so drop "Other" when switching to it.
    if (newType === "DROPDOWN" && question.settings?.allowOther) {
      patch.settings = { ...(patch.settings ?? question.settings), allowOther: false };
    }
    onChange(question.id, patch);
  }

  const menuItems: PopoverMenuItem[] = [
    { id: "description", label: "Description", onSelect: () => setShowDesc(true), hidden: !answerable },
    {
      id: "reference",
      label: "Insert answer reference",
      onSelect: () => setShowRef(true),
      disabled: earlierQuestions.length === 0,
      hidden: !answerable,
    },
    {
      id: "condition",
      label: conditionCount > 0 ? "Edit condition" : "Add condition",
      onSelect: () => setConditionSignal((n) => n + 1),
      disabled: conditionCount === 0 && earlierQuestions.length === 0,
      hidden: !answerable,
    },
    {
      id: "section-logic",
      label: "Go to section based on answer",
      onSelect: onEditSectionLogic,
      hidden: !answerable || sectionCount <= 1,
    },
    { id: "image", label: question.imageUrl ? "Change image" : "Add image", onSelect: onAddImage, hidden: !onAddImage || !answerable },
    {
      id: "shuffle-options",
      label: "Shuffle option order",
      checked: shuffleOn,
      onSelect: () => setShuffleOptions(!shuffleOn),
      hidden: !isChoice,
    },
  ];

  const titleText = previewLabelWithPlaceholders(question.label, allQuestions) || "Untitled question";
  const untitled = !stripRichText(question.label).trim() && question.type !== "IMAGE_BLOCK";

  return (
    <article
      className={`editor-question ${isDragOver ? "drag-over" : ""} ${isDragging ? "dragging" : ""} ${isActive ? "active-card" : "inactive-card"}`}
      draggable={!isActive}
      onDragStart={(e) => { if ((e.target as HTMLElement).closest("input, textarea, select")) { e.preventDefault(); return; } onDragStart(); }}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onClick={onActivate}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      data-question-id={question.id}
      style={{ cursor: isDragging ? "grabbing" : isActive ? "default" : "pointer" }}
    >
      {/* Grip: the open card is only draggable from here; Arrow Up/Down reorders from the keyboard. */}
      <div
        className="editor-question-grip"
        role="button"
        tabIndex={isActive ? 0 : -1}
        title="Drag to reorder (or use Arrow Up / Arrow Down)"
        aria-label={`Reorder question ${index + 1}`}
        draggable={isActive}
        onDragStart={(e) => {
          if (!isActive) return;
          e.dataTransfer.setData("text/plain", question.id);
          const card = e.currentTarget.closest(".editor-question");
          if (card) e.dataTransfer.setDragImage(card, 16, 16);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            e.stopPropagation();
            onMove(e.key === "ArrowUp" ? -1 : 1);
          }
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <GripIcon />
      </div>

      <div className="editor-question-body">
        {/* ── Collapsed view: compact summary ── */}
        {!isActive ? (
          <button type="button" className="editor-question-summary" onClick={onActivate}>
            {/* Two columns: a fixed number gutter (empty for blocks) and one text column
                shared by the title, thumbnail and sub-label so they align on every row. */}
            <span className="editor-question-index-slot">
              {displayNum !== null ? (
                <span className="editor-question-index" aria-label={`Question ${displayNum}`}>{displayNum}</span>
              ) : null}
            </span>
            <span className="editor-question-summary-head">
              <span className={`editor-question-summary-title${untitled ? " is-untitled" : ""}`}>
                {answerable ? titleText : stripRichText(question.label) || (question.type === "IMAGE_BLOCK" ? "Image" : "Untitled title")}
                {question.required ? <span className="editor-required-mark" aria-label="required"> *</span> : null}
              </span>
              <span className="editor-question-badges">
                {conditionCount > 0 ? <span className="editor-badge">Condition</span> : null}
                {conditionComesLater ? <span className="editor-badge is-error" role="alert">Condition refers to a question that now comes later</span> : null}
                {sectionRuleCount > 0 ? <span className="editor-badge">Logic</span> : null}
                {question.imageUrl && question.type !== "IMAGE_BLOCK" ? <span className="editor-badge">Image</span> : null}
              </span>
            </span>
            {question.imageUrl ? (
              <img className="editor-summary-thumb" src={question.imageUrl} alt="" loading="lazy" />
            ) : null}
            {isChoice ? (
              <span className={`editor-question-summary-options${(question.options ?? []).length > 12 ? " is-compact" : ""}`}>
                {(question.options ?? []).map((o) => (
                  <span key={o.value} className="editor-summary-option">
                    <span className={`editor-option-marker ${question.type === "MULTIPLE_CHOICE" ? "is-square" : ""}`} aria-hidden="true" />
                    {o.label}
                  </span>
                ))}
              </span>
            ) : (
              <span className="editor-question-summary-type">
                <QuestionTypeIcon type={question.type} size={14} />
                {QUESTION_TYPE_LABELS[question.type]}
              </span>
            )}
          </button>
        ) : null}

        {/* ── Active view: full editing controls ── */}
        {isActive ? (
          <>
            {/* Title row: title + image + type */}
            <div className="editor-question-top">
              {richLabel ? (
                <RichTextField
                  variant="inline"
                  id={`editor-label-${question.id}`}
                  className="editor-question-title"
                  value={question.label}
                  onChange={(label) => onChange(question.id, { label })}
                  ariaLabel={answerable ? "Question title" : "Title"}
                  describedBy={issueFor("label") ? `editor-label-count-${question.id}` : undefined}
                  placeholder={answerable ? "Untitled question" : "Untitled title"}
                  invalid={Boolean(issueFor("label"))}
                  toolbarSlot={toolbarSlot}
                  autoFocus
                />
              ) : (
                <textarea
                  id={`editor-label-${question.id}`}
                  ref={plainTitleRef}
                  className={`editor-question-title editor-autogrow${issueFor("label") ? " is-over-limit" : ""}`}
                  rows={1}
                  aria-label="Title"
                  aria-invalid={issueFor("label") ? true : undefined}
                  aria-describedby={issueFor("label") ? `editor-label-count-${question.id}` : undefined}
                  placeholder="Image"
                  value={question.label}
                  // A title is one line: Enter does not add a line break and pasted breaks become spaces.
                  onChange={(e) => onChange(question.id, { label: e.target.value.replace(/\r?\n/g, " ") })}
                  onClick={(e) => e.stopPropagation()}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                />
              )}
              {onAddImage && answerable ? (
                <button
                  type="button"
                  className="editor-icon-btn"
                  aria-label={question.imageUrl ? "Change image" : "Add image"}
                  title={question.imageUrl ? "Change image" : "Add image"}
                  onClick={(e) => { e.stopPropagation(); onAddImage(); }}
                >
                  <ImageIcon />
                </button>
              ) : null}
              {answerable ? (
                <QuestionTypeSelect
                  value={question.type}
                  types={(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).filter((t) => isAnswerable({ type: t }))}
                  labels={QUESTION_TYPE_LABELS}
                  onChange={changeType}
                />
              ) : question.type === "TEXT_BLOCK" ? null : (
                <span className="editor-badge">{QUESTION_TYPE_LABELS[question.type]}</span>
              )}
              {richLabel ? <div ref={setToolbarSlot} className="editor-question-toolbar-slot" /> : null}
            </div>

            <LimitCounter id={`editor-label-count-${question.id}`} noun={answerable ? "Question text" : "Title"} length={question.label.length} limit={QUESTION_LABEL_MAX} />
            {saveFailure ? (
              <p className="limit-save-failure" role="alert" data-testid="question-save-failure">Not saved: {saveFailure}</p>
            ) : null}
            {/* Title-and-description block: body text */}
            {question.type === "TEXT_BLOCK" ? (
              <RichTextField
                variant="block"
                id={`editor-description-${question.id}`}
                className="editor-question-desc"
                value={question.description ?? ""}
                onChange={(v) => onChange(question.id, { description: v || null })}
                ariaLabel="Description"
                placeholder="Description (optional)"
                invalid={Boolean(issueFor("description"))}
              />
            ) : null}

            {question.type === "TEXT_BLOCK" ? <LimitCounter noun="Description" length={(question.description ?? "").length} limit={TEXT_BLOCK_DESCRIPTION_MAX} /> : null}
            {question.type === "TEXT_BLOCK" && uploadBlockImage ? (
              <BlockGalleryEditor
                images={getBlockImages(question)}
                upload={uploadBlockImage}
                onChange={(images: BlockImage[]) =>
                  onChange(question.id, {
                    settings: { ...question.settings, images },
                    // A legacy single image is now part of the gallery.
                    ...(question.imageUrl ? { imageUrl: null, imageAlign: undefined, imageWidth: undefined, imageCaption: null } : {}),
                  })}
              />
            ) : null}
            {/* Description */}
            {answerable && showDesc ? (
              <div className="editor-desc-row">
              <div className="editor-desc-field">
                <RichTextField
                  variant="block"
                  id={`editor-description-${question.id}`}
                  className="editor-question-desc"
                  value={question.description ?? ""}
                  onChange={(v) => onChange(question.id, { description: v || null })}
                  ariaLabel="Description"
                  placeholder="Description (optional)"
                  invalid={Boolean(issueFor("description"))}
                />
              </div>
              <button
                type="button"
                className="editor-desc-remove"
                aria-label="Remove description"
                title="Remove description"
                onClick={(e) => { e.stopPropagation(); onChange(question.id, { description: null }); setShowDesc(false); }}
              >
                {"\u2715"}
              </button>
              </div>
            ) : null}

            {answerable && showDesc ? <LimitCounter noun="Description" length={(question.description ?? "").length} limit={QUESTION_DESCRIPTION_MAX} /> : null}
            {/* Inline image (questions) or the image itself (image blocks) */}
            {question.type !== "TEXT_BLOCK" && onAddImage ? (
              question.imageUrl ? (
                <QuestionImageEditor
                  question={question}
                  onChange={onChange}
                  onPick={onAddImage}
                  uploadPercent={imageUploadPercent}
                  error={imageError}
                />
              ) : question.type === "IMAGE_BLOCK" ? (
                <div className="editor-image-drop">
                  <button
                    type="button"
                    className="secondary-button compact"
                    disabled={imageUploadPercent !== null}
                    onClick={(e) => { e.stopPropagation(); onAddImage(); }}
                  >
                    <ImageIcon size={16} /> {imageUploadPercent !== null ? `Uploading... ${imageUploadPercent}%` : "Upload image"}
                  </button>
                  <small className="muted">PNG, JPG, GIF or WebP, up to 5 MB.</small>
                  {imageError ? <p className="submit-error" role="alert">{imageError}</p> : null}
                </div>
              ) : imageUploadPercent !== null || imageError ? (
                <div className="editor-image-status">
                  {imageUploadPercent !== null ? <small className="muted">Uploading... {imageUploadPercent}%</small> : null}
                  {imageError ? <p className="submit-error" role="alert">{imageError}</p> : null}
                </div>
              ) : null
            ) : null}

            {/* Answer piping: insert a reference to an EARLIER question's answer */}
            {answerable && (showRef || hasTokens) ? (
              <div className="editor-question-ref">
                <span onClick={(e) => e.stopPropagation()} title={earlierQuestions.length === 0 ? "Add questions above first" : "Insert answer reference"} style={{ display: "inline-block", minWidth: 220 }}>
                  <Select
                    // Value stays empty so the same reference can be inserted again.
                    value=""
                    size="sm"
                    disabled={earlierQuestions.length === 0}
                    aria-label="Insert answer reference"
                    placeholder="Insert answer reference"
                    onChange={(id) => {
                      if (!id) return;
                      const sep = question.label && !question.label.endsWith(" ") ? " " : "";
                      onChange(question.id, { label: `${question.label}${sep}{{${id}}}` });
                    }}
                    wrap
                    options={earlierQuestions.map((q) => ({ value: q.id, label: questionOptionLabel(q.label, questionNumber(answerableAll, q.id)) }))}
                  />
                </span>
                {hasTokens ? (
                  <p className="muted" style={{ fontSize: "0.78rem", marginTop: 6 }}>
                    Preview: {previewLabelWithPlaceholders(question.label, allQuestions)}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Choice options editor */}
            {isChoice ? (
              <ChoiceOptionsEditor
                type={question.type}
                options={question.options ?? []}
                questionId={question.id}
                allowsOther={allowsOther}
                otherOn={otherOn}
                shuffleOn={shuffleOn}
                onOptionsChange={(options) => onChange(question.id, { options })}
                onAllowOther={setAllowOther}
                onShuffleOff={() => setShuffleOptions(false)}
              />
            ) : null}

            {/* Scale / rating settings */}
            {isRating ? (
              <div style={{ display: "flex", gap: 16, marginTop: 14, alignItems: "center", flexWrap: "wrap" }} onClick={(e) => e.stopPropagation()}>
                {question.type === "LINEAR_SCALE" ? (
                  <>
                    <div>
                      <label htmlFor={`${question.id}-scale-min`} style={{ display: "block", fontSize: "0.82rem", fontWeight: 750, marginBottom: 4 }}>From</label>
                      <Select
                        id={`${question.id}-scale-min`}
                        size="sm"
                        fullWidth={false}
                        value={String(question.settings?.min ?? 1)}
                        onChange={(v) => onChange(question.id, { settings: { ...question.settings, min: Number(v) } })}
                        options={[{ value: "0", label: "0" }, { value: "1", label: "1" }]}
                      />
                    </div>
                    <div>
                      <label htmlFor={`${question.id}-scale-max`} style={{ display: "block", fontSize: "0.82rem", fontWeight: 750, marginBottom: 4 }}>To</label>
                      <Select
                        id={`${question.id}-scale-max`}
                        size="sm"
                        fullWidth={false}
                        value={String(question.settings?.max ?? 10)}
                        onChange={(v) => onChange(question.id, { settings: { ...question.settings, max: Number(v) } })}
                        options={[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ value: String(n), label: String(n) }))}
                      />
                    </div>
                    <div>
                      <label style={{ display: "block", fontSize: "0.82rem", fontWeight: 750, marginBottom: 4 }}>Low label</label>
                      <input
                        type="text"
                        value={question.settings?.minLabel ?? ""}
                        maxLength={100}
                        onChange={(e) => onChange(question.id, { settings: { ...question.settings, minLabel: e.target.value } })}
                        placeholder="e.g. Not at all"
                        style={{ width: 120, border: "1px solid var(--color-border-strong)", borderRadius: 8, padding: "8px 10px" }}
                      />
                    </div>
                    <div>
                      <label style={{ display: "block", fontSize: "0.82rem", fontWeight: 750, marginBottom: 4 }}>High label</label>
                      <input
                        type="text"
                        value={question.settings?.maxLabel ?? ""}
                        maxLength={100}
                        onChange={(e) => onChange(question.id, { settings: { ...question.settings, maxLabel: e.target.value } })}
                        placeholder="e.g. Extremely"
                        style={{ width: 120, border: "1px solid var(--color-border-strong)", borderRadius: 8, padding: "8px 10px" }}
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <label htmlFor={`${question.id}-stars`} style={{ display: "block", fontSize: "0.82rem", fontWeight: 750, marginBottom: 4 }}>Stars</label>
                    <Select
                      id={`${question.id}-stars`}
                      size="sm"
                      fullWidth={false}
                      value={String(question.settings?.max ?? 5)}
                      onChange={(v) => onChange(question.id, { settings: { ...question.settings, min: 1, max: Number(v) } })}
                      options={[3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ value: String(n), label: String(n) }))}
                    />
                    <span className="muted" aria-hidden="true" style={{ marginLeft: 10, color: "var(--color-warning-text)", letterSpacing: 2 }}>
                      {"\u2605".repeat(Math.min(10, Math.max(3, question.settings?.max ?? 5)))}
                    </span>
                  </div>
                )}
              </div>
            ) : null}
            {question.type === "TIME" ? (
              <div style={{ marginTop: 14 }}>
                <input type="time" disabled aria-label="Time answer preview" style={{ border: "1px solid var(--color-border-strong)", borderRadius: 8, padding: "8px 10px", background: "var(--color-surface-sunken)", color: "var(--color-text-subtle)" }} />
              </div>
            ) : null}
            {isGridType(question.type) ? <GridEditor question={question} onChange={onChange} /> : null}
            {/* File upload settings */}
            {question.type === "FILE_UPLOAD" ? (
              <div style={{marginTop: 14}}>
                <label style={{display: "block", fontSize: "0.82rem", fontWeight: 750, marginBottom: 8}}>File upload settings</label>
                <div style={{display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start"}}>
                  <div>
                    <label style={{display: "block", fontSize: "0.75rem", color: "var(--color-text-subtle)", marginBottom: 4}}>Max size (MB)</label>
                    <input
                      type="number"
                      value={question.settings?.maxFileSizeMB ?? 5}
                      min={1}
                      max={50}
                      onChange={(e) => onChange(question.id, { settings: { ...question.settings, maxFileSizeMB: Number(e.target.value) } })}
                      style={{width: 80, border: "1px solid var(--color-border-strong)", borderRadius: 8, padding: "8px 10px"}}
                    />
                  </div>
                  <div>
                    <label style={{display: "block", fontSize: "0.75rem", color: "var(--color-text-subtle)", marginBottom: 4}}>Allowed file types</label>
                    <div style={{display: "flex", flexDirection: "column", gap: 6}}>
                      {([
                        { label: "Images (jpg, png, gif, webp\u2026)", mime: "image/*" },
                        { label: "PDF", mime: "application/pdf" },
                        { label: "Word (.docx)", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
                        { label: "Word legacy (.doc)", mime: "application/msword" },
                        { label: "Excel (.xlsx)", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
                        { label: "Excel legacy (.xls)", mime: "application/vnd.ms-excel" },
                        { label: "PowerPoint (.pptx)", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
                        { label: "PowerPoint legacy (.ppt)", mime: "application/vnd.ms-powerpoint" },
                      ]).map(({ label, mime }) => {
                        const allowed = question.settings?.allowedFileTypes ?? [];
                        const checked = allowed.includes(mime);
                        return (
                          <label key={mime} style={{display: "flex", alignItems: "center", gap: 8, fontSize: "0.82rem", cursor: "pointer"}}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const current = question.settings?.allowedFileTypes ?? [];
                                const next = e.target.checked
                                  ? [...current, mime]
                                  : current.filter((t) => t !== mime);
                                onChange(question.id, { settings: { ...question.settings, allowedFileTypes: next } });
                              }}
                            />
                            {label}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <p className="muted" style={{marginTop: 6, fontSize: "0.75rem"}}>
                  Select which file types respondents may upload.
                </p>
              </div>
            ) : null}

            {/* Multi-entry preview */}
            {question.type === "MULTI_ENTRY" ? (
              <div style={{ marginTop: 14 }}>
                <div style={{ display: "grid", gap: 8 }}>
                  <input
                    type="text"
                    disabled
                    placeholder="Entry 1"
                    style={{
                      border: "1px solid var(--color-border-strong)",
                      borderRadius: 10,
                      padding: "10px 12px",
                      background: "var(--color-surface-sunken)",
                      color: "var(--color-text-subtle)",
                      width: "100%",
                    }}
                  />
                </div>
                <span
                  style={{
                    display: "inline-block",
                    marginTop: 8,
                    fontSize: "0.82rem",
                    color: "var(--color-text-subtle)",
                    cursor: "default",
                  }}
                >
                  + Add another
                </span>
              </div>
            ) : null}

            {/* Signature preview (static placeholder, no live canvas) */}
            {question.type === "SIGNATURE" ? (
              <div style={{ marginTop: 14 }}>
                <div
                  style={{
                    border: "2px dashed var(--color-border-strong)",
                    borderRadius: 12,
                    padding: "24px 16px",
                    textAlign: "center",
                    background: "var(--color-surface-sunken)",
                  }}
                >
                  <p style={{ margin: "0 0 4px", color: "var(--color-text-muted)", fontWeight: 600 }}>Signature</p>
                  <p style={{ margin: 0, color: "var(--color-text-subtle)", fontSize: "0.82rem" }}>Respondent signs here</p>
                </div>
              </div>
            ) : null}

            {/* Quiz mode: correct answer + points */}
            {isQuizMode && answerable ? (
              <div style={{ marginTop: 14, padding: "12px 14px", background: "var(--color-success-tint)", border: "1px solid var(--color-success-text)", borderRadius: 10 }}>
                <span style={{ fontSize: "0.78rem", fontWeight: 750, color: "var(--color-success-text)", display: "block", marginBottom: 10 }}>
                  Quiz scoring
                </span>
                <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <label style={{ display: "block", fontSize: "0.75rem", color: "var(--color-text-subtle)", marginBottom: 4 }}>Correct answer</label>
                    {question.options ? (
                      <Select
                        size="sm"
                        aria-label="Correct answer"
                        value={question.settings?.correctAnswer ?? ""}
                        onChange={(v) => onChange(question.id, { settings: { ...question.settings, correctAnswer: v || undefined } })}
                        options={[{ value: "", label: "Not set" }, ...question.options.map((o) => ({ value: o.value, label: o.label }))]}
                      />
                    ) : (
                      <input
                        type="text"
                        value={question.settings?.correctAnswer ?? ""}
                        onChange={(e) => onChange(question.id, { settings: { ...question.settings, correctAnswer: e.target.value || undefined } })}
                        placeholder="Correct value..."
                        style={{ width: "100%", border: "1px solid var(--color-success-text)", borderRadius: 8, padding: "8px 10px", fontSize: "0.85rem" }}
                      />
                    )}
                  </div>
                  <div style={{ width: 80 }}>
                    <label style={{ display: "block", fontSize: "0.75rem", color: "var(--color-text-subtle)", marginBottom: 4 }}>Points</label>
                    <input
                      type="number"
                      value={question.settings?.points ?? 1}
                      min={0}
                      max={100}
                      onChange={(e) => onChange(question.id, { settings: { ...question.settings, points: Number(e.target.value) } })}
                      style={{ width: "100%", border: "1px solid var(--color-success-text)", borderRadius: 8, padding: "8px 10px", textAlign: "center" }}
                    />
                  </div>
                </div>
              </div>
            ) : null}

            {/* Conditional logic */}
            {answerable ? (
              <ConditionEditor
                question={question}
                allQuestions={answerableAll.filter((q) => !isGridType(q.type))}
                numberingList={answerableAll}
                onChange={onChange}
                openSignal={conditionSignal}
              />
            ) : null}

            {/* Section logic summary */}
            {answerable && sectionRuleCount > 0 ? (
              <div className="editor-logic-summary">
                <span>Section logic: {sectionRuleCount} rule{sectionRuleCount !== 1 ? "s" : ""}</span>
                <button type="button" className="editor-link-btn" onClick={(e) => { e.stopPropagation(); onEditSectionLogic(); }}>
                  Edit
                </button>
              </div>
            ) : null}

            {/* Footer */}
            <div className="editor-question-footer">
              <button
                type="button"
                className="editor-icon-btn"
                aria-label="Duplicate question"
                title="Duplicate"
                disabled={saving}
                onClick={(e) => { e.stopPropagation(); onDuplicate(); }}
              >
                <DuplicateIcon />
              </button>
              <button
                type="button"
                className="editor-icon-btn"
                aria-label="Delete question"
                title="Delete"
                disabled={saving}
                onClick={(e) => { e.stopPropagation(); onDelete(); }}
              >
                <TrashIcon />
              </button>
              {answerable ? (
                <>
                  <span className="editor-footer-divider" aria-hidden="true" />
                  <span id={`editor-required-${question.id}`} className="editor-required-label">Required</span>
                  <button
                    type="button"
                    role="switch"
                    className="editor-switch"
                    aria-checked={question.required}
                    aria-labelledby={`editor-required-${question.id}`}
                    onClick={(e) => { e.stopPropagation(); onChange(question.id, { required: !question.required }); }}
                  >
                    <span className="editor-switch-thumb" />
                  </button>
                </>
              ) : null}
              {menuItems.some((item) => !item.hidden) ? (
                <PopoverMenu
                  label="More options"
                  trigger={<KebabIcon />}
                  items={menuItems}
                  triggerClassName="editor-icon-btn"
                />
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </article>
  );
}

// ─── Question image editor ────────────────────────────────────────────────────

/** Image of a question or image block with its align/change/remove/caption menu. */
function QuestionImageEditor({
  question,
  onChange,
  onPick,
  uploadPercent,
  error,
}: {
  question: Question;
  onChange: (id: string, patch: Partial<Question>) => void;
  onPick: () => void;
  uploadPercent: number | null;
  error: string;
}) {
  const [showCaption, setShowCaption] = useState(Boolean(question.imageCaption));
  const align = question.imageAlign ?? "LEFT";
  const items: PopoverMenuItem[] = [
    { id: "left", label: "Left align", checked: align === "LEFT", onSelect: () => onChange(question.id, { imageAlign: "LEFT" }) },
    { id: "center", label: "Center align", checked: align === "CENTER", onSelect: () => onChange(question.id, { imageAlign: "CENTER" }) },
    { id: "right", label: "Right align", checked: align === "RIGHT", onSelect: () => onChange(question.id, { imageAlign: "RIGHT" }) },
    ...IMAGE_SIZES.map((size): PopoverMenuItem => ({
      id: `size-${size.id}`,
      label: `Size: ${size.label}`,
      checked: (question.imageWidth ?? null) === size.width,
      onSelect: () => onChange(question.id, { imageWidth: size.width ?? undefined }),
    })),
    { id: "change", label: "Change", onSelect: onPick },
    {
      id: "remove",
      label: "Remove",
      onSelect: () => {
        setShowCaption(false);
        onChange(question.id, { imageUrl: null, imageAlign: undefined, imageWidth: undefined, imageCaption: null });
      },
    },
    { id: "caption", label: "Add a caption", onSelect: () => setShowCaption(true), hidden: showCaption },
  ];
  return (
    <div className="editor-image" data-align={align} onClick={(e) => e.stopPropagation()}>
      <div className="editor-image-frame">
        <PopoverMenu
          label="Image options"
          trigger={<img src={question.imageUrl ?? ""} alt={question.imageCaption || stripRichText(question.label) || "Question image"} />}
          items={items}
          triggerClassName="editor-image-trigger"
        />
        <div className="editor-image-kebab">
          <PopoverMenu
            label="Image menu"
            trigger={<KebabIcon size={20} />}
            items={items}
            triggerClassName="editor-image-kebab-btn"
          />
        </div>
      </div>
      {uploadPercent !== null ? <small className="muted">Uploading... {uploadPercent}%</small> : null}
      {showCaption || question.imageCaption ? (
        <input
          type="text"
          className="editor-image-caption"
          aria-label="Image caption"
          placeholder="Caption"
          maxLength={300}
          value={question.imageCaption ?? ""}
          onChange={(e) => onChange(question.id, { imageCaption: e.target.value })}
        />
      ) : null}
      {error ? <p className="submit-error" role="alert">{error}</p> : null}
    </div>
  );
}

// ─── Responses Tab Panel ──────────────────────────────────────────────────────

function ResponsesTabPanel({ formId, formTitle, questions, hasManualUpi }: { formId: string; formTitle: string; questions: Question[]; hasManualUpi: boolean }) {
  // Lucky draw: shown to owners and editors (the draws API answers 403 for viewers).
  const [canDraw, setCanDraw] = useState(false);
  const [showDraw, setShowDraw] = useState(false);
  const [winnerIds, setWinnerIds] = useState<Set<string>>(new Set());
  const loadDraws = useCallback(() => {
    api
      .get<{ draws: Array<{ winnerResponseIds: string[] }> }>(`/api/forms/${formId}/draws`)
      .then((d) => { setCanDraw(true); setWinnerIds(new Set(d.draws.flatMap((x) => x.winnerResponseIds))); })
      .catch(() => setCanDraw(false));
  }, [formId]);
  useEffect(() => { loadDraws(); }, [loadDraws]);
  const [responses, setResponses] = useState<Array<{ id: string; answers: Record<string, unknown>; metadata?: Record<string, unknown> | null; submittedAt: string }>>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [manualFilter, setManualFilter] = useState<"" | ManualPaymentStatus>("");
  const [filtering, setFiltering] = useState(false);

  const manualEnabled = hasManualUpi || responses.some((r) => getManualPayment(r.metadata));
  const manualReview = useManualPaymentReview(formId, manualEnabled, responses, setResponses);

  async function applyManualFilter(next: "" | ManualPaymentStatus) {
    setManualFilter(next);
    setFiltering(true);
    try {
      const query = new URLSearchParams({ limit: "50" });
      if (next) query.set("manualStatus", next);
      const data = await api.get<{ responses: typeof responses }>(`/api/forms/${formId}/responses?${query.toString()}`);
      setResponses(data.responses);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to load responses.");
    } finally {
      setFiltering(false);
    }
  }

  useEffect(() => {
    async function load() {
      try {
        const [respData, countData] = await Promise.all([
          api.get<{ responses: typeof responses }>(`/api/forms/${formId}/responses?limit=50`),
          api.get<{ count: number }>(`/api/forms/${formId}/responses-count`),
        ]);
        setResponses(respData.responses);
        setTotalCount(countData.count);
      } catch (err) {
        setError(err instanceof ApiRequestError ? err.message : "Unable to load responses.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [formId]);

  if (loading) {
    return (
      <div style={{ maxWidth: 980, margin: "0 auto", padding: "20px 0" }}>
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton-card" style={{ marginBottom: 12 }}>
            <div className="skeleton-block" style={{ width: "40%", height: 16, marginBottom: 8 }} />
            <div className="skeleton-block" style={{ width: "60%", height: 12 }} />
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return <p className="submit-error" style={{ maxWidth: 980, margin: "20px auto" }}>{error}</p>;
  }

  return (
    <div style={{ maxWidth: 980, margin: "0 auto", padding: "20px 0" }}>
      {/* Summary */}
      <div style={{ display: "flex", gap: 16, marginBottom: 20, flexWrap: "wrap" }}>
        <div className="editor-card" style={{ flex: 1, minWidth: 140, padding: "20px", textAlign: "center" }}>
          <span className="muted" style={{ fontSize: "0.78rem", display: "block", marginBottom: 4 }}>Total</span>
          <strong style={{ fontSize: "1.8rem", color: "var(--color-text)" }}>{totalCount ?? 0}</strong>
        </div>
        <div className="editor-card" style={{ flex: 1, minWidth: 140, padding: "20px", textAlign: "center" }}>
          <span className="muted" style={{ fontSize: "0.78rem", display: "block", marginBottom: 4 }}>Showing</span>
          <strong style={{ fontSize: "1.8rem", color: "var(--color-text)" }}>{responses.length}</strong>
        </div>
        <div className="editor-card" style={{ flex: 1, minWidth: 140, padding: "20px", textAlign: "center" }}>
          <Link to={`/forms/${formId}/reports`} className="secondary-link" style={{ fontSize: "0.88rem" }}>
            📊 View Reports →
          </Link>
          {canDraw ? (
            <button type="button" className="secondary-button compact" style={{ marginTop: 8 }} disabled={(totalCount ?? 0) === 0} onClick={() => setShowDraw(true)}>Lucky draw</button>
          ) : null}
          {showDraw ? (
            <LuckyDrawDialog formId={formId} formTitle={formTitle} questions={questions} onClose={() => setShowDraw(false)} onWinnersChanged={loadDraws} />
          ) : null}
        </div>
      </div>

      {manualEnabled ? (
        <ManualPaymentSummaryBar
          id="editor-manual-upi-filter"
          counts={manualReview.counts}
          duplicateCount={manualReview.duplicateUtrs.length}
          filter={manualFilter}
          onFilterChange={(next) => void applyManualFilter(next)}
        />
      ) : null}
      {manualReview.actionError ? (
        <p className="submit-error" role="alert">{manualReview.actionError}</p>
      ) : null}

      {/* Response list */}
      <div className="editor-card" aria-busy={filtering}>
        <div className="editor-card-header">
          <div><p className="eyebrow">Recent responses</p><h2>{responses.length} shown</h2></div>
          <Link to={`/forms/${formId}/responses`} className="secondary-button compact">Full view →</Link>
        </div>

        {responses.length === 0 ? (
          <div className="empty-state" style={{ padding: "32px 0", textAlign: "center" }}>
            <p style={{ fontSize: "1.5rem", marginBottom: 8 }}>📭</p>
            <p className="muted">No responses yet. Share your form to start collecting.</p>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {responses.slice(0, 20).map((resp) => {
              const manualPayment = getManualPayment(resp.metadata);
              return (
              <div key={resp.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "12px 16px", background: "var(--color-surface-sunken)", borderRadius: 10, border: "1px solid var(--color-border)" }}>
                <div>
                  <strong style={{ color: "var(--color-text)", fontSize: "0.9rem" }}>
                    {new Date(resp.submittedAt).toLocaleString()}
                  </strong>
                  {typeof resp.metadata?.email === "string" ? (
                    <span className="muted" style={{ marginLeft: 12, fontSize: "0.8rem" }}>{resp.metadata.email}</span>
                  ) : null}
                </div>
                {manualPayment ? (
                  <ManualPaymentCell
                    compact
                    payment={manualPayment}
                    duplicate={manualPayment.status !== "rejected" && manualReview.duplicateUtrs.includes(manualPayment.utr)}
                    busy={manualReview.busyIds.has(resp.id)}
                    onStatusChange={(next) => void manualReview.changeStatus(resp.id, next)}
                  />
                ) : null}
                <span className="muted" style={{ fontSize: "0.72rem" }}>{resp.id.slice(0, 8)}…</span>
                {winnerIds.has(resp.id) ? <span className="winner-badge" title="Won a lucky draw">{"\u2605"} Winner</span> : null}
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Settings Group ───────────────────────────────────────────────────────────

function SettingsGroup({
  title,
  description,
  summary,
  children,
}: {
  title: string;
  description: string;
  summary: string;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="settings-group">
      <button
        type="button"
        className="settings-group-header"
        onClick={() => setExpanded((v) => !v)}
      >
        <div>
          <strong className="settings-group-title">{title}</strong>
          <span className="settings-group-desc">{description}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {!expanded ? (
            <span className="settings-group-summary">{summary}</span>
          ) : null}
          <span style={{ fontSize: "0.9rem", color: "var(--color-text-subtle)" }}>{expanded ? "▲" : "▼"}</span>
        </div>
      </button>
      {expanded ? (
        <div className="settings-group-body">
          {children}
        </div>
      ) : null}
    </div>
  );
}

// ─── Save Status Badge ────────────────────────────────────────────────────────

function SaveStatusBadge({ status, reason = "", onRetry }: { status: string; reason?: string; onRetry?: () => void }) {
  if (status === "idle" || status === "offline") return null;
  if (status === "error") {
    return (
      <span className="editor-save-failed" role="alert">
        <span className="editor-save-failed-text">{reason ? `Not saved: ${reason}` : "Not saved"}</span>
        {onRetry ? <button type="button" className="editor-save-retry" onClick={onRetry}>Retry</button> : null}
      </span>
    );
  }

  const config: Record<string, { text: string; color: string; bg: string }> = {
    saving: { text: "Saving…", color: "var(--color-text-subtle)", bg: "var(--color-surface-sunken)" },
    saved: { text: "Saved ✓", color: "var(--color-success-text)", bg: "var(--color-success-tint)" },
    error: { text: "Error saving", color: "var(--color-danger-text)", bg: "var(--color-danger-tint)" },
  };

  const c = config[status] ?? config["saving"];

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "3px 10px",
        borderRadius: 6,
        fontSize: "0.75rem",
        fontWeight: 700,
        color: c.color,
        background: c.bg,
        transition: "opacity 200ms ease",
      }}
    >
      {status === "saving" ? (
        <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", border: "2px solid currentColor", borderTopColor: "transparent", animation: "spin 600ms linear infinite" }} />
      ) : null}
      {c.text}
    </span>
  );
}

// ─── Condition Editor ─────────────────────────────────────────────────────────

// ─── Section Jump (skip logic) Editor ──────────────────────────────────────────

function SectionJumpEditor({
  rules,
  inSectionQuestions,
  numberingList,
  laterSections,
  openSignal = 0,
  onChange,
}: {
  rules: SectionJumpRule[];
  inSectionQuestions: Question[];
  /** Answerable questions in form order, used for the Q-number prefix. */
  numberingList: Question[];
  laterSections: Array<{ id: string; title: string }>;
  /** Bumped by a question's menu to open this editor and scroll it into view. */
  openSignal?: number;
  onChange: (nextRules: SectionJumpRule[]) => void;
}) {
  const [showEditor, setShowEditor] = useState(false);
  const [seenSignal, setSeenSignal] = useState(openSignal);
  const rootRef = useRef<HTMLDivElement>(null);
  if (openSignal !== seenSignal) {
    setSeenSignal(openSignal);
    setShowEditor(true);
  }
  useEffect(() => {
    if (openSignal > 0) rootRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [openSignal]);

  // Valid forward targets: every later section, plus the submit sentinel.
  const validTargets = new Set<string>([
    JUMP_TARGET_SUBMIT,
    ...laterSections.map((s) => s.id),
  ]);

  // Default target: the first later section if any, else end-of-form.
  const defaultTarget = laterSections[0]?.id ?? JUMP_TARGET_SUBMIT;

  function emit(nextRules: SectionJumpRule[]) {
    // Defensive: drop any rule whose target is neither a later section nor the
    // submit sentinel (mirrors ConditionEditor dropping empties).
    onChange(nextRules.filter((r) => validTargets.has(r.target)));
  }

  function addRule() {
    if (inSectionQuestions.length === 0) return;
    const newRule: SectionJumpRule = {
      questionId: inSectionQuestions[0].id,
      operator: "equals",
      value: "",
      target: defaultTarget,
    };
    emit([...rules, newRule]);
  }

  function updateRule(idx: number, patch: Partial<SectionJumpRule>) {
    emit(rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  function removeRule(idx: number) {
    emit(rules.filter((_, i) => i !== idx));
  }

  if (!showEditor && rules.length === 0) {
    return (
      <div ref={rootRef} style={{ marginBottom: 12 }}>
        <button
          type="button"
          className="back-button inline-button"
          style={{ fontSize: "0.78rem", color: "var(--color-text-subtle)" }}
          onClick={() => setShowEditor(true)}
          disabled={inSectionQuestions.length === 0}
          title={inSectionQuestions.length === 0 ? "Add a question to this section first" : ""}
        >
          + Add skip logic
        </button>
      </div>
    );
  }

  return (
    <div ref={rootRef} style={{ marginBottom: 12, padding: "12px 14px", background: "var(--color-warning-tint)", border: "1px solid var(--color-warning-text)", borderRadius: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <span style={{ fontSize: "0.78rem", fontWeight: 750, color: "var(--color-warning-text)" }}>
          Skip logic — after this section, jump when:
        </span>
        {rules.length === 0 ? (
          <button
            type="button"
            className="back-button inline-button"
            style={{ fontSize: "0.75rem" }}
            onClick={() => setShowEditor(false)}
          >
            Cancel
          </button>
        ) : null}
      </div>

      {rules.map((rule, idx) => {
        const refQuestion = inSectionQuestions.find((q) => q.id === rule.questionId);
        return (
          <div key={idx} style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className="logic-select" style={{ width: 180 }}>
              <Select
                size="sm"
                aria-label="Rule question"
                value={rule.questionId}
                onChange={(v) => updateRule(idx, { questionId: v })}
                wrap
                options={inSectionQuestions.map((q) => ({ value: q.id, label: questionOptionLabel(q.label, questionNumber(numberingList, q.id)) }))}
              />
            </span>
            <span className="logic-select" style={{ width: 140 }}>
              <Select
                size="sm"
                aria-label="Rule operator"
                value={rule.operator}
                onChange={(v) => updateRule(idx, { operator: v as SectionJumpRule["operator"] })}
                options={LOGIC_OPERATOR_OPTIONS}
              />
            </span>
            {rule.operator !== "not_empty" ? (
              refQuestion?.options ? (
                <span className="logic-select" style={{ width: 160 }}>
                  <Select
                    size="sm"
                    aria-label="Rule value"
                    placeholder="Select..."
                    value={rule.value ?? ""}
                    onChange={(v) => updateRule(idx, { value: v })}
                    options={refQuestion.options.map((o) => ({ value: o.value, label: o.label }))}
                  />
                </span>
              ) : (
                <input
                  type="text"
                  value={rule.value ?? ""}
                  onChange={(e) => updateRule(idx, { value: e.target.value })}
                  placeholder="value"
                  style={{ border: "1px solid var(--color-warning-text)", borderRadius: 6, padding: "6px 8px", fontSize: "0.8rem", width: 120 }}
                />
              )
            ) : null}

            <span style={{ fontSize: "0.78rem", color: "var(--color-warning-text)" }}>→ go to</span>

            <span className="logic-select" style={{ width: 180 }}>
              <Select
                size="sm"
                aria-label="Go to section"
                value={rule.target}
                onChange={(v) => updateRule(idx, { target: v })}
                wrap
                options={[
                  ...laterSections.map((s) => ({ value: s.id, label: s.title || "Untitled section" })),
                  { value: JUMP_TARGET_SUBMIT, label: "End of form (submit)" },
                ]}
              />
            </span>

            <button
              type="button"
              onClick={() => removeRule(idx)}
              style={{ border: "none", background: "none", color: "var(--color-danger-text)", cursor: "pointer", fontSize: "1rem", padding: "2px 6px" }}
              title="Remove rule"
            >
              ×
            </button>
          </div>
        );
      })}

      {inSectionQuestions.length > 0 ? (
        <button
          type="button"
          className="back-button inline-button"
          style={{ fontSize: "0.75rem", marginTop: 4 }}
          onClick={addRule}
        >
          + Add another rule
        </button>
      ) : null}
    </div>
  );
}

export function ConditionEditor({
  question,
  allQuestions,
  numberingList,
  onChange,
  openSignal = 0,
}: {
  question: Question;
  allQuestions: Question[];
  /** Answerable questions in form order (grids included) so the Q-number matches the card number. Defaults to allQuestions. */
  numberingList?: Question[];
  onChange: (id: string, patch: Partial<Question>) => void;
  /** Bumped by the question menu to open the editor. */
  openSignal?: number;
}) {
  const group = normalizeConditions(question);
  const rules = group?.rules ?? [];
  const [showEditor, setShowEditor] = useState(false);
  // Existing conditions show as a one-line summary until Edit is pressed.
  const [editing, setEditing] = useState(false);
  const [seenSignal, setSeenSignal] = useState(openSignal);
  if (openSignal !== seenSignal) {
    setSeenSignal(openSignal);
    setShowEditor(true);
    setEditing(true);
  }

  const ownIndex = allQuestions.findIndex((q) => q.id === question.id);
  // Only questions that appear BEFORE this one can be used as conditions
  const availableQuestions = allQuestions.filter(
    (q) => q.id !== question.id && allQuestions.indexOf(q) < allQuestions.indexOf(question),
  );
  const labelOf = (q: Question | undefined, max: number) =>
    ((q ? stripRichText(q.label).trim() : "") || "Untitled question").slice(0, max);
  const numbering = numberingList ?? allQuestions;

  // The editor always writes the new shape and clears the legacy array.
  function commit(next: ConditionGroup | null) {
    onChange(question.id, { conditionGroup: next, conditions: null });
  }

  function newRule(target: Question): ConditionGroupRule {
    return isChoiceController(target)
      ? { questionId: target.id, operator: "in", value: [] }
      : { questionId: target.id, operator: "equals", value: "" };
  }

  function addCondition() {
    if (rules.length >= MAX_CONDITION_RULES) return;
    const last = rules[rules.length - 1];
    const target =
      (last ? availableQuestions.find((q) => q.id === last.questionId) : undefined) ??
      availableQuestions[availableQuestions.length - 1];
    if (!target) return;
    const next = [...rules, newRule(target)];
    // The match mode is chosen once, when the second rule appears.
    const match = group && rules.length >= 2 ? group.match : defaultMatch(next);
    commit({ match, rules: next });
  }

  function updateRule(idx: number, patch: Partial<ConditionGroupRule>) {
    if (!group) return;
    commit({ ...group, rules: rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)) });
  }

  function replaceRule(idx: number, rule: ConditionGroupRule) {
    if (!group) return;
    commit({ ...group, rules: rules.map((r, i) => (i === idx ? rule : r)) });
  }

  function removeRule(idx: number) {
    if (!group) return;
    const next = rules.filter((_, i) => i !== idx);
    commit(next.length > 0 ? { ...group, rules: next } : null);
  }

  function toggleValue(idx: number, optionValue: string, optionOrder: string[]) {
    const current = Array.isArray(rules[idx]?.value) ? (rules[idx]!.value as string[]) : [];
    const has = current.includes(optionValue);
    const nextSet = has ? current.filter((v) => v !== optionValue) : [...current, optionValue];
    const known = optionOrder.filter((v) => nextSet.includes(v));
    updateRule(idx, { value: [...known, ...nextSet.filter((v) => !optionOrder.includes(v))] });
  }

  if (!showEditor && rules.length === 0) {
    return (
      <div className="editor-condition-row">
        <button
          type="button"
          className="editor-link-btn"
          onClick={(e) => { e.stopPropagation(); setShowEditor(true); setEditing(true); }}
          disabled={availableQuestions.length === 0}
          title={availableQuestions.length === 0 ? "Add questions above first" : ""}
        >
          + Add condition
        </button>
      </div>
    );
  }

  const issueText = { missing: "Condition refers to a question that no longer exists", later: "Condition refers to a question that now comes later" };

  if (group && rules.length > 0 && !editing) {
    const phrase = (rule: ConditionGroupRule) => {
      const ref = allQuestions.find((q) => q.id === rule.questionId);
      return summarizeRule(rule, ref, labelOf(ref, Number.POSITIVE_INFINITY));
    };
    const issues = rules.map((r) => ruleIssue(r, ownIndex, allQuestions)).filter((i): i is "missing" | "later" => i !== null);
    return (
      <div className="editor-condition-row editor-condition-summary">
        <span className="cond-summary-text">
          Shown if <strong>{summarizeConditions(group, phrase)}</strong>
          {issues.length > 0 ? <span className="cond-chip-error" role="alert">{issueText[issues[0]!]}</span> : null}
        </span>
        <button type="button" className="editor-link-btn" onClick={(e) => { e.stopPropagation(); setEditing(true); }}>
          Edit
        </button>
      </div>
    );
  }

  return (
    <div className="cond-panel">
      <div className="cond-panel-head">
        <span className="cond-panel-title">
          Conditional logic: show this question when
        </span>
        {rules.length === 0 ? (
          <button
            type="button"
            className="back-button inline-button"
            style={{ fontSize: "0.75rem" }}
            onClick={() => { setShowEditor(false); setEditing(false); }}
          >
            Cancel
          </button>
        ) : (
          <button
            type="button"
            className="back-button inline-button"
            style={{ fontSize: "0.75rem" }}
            onClick={() => setEditing(false)}
          >
            Done
          </button>
        )}
      </div>

      {rules.length >= 2 && group ? (
        <div className="cond-match">
          <span className="cond-match-label" id={`cond-match-${question.id}`}>Show when</span>
          <div className="cond-seg" role="radiogroup" aria-labelledby={`cond-match-${question.id}`}>
            {(["any", "all"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={group.match === m}
                className={group.match === m ? "cond-seg-btn active" : "cond-seg-btn"}
                onClick={() => commit({ ...group, match: m })}
              >
                {m === "any" ? "ANY" : "ALL"}
              </button>
            ))}
          </div>
          <span className="cond-match-label">of these are true</span>
          <p className="cond-help">
            {group.match === "any" ? "ANY: at least one rule is true." : "ALL: every rule must be true."}
          </p>
        </div>
      ) : null}

      {rules.map((rule, idx) => {
        const refQuestion = allQuestions.find((q) => q.id === rule.questionId);
        const issue = ruleIssue(rule, ownIndex, allQuestions);
        const choice = isChoiceController(refQuestion);
        const setMode = choice && (rule.operator === "in" || rule.operator === "not_in");
        const optionList = refQuestion ? choiceOptionsOf(refQuestion) : [];
        const checked = Array.isArray(rule.value) ? rule.value : [];
        const stale = checked.filter((v) => !optionList.some((o) => o.value === v));
        const questionOptions = availableQuestions.map((q) => ({ value: q.id, label: questionOptionLabel(q.label, questionNumber(numbering, q.id)) }));
        // A rule whose controller is gone or later stays visible so it can be fixed.
        if (refQuestion && !questionOptions.some((o) => o.value === refQuestion.id)) {
          questionOptions.unshift({ value: refQuestion.id, label: questionOptionLabel(refQuestion.label, questionNumber(numbering, refQuestion.id)) });
        }
        const operatorOptions = choice
          ? [
              { value: "in", label: "is any of" },
              { value: "not_in", label: "is none of" },
              { value: "equals", label: "equals" },
              { value: "not_equals", label: "not equals" },
              { value: "not_empty", label: "is answered" },
            ]
          : LOGIC_OPERATOR_OPTIONS;
        return (
          <div key={idx} className="cond-rule">
            <div className="cond-rule-row">
              <span className="logic-select cond-rule-select">
                <Select
                  size="sm"
                  aria-label="Condition question"
                  wrap
                  value={rule.questionId}
                  onChange={(v) => {
                    const target = allQuestions.find((q) => q.id === v);
                    if (target) replaceRule(idx, newRule(target));
                  }}
                  options={questionOptions}
                />
              </span>
              <button
                type="button"
                className="cond-remove"
                onClick={() => removeRule(idx)}
                aria-label="Remove condition"
                title="Remove condition"
              >
                {"\u00D7"}
              </button>
            </div>
            {issue ? <span className="cond-chip-error" role="alert">{issueText[issue]}</span> : null}
            <span className="logic-select cond-rule-select">
              <Select
                size="sm"
                aria-label="Condition operator"
                value={rule.operator}
                onChange={(v) => {
                  const op = v as ConditionGroupRule["operator"];
                  if (op === "in" || op === "not_in") {
                    updateRule(idx, { operator: op, value: Array.isArray(rule.value) ? rule.value : [] });
                  } else {
                    updateRule(idx, { operator: op, value: typeof rule.value === "string" ? rule.value : "" });
                  }
                }}
                options={operatorOptions}
              />
            </span>
            {setMode ? (
              <div role="group" aria-label="Show when the answer is" className="cond-checklist">
                <span className="cond-help">Show when the answer is:</span>
                {optionList.map((o) => (
                  <label key={o.value} className="cond-check">
                    <input
                      type="checkbox"
                      checked={checked.includes(o.value)}
                      onChange={() => toggleValue(idx, o.value, optionList.map((x) => x.value))}
                    />
                    <span>{o.label || "Untitled option"}</span>
                  </label>
                ))}
                {stale.map((v) => (
                  <label key={`stale-${v}`} className="cond-check cond-check-stale">
                    <input type="checkbox" checked onChange={() => toggleValue(idx, v, optionList.map((x) => x.value))} />
                    <span>{v} (removed)</span>
                  </label>
                ))}
                {checked.length === 0 ? <span className="cond-help">Choose at least one option</span> : null}
              </div>
            ) : rule.operator !== "not_empty" ? (
              choice && refQuestion ? (
                <span className="logic-select cond-rule-select">
                  <Select
                    size="sm"
                    aria-label="Condition value"
                    placeholder="Select..."
                    value={typeof rule.value === "string" ? rule.value : ""}
                    onChange={(v) => updateRule(idx, { value: v })}
                    options={optionList}
                  />
                </span>
              ) : refQuestion?.options ? (
                <span className="logic-select cond-rule-select">
                  <Select
                    size="sm"
                    aria-label="Condition value"
                    placeholder="Select..."
                    wrap
                    value={typeof rule.value === "string" ? rule.value : ""}
                    onChange={(v) => updateRule(idx, { value: v })}
                    options={refQuestion.options.map((o) => ({ value: o.value, label: o.label }))}
                  />
                </span>
              ) : (
                <input
                  type="text"
                  className="cond-input"
                  aria-label="Condition value"
                  value={typeof rule.value === "string" ? rule.value : ""}
                  onChange={(e) => updateRule(idx, { value: e.target.value })}
                  placeholder="value"
                />
              )
            ) : null}
          </div>
        );
      })}

      {availableQuestions.length > 0 ? (
        <>
          <button
            type="button"
            className="back-button inline-button cond-add"
            onClick={rules.length === 0 ? () => commit({ match: "all", rules: [newRule(availableQuestions[availableQuestions.length - 1]!)] }) : addCondition}
            disabled={rules.length >= MAX_CONDITION_RULES}
          >
            {rules.length === 0 ? "+ Add condition" : "+ Add another condition"}
          </button>
          {rules.length >= MAX_CONDITION_RULES ? <p className="cond-help">You can add up to {MAX_CONDITION_RULES} conditions.</p> : null}
        </>
      ) : null}
    </div>
  );
}
// ─── Version History ──────────────────────────────────────────────────────────

function VersionHistory({ formId }: { formId: string }) {
  const [versions, setVersions] = useState<VersionRecord[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);
  const [restoreError, setRestoreError] = useState("");

  const loadVersions = useCallback(async () => {
    if (versions.length > 0) { setExpanded((v) => !v); return; }
    setLoading(true);
    try {
      const data = await api.get<{ versions: VersionRecord[] }>(`/api/forms/${formId}/versions`);
      setVersions(data.versions);
      setExpanded(true);
    } catch { /* non-critical */ } finally { setLoading(false); }
  }, [formId, versions.length]);

  async function restoreVersion(versionNumber: number) {
    if (!confirm(`Restore version ${versionNumber}? This replaces the current draft with that version's content.`)) {
      return;
    }
    setRestoringVersion(versionNumber);
    setRestoreError("");
    try {
      await api.post(`/api/forms/${formId}/versions/${versionNumber}/restore`);
      // Reload the editor so the restored draft is shown.
      window.location.reload();
    } catch (err) {
      setRestoreError(err instanceof ApiRequestError ? err.message : "Unable to restore version.");
      setRestoringVersion(null);
    }
  }

  return (
    <section className="editor-card" style={{ marginTop: 20 }}>
      <div className="editor-card-header">
        <div><p className="eyebrow">History</p><h2>Version history</h2></div>
        <button className="secondary-button compact" type="button" onClick={() => void loadVersions()}>
          {loading ? "Loading..." : expanded ? "Hide" : "Show versions"}
        </button>
      </div>
      {expanded && versions.length === 0 ? (
        <p className="muted">No published versions yet.</p>
      ) : null}
      {restoreError ? (
        <p className="submit-error" style={{ marginTop: 12 }}>{restoreError}</p>
      ) : null}
      {expanded && versions.length > 0 ? (
        <div className="editor-question-list">
          {versions.map((v) => (
            <div key={v.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", background: "var(--color-surface-sunken)", borderRadius: 12, border: "1px solid var(--color-border)" }}>
              <div>
                <strong style={{ color: "var(--color-text)" }}>v{v.versionNumber}</strong>
                <span className="muted" style={{ marginLeft: 12 }}>{v.title}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span className="muted" style={{ fontSize: "0.8rem" }}>
                  {v.publishedAt ? `Published ${new Date(v.publishedAt).toLocaleDateString()}` : `Created ${new Date(v.createdAt).toLocaleDateString()}`}
                </span>
                <button
                  type="button"
                  className="secondary-button compact"
                  disabled={restoringVersion !== null}
                  onClick={() => void restoreVersion(v.versionNumber)}
                >
                  {restoringVersion === v.versionNumber ? "Restoring..." : "Restore"}
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
