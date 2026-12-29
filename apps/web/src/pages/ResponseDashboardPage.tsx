import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams } from "react-router-dom";
import * as XLSX from "xlsx";
import { api, ApiRequestError } from "../lib/api";
import { isImageUrl } from "../lib/upload";
import { Chips } from "../components/Chips";
import Modal from "../components/Modal";
import { plainLabel } from "../lib/piping";
import {
  ManualPaymentCell,
  ManualPaymentSummaryBar,
} from "../components/ManualPaymentReview";
import { getManualPayment, neutralizeFormula } from "../lib/manualUpi";
import { useManualPaymentReview } from "../lib/useManualPaymentReview";
import { answerableQuestions } from "../lib/questionKinds";
import { formatOtherAnswer, isOtherAnswer } from "../lib/otherOption";
import { formatGridAnswer, isGridType } from "../lib/questionTypes";
import { formatResponseValue } from "../lib/responseFormat";
import {
  BarChartIcon,
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  FormPageHeader,
  PencilIcon,
  PrinterIcon,
  ToolbarButton,
  ToolbarLink,
  TrashIcon,
} from "../components/FormPageHeader";
import { formatSubmitted, respondentIdentity, respondentSummary } from "../lib/respondent";
import { identityColumns } from "../lib/responseIdentity";
import "../styles/luckyDraw.css";
import "../styles/responses.css";
import type {
  FormRecord,
  ManualPaymentStatus,
  Question,
  ResponseRecord,
} from "../types";

/**
 * Column header for a question's stored label. The response dashboard and its
 * CSV/XLSX exports are non-resolving contexts, so neutralize any `{{questionId}}`
 * piping tokens to a readable placeholder (referenced label or "[answer]")
 * instead of leaking raw braces. Display-only; the stored label is untouched.
 */
function questionHeaderLabel(question: Question, questions: Question[]): string {
  return plainLabel(question.label, questions);
}

function escapeCsvValue(value: unknown): string {
  const text = formatResponseValue(value);
  return `"${text.replaceAll('"', '""')}"`;
}

// Render an answer value; uploaded-file answers are https URLs. Images render
// as a clickable thumbnail; other files fall back to a "View file" link.
function renderAnswerValue(value: unknown, question?: Question) {
  if (question && isGridType(question.type)) return formatGridAnswer(question, value);
  if (Array.isArray(value)) {
    const items = value
      .map((v) => (isOtherAnswer(v) ? formatOtherAnswer(v) : String(v).trim()))
      .filter(Boolean);
    return <Chips items={items} />;
  }
  if (typeof value === "string" && /^https?:\/\//.test(value)) {
    if (isImageUrl(value)) {
      return (
        <a href={value} target="_blank" rel="noopener noreferrer">
          <img
            src={value}
            alt="Uploaded file"
            style={{
              maxWidth: 120,
              maxHeight: 120,
              borderRadius: 8,
              border: "1px solid var(--color-border)",
              objectFit: "cover",
              display: "block",
            }}
          />
        </a>
      );
    }
    return (
      <a href={value} target="_blank" rel="noopener noreferrer" style={{ color: "var(--color-link)", textDecoration: "underline" }}>
        View file
      </a>
    );
  }
  return formatResponseValue(value);
}

// The three manual-UPI export cells. Neutralized against spreadsheet formula
// injection (UTR is respondent-supplied; proof URL is stored, but defend anyway).
function upiExportCells(response: ResponseRecord): string[] {
  const mp = getManualPayment(response.metadata);
  if (!mp) return ["", "", ""];
  return [
    neutralizeFormula(mp.utr),
    neutralizeFormula(mp.proofUrl ?? ""),
    neutralizeFormula(mp.status),
  ];
}

function downloadResponsesCsv(
  responses: ResponseRecord[],
  questions: Question[],
  formTitle: string,
) {
  const includeUpi = responses.some((r) => getManualPayment(r.metadata));
  const identity = identityColumns(responses);
  const headers = [
    "Submitted at",
    "Email",
    ...identity.headers,
    ...questions.map((q) => questionHeaderLabel(q, questions)),
    ...(includeUpi ? ["UPI UTR", "UPI proof URL", "UPI status"] : []),
  ];
  const rows = responses.map((response) => {
    const email =
      typeof response.metadata?.email === "string" ? response.metadata.email : "";
    return [
      response.submittedAt,
      email,
      ...identity.cells(response),
      ...questions.map((q) => formatResponseValue(response.answers[q.id], q)),
      ...(includeUpi ? upiExportCells(response) : []),
    ];
  });

  const csv = [
    headers.map(escapeCsvValue).join(","),
    ...rows.map((row) => row.map(escapeCsvValue).join(",")),
  ].join("\r\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${formTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-responses.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function downloadResponsesExcel(
  responses: ResponseRecord[],
  questions: Question[],
  formTitle: string,
) {
  const includeUpi = responses.some((r) => getManualPayment(r.metadata));
  const identity = identityColumns(responses);
  const headers = [
    "Submitted at",
    "Email",
    ...identity.headers,
    ...questions.map((q) => questionHeaderLabel(q, questions)),
    ...(includeUpi ? ["UPI UTR", "UPI proof URL", "UPI status"] : []),
  ];
  const rows = responses.map((response) => {
    const email = typeof response.metadata?.email === "string" ? response.metadata.email : "";
    return [
      new Date(response.submittedAt).toLocaleString(),
      email,
      ...identity.cells(response),
      ...questions.map((q) => formatResponseValue(response.answers[q.id], q)),
      ...(includeUpi ? upiExportCells(response) : []),
    ];
  });

  const wsData = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Responses");

  XLSX.writeFile(wb, `${formTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-responses.xlsx`);
}

const PAGE_SIZE = 20;

export default function ResponseDashboardPage() {
  const { formId } = useParams<{ formId: string }>();
  const navigate = useNavigate();

  const [form, setForm] = useState<FormRecord | null>(null);
  const [responses, setResponses] = useState<ResponseRecord[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [selectedResponse, setSelectedResponse] = useState<ResponseRecord | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [manualFilter, setManualFilter] = useState<"" | ManualPaymentStatus>("");
  // Response ids that won a lucky draw (the draw itself now lives on the Reports page).
  const [winnerSet, setWinnerSet] = useState<Set<string>>(new Set());
  const [winnersOnly, setWinnersOnly] = useState(false);

  async function loadWinners() {
    if (!formId) return;
    try {
      const data = await api.get<{ draws: Array<{ winnerResponseIds: string[] }> }>(`/api/forms/${formId}/draws`);
      setWinnerSet(new Set(data.draws.flatMap((d) => d.winnerResponseIds)));
    } catch {
      // Viewers get 403 from the draws API: they simply see no Winners badges.
    }
  }

  // Derive questions from form state (fixed — was using form before declaration)
  const questions =
    answerableQuestions(
    form?.schema?.sections?.flatMap((section) => section.questions) ?? [],
  );

  async function loadResponses(
    cursor?: string,
    opts?: { quiet?: boolean; filter?: "" | ManualPaymentStatus; winnersOnly?: boolean },
  ) {
    if (!formId) {
      setError("A form ID is missing.");
      setLoading(false);
      return;
    }

    // `quiet` (filter change) keeps the page mounted so the filter keeps focus.
    const isNextPage = cursor !== undefined || opts?.quiet === true;
    if (isNextPage) setLoadingMore(true);
    else setLoading(true);
    setError("");

    try {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (cursor) query.set("cursor", cursor);
      const activeFilter = opts?.filter ?? manualFilter;
      if (activeFilter) query.set("manualStatus", activeFilter);
      if (opts?.winnersOnly ?? winnersOnly) query.set("winnersOnly", "1");

      const [formData, responsesData] = await Promise.all([
        form
          ? Promise.resolve(null)
          : api.get<{ form: FormRecord }>(`/api/forms/${formId}`),
        api.get<{ responses: ResponseRecord[]; nextCursor?: string }>(
          `/api/forms/${formId}/responses?${query.toString()}`,
        ),
      ]);

      if (formData) {
        setForm(formData.form);
        // Fetch total count alongside form load
        api.get<{ count: number }>(`/api/forms/${formId}/responses-count`)
          .then((data) => setTotalCount(data.count))
          .catch(() => { /* non-critical */ });
      }
      setResponses(responsesData.responses);
      setNextCursor(responsesData.nextCursor ?? null);
    } catch (err) {
      setError(
        err instanceof ApiRequestError ? err.message : "Unable to load responses.",
      );
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/dependency change; setState happens after await
    void loadResponses();
    void loadWinners();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formId]);

  const manualEnabled =
    Boolean(form?.schema?.settings?.manualUpi) ||
    responses.some((r) => getManualPayment(r.metadata));
  const manualReview = useManualPaymentReview(
    formId ?? "",
    manualEnabled && Boolean(formId),
    responses,
    setResponses,
  );

  function changeManualFilter(next: "" | ManualPaymentStatus) {
    setManualFilter(next);
    setCursorHistory([]);
    void loadResponses(undefined, { quiet: true, filter: next });
  }

  // Fetch ALL responses (paginating through the cursor endpoint) so exports
  // include every response, not just the page currently on screen.
  async function fetchAllResponses(): Promise<ResponseRecord[]> {
    if (!formId) return [];
    const all: ResponseRecord[] = [];
    let cursor: string | undefined;
    // Hard cap mirrors the reports page to avoid unbounded memory use.
    while (all.length <= 5000) {
      const query = new URLSearchParams({ limit: "100" });
      if (cursor) query.set("cursor", cursor);
      const data = await api.get<{ responses: ResponseRecord[]; nextCursor?: string }>(
        `/api/forms/${formId}/responses?${query.toString()}`,
      );
      all.push(...data.responses);
      if (data.nextCursor) cursor = data.nextCursor;
      else break;
    }
    return all;
  }

  async function exportResponses(format: "csv" | "excel") {
    setExporting(true);
    setError("");
    try {
      const all = await fetchAllResponses();
      const title = form?.title ?? "form";
      if (format === "csv") downloadResponsesCsv(all, questions, title);
      else downloadResponsesExcel(all, questions, title);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to export responses.");
    } finally {
      setExporting(false);
    }
  }

  async function openResponse(responseId: string) {
    if (!formId) return;

    try {
      const data = await api.get<{ response: ResponseRecord }>(
        `/api/forms/${formId}/responses/${responseId}`,
      );
      setSelectedResponse(data.response);
    } catch (err) {
      setError(
        err instanceof ApiRequestError ? err.message : "Unable to load response.",
      );
    }
  }

  async function goNext() {
    if (!nextCursor) return;
    setCursorHistory((current) => [...current, nextCursor]);
    await loadResponses(nextCursor);
  }

  async function goPrevious() {
    if (cursorHistory.length === 0) return;
    const previousHistory = cursorHistory.slice(0, -1);
    const previousCursor =
      previousHistory.length > 0
        ? previousHistory[previousHistory.length - 1]
        : undefined;
    setCursorHistory(previousHistory);
    await loadResponses(previousCursor);
  }

  async function deleteResponse(responseId: string) {
    if (!formId) return;
    setDeletingId(responseId);
    try {
      await api.delete(`/api/forms/${formId}/responses/${responseId}`);
      setResponses((current) => current.filter((r) => r.id !== responseId));
      setTotalCount((c) => (c !== null ? c - 1 : c));
      if (selectedResponse?.id === responseId) setSelectedResponse(null);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to delete response.");
    } finally {
      setDeletingId(null);
    }
  }

  async function deleteSelected(ids: string[]) {
    if (!formId) return;
    setBulkDeleting(true);
    try {
      const result = await api.post<{ deleted: number }>(
        `/api/forms/${formId}/responses/bulk-delete`,
        { ids },
      );
      setResponses((current) => current.filter((r) => !ids.includes(r.id)));
      setTotalCount((c) => (c !== null ? Math.max(0, c - result.deleted) : c));
      setSelectedIds(new Set());
      if (selectedResponse && ids.includes(selectedResponse.id)) setSelectedResponse(null);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to delete responses.");
    } finally {
      setBulkDeleting(false);
    }
  }

  async function confirmDelete() {
    const ids = confirmIds;
    if (!ids || ids.length === 0) return;
    if (ids.length === 1) {
      await deleteResponse(ids[0]!);
    } else {
      await deleteSelected(ids);
    }
    setConfirmIds(null);
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const selectedOnPage = responses.filter((r) => selectedIds.has(r.id)).map((r) => r.id);
  const allOnPageSelected = responses.length > 0 && selectedOnPage.length === responses.length;
  const pageNumber = cursorHistory.length + 1;
  // The page count is only known when no filter narrows the list.
  const totalPages =
    manualFilter === "" && !winnersOnly && totalCount !== null
      ? Math.max(1, Math.ceil(totalCount / PAGE_SIZE))
      : null;

  if (loading) {
    return (
      <main className="page-shell">
        <div className="status-card">
          <p>Loading responses...</p>
        </div>
      </main>
    );
  }

  if (error && !form) {
    return (
      <main className="page-shell">
        <div className="status-card error-card">
          <h1>Unable to load responses</h1>
          <p>{error}</p>
        </div>
      </main>
    );
  }

  return (
    <main className="responses-shell print:hidden">
      <FormPageHeader
        eyebrow="Responses"
        title={form?.title ?? "Form responses"}
        subtitle="Review submissions collected from this form."
        onBack={() => navigate("/dashboard")}
      >
        <ToolbarButton
          icon={<DownloadIcon />}
          disabled={(totalCount ?? responses.length) === 0 || exporting}
          onClick={() => void exportResponses("csv")}
        >
          {exporting ? "Exporting..." : "CSV"}
        </ToolbarButton>
        <ToolbarButton
          icon={<DownloadIcon />}
          disabled={(totalCount ?? responses.length) === 0 || exporting}
          onClick={() => void exportResponses("excel")}
        >
          {exporting ? "Exporting..." : "Excel"}
        </ToolbarButton>
        <ToolbarLink to={`/forms/${formId}/reports`} icon={<BarChartIcon />}>
          Reports
        </ToolbarLink>
        <ToolbarLink to={`/forms/${formId}/edit`} icon={<PencilIcon />}>
          Edit form
        </ToolbarLink>
      </FormPageHeader>

      {error ? (
        <p className="submit-error" role="alert">
          {error}
        </p>
      ) : null}
      {manualReview.actionError ? (
        <p className="submit-error" role="alert">
          {manualReview.actionError}
        </p>
      ) : null}

      <section className="rs-stats" aria-label="Response summary">
        <div className="rs-stat">
          <span className="rs-stat-label">Total</span>
          <strong>{totalCount ?? "\u2014"}</strong>
        </div>
        <div className="rs-stat">
          <span className="rs-stat-label">Showing</span>
          <strong>{responses.length}</strong>
        </div>
        <div className="rs-stat">
          <span className="rs-stat-label">Page</span>
          <strong>{totalPages ? `${pageNumber} / ${totalPages}` : pageNumber}</strong>
        </div>
      </section>

      {manualEnabled ? (
        <ManualPaymentSummaryBar
          counts={manualReview.counts}
          duplicateCount={manualReview.duplicateUtrs.length}
          filter={manualFilter}
          onFilterChange={changeManualFilter}
        />
      ) : null}

      <section className="responses-card rs-card">
        {responses.length === 0 ? (
          <div className="empty-dashboard">
            {winnersOnly ? (
              <label className="rs-selectall rs-winners-toggle">
                <input
                  type="checkbox"
                  checked={winnersOnly}
                  onChange={(e) => {
                    setWinnersOnly(e.target.checked);
                    setCursorHistory([]);
                    void loadResponses(undefined, { quiet: true, winnersOnly: e.target.checked });
                  }}
                />
                <span>Winners only</span>
              </label>
            ) : null}
            <p className="eyebrow">No responses yet</p>
            <h2>Share your form to collect responses.</h2>
            <p className="muted">Submitted responses will appear here.</p>
          </div>
        ) : (
          <>
            <div className="rs-controls">
              <label className="rs-selectall">
                <input
                  type="checkbox"
                  checked={allOnPageSelected}
                  onChange={() =>
                    setSelectedIds(allOnPageSelected ? new Set() : new Set(responses.map((r) => r.id)))
                  }
                />
                <span>Select all on this page</span>
              </label>
              {winnerSet.size > 0 || winnersOnly ? (
                <label className="rs-selectall rs-winners-toggle">
                  <input
                    type="checkbox"
                    checked={winnersOnly}
                    onChange={(e) => {
                      setWinnersOnly(e.target.checked);
                      setCursorHistory([]);
                      void loadResponses(undefined, { quiet: true, winnersOnly: e.target.checked });
                    }}
                  />
                  <span>Winners only</span>
                </label>
              ) : null}
            </div>

            {selectedOnPage.length > 0 ? (
              <div className="rs-bulk" role="group" aria-label="Bulk actions">
                <span className="rs-bulk-count" aria-live="polite">
                  {selectedOnPage.length} selected
                </span>
                <button
                  type="button"
                  className="rs-bulk-delete"
                  disabled={bulkDeleting}
                  onClick={() => setConfirmIds(selectedOnPage)}
                >
                  <TrashIcon />
                  <span>Delete selected ({selectedOnPage.length})</span>
                </button>
                <button type="button" className="rs-bulk-clear" onClick={() => setSelectedIds(new Set())}>
                  Clear
                </button>
              </div>
            ) : null}

            <ul className="rs-list">
              {responses.map((response) => {
                const manualPayment = getManualPayment(response.metadata);
                const summary = respondentSummary(response, form);
                return (
                  <li key={response.id} className={`rs-row${selectedIds.has(response.id) ? " is-selected" : ""}`}>
                    <div className="rs-row-main">
                      <label className="rs-check">
                        <input
                          type="checkbox"
                          aria-label={`Select ${summary.label}`}
                          checked={selectedIds.has(response.id)}
                          onChange={() => toggleSelected(response.id)}
                        />
                      </label>
                      <button
                        className="rs-open"
                        type="button"
                        aria-label={`Open response from ${summary.label}`}
                        onClick={() => void openResponse(response.id)}
                      >
                        <span className="rs-text">
                          <span className="rs-primary">
                            <span className={`rs-name${summary.anonymous ? " is-anonymous" : ""}`}>{summary.label}</span>
                            {winnerSet.has(response.id) ? (
                              <span className="winner-badge" title="Won a lucky draw">
                                {"\u2605"} Winner
                              </span>
                            ) : null}
                          </span>
                          {summary.details.map((line) => (
                            <span className="rs-detail" key={line}>
                              {line}
                            </span>
                          ))}
                          {(() => {
                            const who = respondentIdentity(response);
                            return who ? (
                              <span className="rs-detail" data-testid="respondent-identity">
                                {who.name} ({who.email})
                                {!who.verified ? (
                                  <span
                                    className="rs-unverified"
                                    title="This email was typed at sign-up and has not been confirmed"
                                  >
                                    Unverified
                                  </span>
                                ) : null}
                              </span>
                            ) : null;
                          })()}
                          <span className="rs-meta">{formatSubmitted(response.submittedAt)}</span>
                        </span>
                        <ChevronRightIcon className="rs-chevron" />
                      </button>
                      <button
                        type="button"
                        className="rs-trash"
                        aria-label={`Delete response from ${summary.label}`}
                        title="Delete response"
                        disabled={deletingId === response.id}
                        onClick={() => setConfirmIds([response.id])}
                      >
                        <TrashIcon />
                      </button>
                    </div>
                    {manualPayment ? (
                      <div className="rs-extra">
                        <ManualPaymentCell
                          compact
                          payment={manualPayment}
                          duplicate={
                            manualPayment.status !== "rejected" &&
                            manualReview.duplicateUtrs.includes(manualPayment.utr)
                          }
                          busy={manualReview.busyIds.has(response.id)}
                          onStatusChange={(next) => void manualReview.changeStatus(response.id, next)}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        <nav className="rs-pager" aria-label="Response pagination">
          <button
            className="fp-btn rs-prev"
            type="button"
            disabled={cursorHistory.length === 0 || loadingMore}
            onClick={() => void goPrevious()}
          >
            <ChevronRightIcon />
            <span>Previous</span>
          </button>
          <span className="rs-pager-status">
            Page {pageNumber}
            {totalPages ? ` of ${totalPages}` : ""}
          </span>
          <button
            className="fp-btn"
            type="button"
            disabled={!nextCursor || loadingMore}
            onClick={() => void goNext()}
          >
            <span>{loadingMore ? "Loading..." : "Next"}</span>
            <ChevronRightIcon />
          </button>
        </nav>
      </section>

      {selectedResponse ? (
        <ResponseDetail
          // Metadata is read from the live list so a status change made in the
          // row or the modal shows in both.
          response={{
            ...selectedResponse,
            metadata:
              responses.find((r) => r.id === selectedResponse.id)?.metadata ??
              selectedResponse.metadata,
            responseNumber:
              responses.find((r) => r.id === selectedResponse.id)?.responseNumber ??
              selectedResponse.responseNumber ??
              null,
          }}
          form={form}
          questions={questions}
          duplicateUtrs={manualReview.duplicateUtrs}
          busy={manualReview.busyIds.has(selectedResponse.id)}
          onManualStatusChange={(next) =>
            void manualReview.changeStatus(selectedResponse.id, next)
          }
          onClose={() => setSelectedResponse(null)}
        />
      ) : null}

      {confirmIds ? (
        <Modal
          title={confirmIds.length === 1 ? "Delete this response?" : `Delete ${confirmIds.length} responses?`}
          role="alertdialog"
          onClose={() => {
            if (!bulkDeleting && !deletingId) setConfirmIds(null);
          }}
        >
          <p className="muted">
            {confirmIds.length === 1
              ? "This response will be permanently deleted. This cannot be undone."
              : "These responses will be permanently deleted. This cannot be undone."}
          </p>
          <div className="modal-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setConfirmIds(null)}
              disabled={bulkDeleting || deletingId !== null}
              data-autofocus
            >
              Cancel
            </button>
            <button
              type="button"
              className="danger-button"
              onClick={() => void confirmDelete()}
              disabled={bulkDeleting || deletingId !== null}
            >
              {bulkDeleting || deletingId !== null ? "Deleting..." : "Delete"}
            </button>
          </div>
        </Modal>
      ) : null}
    </main>
  );
}

function ResponseDetail({
  response,
  form,
  questions,
  duplicateUtrs,
  busy,
  onManualStatusChange,
  onClose,
}: {
  response: ResponseRecord;
  form: FormRecord | null;
  questions: Question[];
  duplicateUtrs: string[];
  busy: boolean;
  onManualStatusChange: (next: ManualPaymentStatus) => void;
  onClose: () => void;
}) {
  const manualPayment = getManualPayment(response.metadata);
  // Non-resolving context: neutralize piping tokens in stored labels so the
  // detail view shows a readable placeholder, never raw `{{question_abc}}`.
  const questionLabels = new Map(
    questions.map((q) => [q.id, plainLabel(q.label, questions)]),
  );
  const answerEntries = Object.entries(response.answers);
  const summary = respondentSummary(response, form);
  const [copied, setCopied] = useState(false);

  async function copyId() {
    try {
      await navigator.clipboard.writeText(response.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard can be blocked; the id stays selectable */
    }
  }

  return (
    <>
    <div className="response-overlay print:hidden" role="presentation" onClick={onClose}>
      <section
        className="response-detail"
        role="dialog"
        aria-modal="true"
        aria-labelledby="response-detail-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="response-detail-header">
          <div>
            <p className="eyebrow">Response detail</p>
            <h2 id="response-detail-title">{summary.label}</h2>
            <p className="muted">Submitted {formatSubmitted(response.submittedAt)}</p>
            {typeof response.metadata?.email === "string" && response.metadata.email !== summary.label ? (
              <p className="muted">{response.metadata.email}</p>
            ) : null}
            {(() => {
              const who = respondentIdentity(response);
              return who ? (
                <p className="muted" data-testid="respondent-identity-detail">
                  Signed in as {who.name} ({who.email})
                  {!who.verified ? (
                    <span className="rs-unverified" title="This email was typed at sign-up and has not been confirmed">
                      Unverified
                    </span>
                  ) : null}
                </p>
              ) : null;
            })()}
            <div className="rs-id">
              <span className="rs-id-label">ID</span>
              <code>{response.id}</code>
              <button type="button" className="rs-id-copy" aria-label="Copy response ID" onClick={() => void copyId()}>
                {copied ? <CheckIcon /> : <CopyIcon />}
              </button>
              <span className="sr-only" role="status">
                {copied ? "Response ID copied" : ""}
              </span>
            </div>
          </div>
          <div className="response-detail-actions">
            <button type="button" className="fp-btn" aria-label="Print / save as PDF" onClick={() => window.print()}>
              <PrinterIcon />
              <span>Print / save as PDF</span>
            </button>
            <button
              className="close-button"
              type="button"
              onClick={onClose}
              aria-label="Close response detail"
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        <div className="answer-list">
          {answerEntries.map(([questionId, answer]) => (
            <div className="answer-item" key={questionId}>
              <span className="answer-question-label">
                {questionLabels.get(questionId) ?? questionId}
              </span>
              <strong>{renderAnswerValue(answer, questions.find((q) => q.id === questionId))}</strong>
            </div>
          ))}
        </div>

        {manualPayment ? (
          <div className="metadata-block">
            <p className="eyebrow">UPI payment</p>
            <ManualPaymentCell
              payment={manualPayment}
              duplicate={
                manualPayment.status !== "rejected" && duplicateUtrs.includes(manualPayment.utr)
              }
              busy={busy}
              onStatusChange={onManualStatusChange}
            />
          </div>
        ) : null}

        {response.metadata ? (
          <div className="metadata-block">
            <p className="eyebrow">Metadata</p>
            <pre>{JSON.stringify(response.metadata, null, 2)}</pre>
          </div>
        ) : null}
      </section>
    </div>
    {createPortal(
      <PrintableResponse response={response} form={form} questions={questions} label={summary.label} />,
      document.body,
    )}
    </>
  );
}

const PAYMENT_STATUS_LABEL: Record<ManualPaymentStatus, string> = {
  pending: "Pending verification",
  verified: "Verified",
  rejected: "Rejected",
};

function printAnswer(value: unknown, question?: Question) {
  if (question && isGridType(question.type)) return formatGridAnswer(question, value);
  if (Array.isArray(value)) {
    return value
      .map((v) => (isOtherAnswer(v) ? formatOtherAnswer(v) : String(v).trim()))
      .filter(Boolean)
      .join(", ");
  }
  if (typeof value === "string" && /^https?:\/\//.test(value)) {
    return (
      <a className="print-file-link" href={value}>
        View file
      </a>
    );
  }
  return formatResponseValue(value);
}

/**
 * Print-only view of one response (A4, black on white). Rendered into <body> so the
 * print stylesheet can hide the whole app and show just this block; on screen it
 * is display:none.
 */
function PrintableResponse({
  response,
  form,
  questions,
  label,
}: {
  response: ResponseRecord;
  form: FormRecord | null;
  questions: Question[];
  label: string;
}) {
  const manualPayment = getManualPayment(response.metadata);
  const known = new Set(questions.map((q) => q.id));
  const rows: Array<{ id: string; label: string; question?: Question }> = [
    ...questions.map((q) => ({ id: q.id, label: plainLabel(q.label, questions), question: q })),
    ...Object.keys(response.answers)
      .filter((id) => !known.has(id))
      .map((id) => ({ id, label: id })),
  ];
  return (
    <div className="print-response" data-testid="print-response">
      <h1>{form?.title ?? "Form response"}</h1>
      <dl className="print-meta">
        <div>
          <dt>Respondent</dt>
          <dd>{label}</dd>
        </div>
        <div>
          <dt>Submitted</dt>
          <dd>{formatSubmitted(response.submittedAt)}</dd>
        </div>
        {manualPayment ? (
          <div>
            <dt>Payment status</dt>
            <dd>
              {PAYMENT_STATUS_LABEL[manualPayment.status]}
              {manualPayment.utr ? ` (UTR ${manualPayment.utr})` : ""}
            </dd>
          </div>
        ) : null}
      </dl>
      <ol className="print-answers">
        {rows.map((row) => {
          const answer = response.answers[row.id];
          const empty = answer === undefined || answer === null || answer === "" || (Array.isArray(answer) && answer.length === 0);
          return (
            <li className="print-q" key={row.id}>
              <p className="print-q-label">{row.label}</p>
              <div className="print-q-answer">{empty ? "No answer" : printAnswer(answer, row.question)}</div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
