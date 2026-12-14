import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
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
import LuckyDrawDialog from "../components/LuckyDrawDialog";
import "../styles/luckyDraw.css";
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
  const headers = [
    "Submitted at",
    "Email",
    ...questions.map((q) => questionHeaderLabel(q, questions)),
    ...(includeUpi ? ["UPI UTR", "UPI proof URL", "UPI status"] : []),
  ];

  const rows = responses.map((response) => {
    const email =
      typeof response.metadata?.email === "string" ? response.metadata.email : "";
    return [
      response.submittedAt,
      email,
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
  const headers = [
    "Submitted at",
    "Email",
    ...questions.map((q) => questionHeaderLabel(q, questions)),
    ...(includeUpi ? ["UPI UTR", "UPI proof URL", "UPI status"] : []),
  ];

  const rows = responses.map((response) => {
    const email = typeof response.metadata?.email === "string" ? response.metadata.email : "";
    return [
      new Date(response.submittedAt).toLocaleString(),
      email,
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
  // Lucky draw: null until known; false for viewers (the draws API answers 403).
  const [canDraw, setCanDraw] = useState<boolean | null>(null);
  const [winnerSet, setWinnerSet] = useState<Set<string>>(new Set());
  const [winnersOnly, setWinnersOnly] = useState(false);
  const [showDraw, setShowDraw] = useState(false);

  async function loadWinners() {
    if (!formId) return;
    try {
      const data = await api.get<{ draws: Array<{ winnerResponseIds: string[] }> }>(`/api/forms/${formId}/draws`);
      setWinnerSet(new Set(data.draws.flatMap((d) => d.winnerResponseIds)));
      setCanDraw(true);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.code === "FORBIDDEN" || err.code === "FORM_NOT_FOUND")) setCanDraw(false);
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
      const query = new URLSearchParams({ limit: "20" });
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
    <main className="responses-shell">
      <header className="responses-header">
        <div>
          <button
            className="back-button"
            type="button"
            onClick={() => navigate("/dashboard")}
          >
            ← Dashboard
          </button>
          <p className="eyebrow">Responses</p>
          <h1>{form?.title ?? "Form responses"}</h1>
          <p className="muted">Review submissions collected from this form.</p>
        </div>

        <div className="responses-header-actions">
          <button
            className="secondary-button"
            type="button"
            disabled={(totalCount ?? responses.length) === 0 || exporting}
            onClick={() => void exportResponses("csv")}
          >
            {exporting ? "Exporting..." : "CSV"}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={(totalCount ?? responses.length) === 0 || exporting}
            onClick={() => void exportResponses("excel")}
          >
            {exporting ? "Exporting..." : "Excel"}
          </button>
          {canDraw ? (
            <button className="secondary-button" type="button" disabled={(totalCount ?? responses.length) === 0} onClick={() => setShowDraw(true)}>
              Lucky draw
            </button>
          ) : null}
          {winnerSet.size > 0 || winnersOnly ? (
            <label className="secondary-button" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <input
                type="checkbox"
                checked={winnersOnly}
                onChange={(e) => {
                  setWinnersOnly(e.target.checked);
                  setCursorHistory([]);
                  void loadResponses(undefined, { quiet: true, winnersOnly: e.target.checked });
                }}
              />
              Winners only
            </label>
          ) : null}
          <Link className="secondary-link" to={`/forms/${formId}/reports`}>
            Reports
          </Link>
          <Link className="secondary-link" to={`/forms/${formId}/edit`}>
            Edit form
          </Link>
        </div>
      </header>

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

      <section className="response-summary">
        <div>
          <span className="summary-label">Total responses</span>
          <strong>{totalCount ?? "—"}</strong>
        </div>
        <div>
          <span className="summary-label">Showing</span>
          <strong>{responses.length}</strong>
        </div>
        <div>
          <span className="summary-label">Page</span>
          <strong>{cursorHistory.length + 1}</strong>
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

      <section className="responses-card">
        {responses.length === 0 ? (
          <div className="empty-dashboard">
            <p className="eyebrow">No responses yet</p>
            <h2>Share your form to collect responses.</h2>
            <p className="muted">Submitted responses will appear here.</p>
          </div>
        ) : (
          <div className="response-list">
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  checked={allOnPageSelected}
                  onChange={() =>
                    setSelectedIds(allOnPageSelected ? new Set() : new Set(responses.map((r) => r.id)))
                  }
                />
                <span className="muted">Select all on this page</span>
              </label>
              {selectedOnPage.length > 0 ? (
                <button
                  type="button"
                  className="danger-button"
                  style={{ padding: "8px 12px", fontSize: "0.82rem" }}
                  disabled={bulkDeleting}
                  onClick={() => setConfirmIds(selectedOnPage)}
                >
                  Delete selected ({selectedOnPage.length})
                </button>
              ) : null}
            </div>
            {responses.map((response) => {
              const manualPayment = getManualPayment(response.metadata);
              return (
              <div
                key={response.id}
                style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
              >
                <input
                  type="checkbox"
                  aria-label={`Select response ${response.id}`}
                  checked={selectedIds.has(response.id)}
                  onChange={() => toggleSelected(response.id)}
                />
                <button
                  className="response-row"
                  type="button"
                  style={{ flex: 1 }}
                  onClick={() => void openResponse(response.id)}
                >
                  <span>
                    <strong>
                      {new Date(response.submittedAt).toLocaleString()}
                    </strong>
                    <small>{response.id}</small>
                  </span>
                  {winnerSet.has(response.id) ? (
                    <span className="winner-badge" title="Won a lucky draw">{"\u2605"} Winner</span>
                  ) : null}
                  <span className="response-arrow">View →</span>
                </button>
                <button
                  type="button"
                  className="danger-button"
                  style={{ flexShrink: 0, padding: "8px 10px", fontSize: "0.78rem" }}
                  disabled={deletingId === response.id}
                  onClick={() => setConfirmIds([response.id])}
                  title="Delete response"
                >
                  {deletingId === response.id ? "..." : "Delete"}
                </button>
                {manualPayment ? (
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
                ) : null}
              </div>
              );
            })}
          </div>
        )}

        <nav className="pagination-controls" aria-label="Response pagination">
          <button
            className="secondary-button compact"
            type="button"
            disabled={cursorHistory.length === 0 || loadingMore}
            onClick={() => void goPrevious()}
          >
            Previous
          </button>
          <span className="muted">Page {cursorHistory.length + 1}</span>
          <button
            className="secondary-button compact"
            type="button"
            disabled={!nextCursor || loadingMore}
            onClick={() => void goNext()}
          >
            {loadingMore ? "Loading..." : "Next"}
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
          }}
          questions={questions}
          duplicateUtrs={manualReview.duplicateUtrs}
          busy={manualReview.busyIds.has(selectedResponse.id)}
          onManualStatusChange={(next) =>
            void manualReview.changeStatus(selectedResponse.id, next)
          }
          onClose={() => setSelectedResponse(null)}
        />
      ) : null}

      {showDraw && formId ? (
        <LuckyDrawDialog
          formId={formId}
          formTitle={form?.title ?? "form"}
          questions={form?.schema?.sections?.flatMap((s) => s.questions) ?? []}
          onClose={() => setShowDraw(false)}
          onWinnersChanged={() => void loadWinners()}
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
  questions,
  duplicateUtrs,
  busy,
  onManualStatusChange,
  onClose,
}: {
  response: ResponseRecord;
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

  return (
    <div className="response-overlay" role="presentation" onClick={onClose}>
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
            <h2 id="response-detail-title">
              Submitted {new Date(response.submittedAt).toLocaleString()}
            </h2>
            {typeof response.metadata?.email === "string" ? (
              <p className="muted">{response.metadata.email}</p>
            ) : null}
          </div>
          <button
            className="close-button"
            type="button"
            onClick={onClose}
            aria-label="Close response detail"
          >
            ×
          </button>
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
  );
}
