import { useEffect, useRef, useState } from "react";
import Modal from "./Modal";
import { CheckIcon, TrashIcon } from "./FormPageHeader";
import { api, ApiRequestError } from "../lib/api";
import {
  dayToIso,
  filtersQuery,
  DRAW_MODE_HELP,
  DRAW_MODE_LABEL,
  DRAW_READ_ONLY_NOTE,
  luckyDrawIntro,
  winnersCsv,
  winnersText,
  type DrawDetails,
  type DrawFilters,
  type DrawMode,
  type DrawSummary,
  type DrawWinner,
} from "../lib/luckyDraw";
import { formatSubmitted, respondentSummaryForQuestions } from "../lib/respondent";
import type { Question } from "../types";
import { filterToApi, type FilterState } from "../lib/reportFilters";
import "../styles/luckyDraw.css";

const SUSPENSE_MS = 1500;
const MAX_WINNERS = 1000;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function downloadText(name: string, text: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Lucky draw: pick N random winners among a form's responses. Selection happens on the server
 * (crypto randomness); this dialog only sets it up and reveals the saved result.
 */
export default function LuckyDrawDialog({
  formId,
  formTitle,
  questions,
  reportFilter,
  onClose,
  onWinnersChanged,
}: {
  formId: string;
  formTitle: string;
  questions: Question[];
  /** Rules applied on the Reports page; the eligible pool uses the same rules. */
  reportFilter?: FilterState;
  onClose: () => void;
  /** Called after a draw is created, replaced or deleted (refresh the Winners badges). */
  onWinnersChanged?: () => void;
}) {
  const [view, setView] = useState<"setup" | "drawing" | "reveal">("setup");
  const [count, setCount] = useState(6);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [excludePrevious, setExcludePrevious] = useState(false);
  const [onePerEmail, setOnePerEmail] = useState(false);
  const [fromDay, setFromDay] = useState("");
  const [toDay, setToDay] = useState("");
  const [eligible, setEligible] = useState<number | null>(null);
  const [caps, setCaps] = useState({ collectsEmail: false, collectsPayment: false });
  const [mode, setMode] = useState<DrawMode>("multiple");
  const [readOnly, setReadOnly] = useState(false);
  const [savingMode, setSavingMode] = useState(false);
  const oneDrawPerForm = mode === "once";
  const [past, setPast] = useState<DrawSummary[]>([]);
  const [details, setDetails] = useState<DrawDetails | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [ticker, setTicker] = useState(1);
  const [announce, setAnnounce] = useState("");
  const [copied, setCopied] = useState(false);
  const [animate, setAnimate] = useState(false);

  const filters: DrawFilters = {
    ...(verifiedOnly && caps.collectsPayment ? { verifiedPaymentOnly: true } : {}),
    ...(excludePrevious ? { excludePreviousWinners: true } : {}),
    ...(onePerEmail && caps.collectsEmail ? { oneEntryPerEmail: true } : {}),
    ...(dayToIso(fromDay) ? { from: dayToIso(fromDay) } : {}),
    ...(dayToIso(toDay, true) ? { to: dayToIso(toDay, true) } : {}),
    ...(filterToApi(reportFilter ?? null) ? { rules: filterToApi(reportFilter ?? null)! } : {}),
  };
  const query = filtersQuery(filters);

  async function loadPast() {
    try {
      const data = await api.get<{ draws: DrawSummary[]; collectsEmail: boolean; collectsPayment: boolean; mode?: DrawMode }>(`/api/forms/${formId}/draws`);
      setPast(data.draws);
      setMode(data.mode === "once" ? "once" : "multiple");
      setReadOnly(false);
      setCaps({ collectsEmail: data.collectsEmail, collectsPayment: data.collectsPayment });
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "FORBIDDEN") {
        setReadOnly(true);
        return;
      }
      setError(err instanceof ApiRequestError ? err.message : "Could not load past draws.");
    }
  }
  async function changeMode(next: DrawMode) {
    if (savingMode || next === mode) return;
    setError("");
    setSavingMode(true);
    try {
      await api.patch(`/api/forms/${formId}/draws/settings`, { mode: next });
      setMode(next);
      setAnnounce(next === "once" ? "Only one draw is allowed for this form" : "More than one draw is allowed for this form");
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Could not change the draw setting.");
    } finally {
      setSavingMode(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on open; setState happens after await
    void loadPast();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formId]);

  // One draw per form: show the existing draw instead of the setup form.
  useEffect(() => {
    if (oneDrawPerForm && past.length > 0 && view === "setup" && !details) {
      void openDraw(past[0]!.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, past]);

  // Live eligible count, computed on the server for the current filters.
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .get<{ eligibleCount: number }>(`/api/forms/${formId}/draws/eligible${query}`)
        .then((data) => { if (!cancelled) setEligible(data.eligibleCount); })
        .catch(() => { if (!cancelled) setEligible(null); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [formId, query]);

  // Shuffling numbers while the draw is "in progress".
  const tickTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (tickTimer.current) clearInterval(tickTimer.current); }, []);

  const max = Math.max(1, Math.min(MAX_WINNERS, eligible ?? MAX_WINNERS));
  const tooMany = eligible !== null && eligible > 0 && count > eligible;

  function showResult(result: DrawDetails, withAnimation: boolean) {
    setDetails(result);
    setAnimate(withAnimation && !prefersReducedMotion());
    setView("reveal");
    const n = result.winners.length;
    setAnnounce(`${n} winner${n === 1 ? "" : "s"} drawn`);
  }

  async function draw(winnerCount: number) {
    setError("");
    setBusy(true);
    const reduced = prefersReducedMotion();
    const started = Date.now();
    if (!reduced) {
      setView("drawing");
      const top = Math.max(1, eligible ?? 100);
      tickTimer.current = setInterval(() => setTicker((t) => ((t * 7 + 3) % top) + 1), 70);
    }
    try {
      const result = await api.post<DrawDetails>(`/api/forms/${formId}/draws`, { winnerCount, filters });
      if (!reduced) await new Promise((r) => setTimeout(r, Math.max(0, SUSPENSE_MS - (Date.now() - started))));
      showResult(result, true);
      void loadPast();
      onWinnersChanged?.();
    } catch (err) {
      setView("setup");
      const details = err instanceof ApiRequestError ? (err.details as { eligibleCount?: number } | undefined) : undefined;
      if (typeof details?.eligibleCount === "number") setEligible(details.eligibleCount);
      setError(err instanceof ApiRequestError ? err.message : "Could not run the draw. Check your connection and try again.");
      if (err instanceof ApiRequestError && err.code === "DRAW_ALREADY_DONE") void loadPast();
    } finally {
      if (tickTimer.current) { clearInterval(tickTimer.current); tickTimer.current = null; }
      setBusy(false);
    }
  }

  async function openDraw(id: string) {
    setError("");
    try {
      showResult(await api.get<DrawDetails>(`/api/forms/${formId}/draws/${id}`), false);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Could not open that draw.");
    }
  }

  async function removeDraw(id: string) {
    if (!confirm("Delete this saved draw? Its winners lose the Winners badge.")) return;
    try {
      await api.delete(`/api/forms/${formId}/draws/${id}`);
      if (details?.draw.id === id) { setDetails(null); setView("setup"); }
      void loadPast();
      onWinnersChanged?.();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Could not delete the draw.");
    }
  }

  async function replace(responseId: string) {
    if (!details) return;
    setReplacing(responseId);
    setError("");
    try {
      const result = await api.post<DrawDetails>(`/api/forms/${formId}/draws/${details.draw.id}/replace`, { responseId });
      setDetails(result);
      setAnnounce("Winner replaced");
      void loadPast();
      onWinnersChanged?.();
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Could not redraw that winner.");
    } finally {
      setReplacing(null);
    }
  }

  async function copyWinners() {
    if (!details) return;
    try {
      await navigator.clipboard.writeText(winnersText(details, questions));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Copy failed. Download the CSV instead.");
    }
  }

  function summaryOf(w: Extract<DrawWinner, { deleted: false }>) {
    return respondentSummaryForQuestions(
      {
        id: w.responseId,
        formId,
        answers: w.answers,
        metadata: w.email ? { email: w.email } : null,
        respondentName: w.name,
        responseNumber: w.responseNumber,
        submittedAt: w.submittedAt,
      },
      questions,
    );
  }

  const slug = formTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "form";

  return (
    <Modal title="Lucky draw" onClose={onClose} wide sheet>
      <div className="lucky-draw">
        <p className="lucky-intro">
          {luckyDrawIntro(mode)}
        </p>
        {readOnly ? (
          <p className="lucky-note" data-testid="lucky-readonly">{DRAW_READ_ONLY_NOTE}</p>
        ) : view !== "drawing" ? (
          <div className="lucky-mode">
            <div className="lucky-mode-text">
              <span id="lucky-mode-label" className="lucky-mode-label">{DRAW_MODE_LABEL}</span>
              <small id="lucky-mode-help" className="lucky-mode-help">{DRAW_MODE_HELP}</small>
            </div>
            <button
              type="button"
              role="switch"
              className="lucky-switch"
              aria-checked={oneDrawPerForm}
              aria-labelledby="lucky-mode-label"
              aria-describedby="lucky-mode-help"
              disabled={savingMode || busy}
              onClick={() => void changeMode(oneDrawPerForm ? "multiple" : "once")}
            >
              <span className="lucky-switch-thumb" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        <p className="sr-only" role="status" aria-live="polite">{announce}</p>
        {error ? <p className="submit-error" role="alert">{error}</p> : null}

        {view === "setup" && !readOnly ? (
          <div className="lucky-setup">
            <div className="lucky-field">
              <label htmlFor="lucky-count">Number of winners</label>
              <div className="lucky-stepper">
                <button type="button" className="lucky-step" aria-label="One fewer winner" disabled={count <= 1} onClick={() => setCount((c) => Math.max(1, c - 1))}>{"\u2212"}</button>
                <input
                  id="lucky-count"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={max}
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Math.min(MAX_WINNERS, Math.floor(Number(e.target.value) || 1))))}
                />
                <button type="button" className="lucky-step" aria-label="One more winner" disabled={count >= max} onClick={() => setCount((c) => Math.min(max, c + 1))}>+</button>
              </div>
            </div>

            <fieldset className="lucky-filters">
              <legend>Who can win</legend>
              {caps.collectsPayment ? (
                <label className="lucky-check"><input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} /> Only responses with verified payment</label>
              ) : null}
              <label className="lucky-check"><input type="checkbox" checked={excludePrevious} onChange={(e) => setExcludePrevious(e.target.checked)} /> Exclude previous winners</label>
              {caps.collectsEmail ? (
                <label className="lucky-check"><input type="checkbox" checked={onePerEmail} onChange={(e) => setOnePerEmail(e.target.checked)} /> One entry per email</label>
              ) : null}
              <div className="lucky-dates">
                <label className="lucky-date"><span>From</span><input type="date" value={fromDay} onChange={(e) => setFromDay(e.target.value)} /></label>
                <label className="lucky-date"><span>To</span><input type="date" value={toDay} min={fromDay || undefined} onChange={(e) => setToDay(e.target.value)} /></label>
              </div>
            </fieldset>

            <p className="lucky-eligible" aria-live="polite" data-testid="lucky-eligible">
              {eligible === null ? (
                <>
                  <span className="lucky-skeleton" aria-hidden="true" />
                  <span className="sr-only">Counting eligible responses…</span>
                </>
              ) : (
                `${eligible} eligible response${eligible === 1 ? "" : "s"}`
              )}
            </p>
            {eligible === 0 ? <p className="lucky-note">No responses match these filters yet.</p> : null}
            {tooMany ? (
              <p className="lucky-note">
                Only {eligible} response{eligible === 1 ? "" : "s"} can win.{" "}
                <button type="button" className="link-button" onClick={() => setCount(eligible!)}>Draw all {eligible}</button>
              </p>
            ) : null}

            <button type="button" className="lucky-btn is-primary lucky-draw-btn" disabled={busy || eligible === 0 || tooMany} onClick={() => void draw(count)}>
              Draw winners
            </button>

            <section className="lucky-past" aria-label="Past draws">
              <h3>Past draws</h3>
              {past.length === 0 ? (
                <p className="muted">No draws yet. Draws are saved automatically.</p>
              ) : (
                <ul>
                  {past.map((d) => (
                    <li key={d.id}>
                      <button type="button" className="lucky-past-open" onClick={() => void openDraw(d.id)}>
                        <span className="lucky-past-when">{formatSubmitted(d.createdAt)}</span>
                        <span className="lucky-past-count">{d.winnerCount} of {d.eligibleCount}</span>
                        <span className="muted lucky-past-by">{d.drawnBy ? `by ${d.drawnBy}` : ""}</span>
                      </button>
                      <button type="button" className="lucky-past-delete" aria-label={`Delete draw from ${formatSubmitted(d.createdAt)}`} onClick={() => void removeDraw(d.id)}>
                        <TrashIcon />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}

        {view === "drawing" ? (
          <div className="lucky-drawing" aria-busy="true">
            <span className="lucky-ticker" aria-hidden="true">#{ticker}</span>
            <p>Drawing {count} winner{count === 1 ? "" : "s"}…</p>
          </div>
        ) : null}

        {view === "reveal" && details ? (
          <div className="lucky-reveal">
            <p className="lucky-reveal-meta">
              <strong>
                {details.winners.length} winner{details.winners.length === 1 ? "" : "s"}
              </strong>{" "}
              from {details.draw.eligibleCount} eligible {"\u00b7"} {formatSubmitted(details.draw.createdAt)}
              {details.draw.drawnBy ? ` ${"\u00b7"} by ${details.draw.drawnBy}` : ""}
            </p>
            <ol className={`lucky-winners${animate ? " is-animated" : ""}`}>
              {details.winners.map((w, i) => {
                const summary = w.deleted ? null : summaryOf(w);
                return (
                  <li key={`${w.position}-${w.responseId}`} className="lucky-winner" style={{ ["--i" as string]: i }}>
                    <span className="lucky-winner-pos" aria-hidden="true">{w.position}</span>
                    {w.deleted || !summary ? (
                      <span className="lucky-winner-body muted">This response was deleted after the draw.</span>
                    ) : (
                      <span className="lucky-winner-body">
                        <strong className="lucky-winner-name">{summary.label}</strong>
                        <small className="lucky-winner-meta">
                          Response #{w.responseNumber ?? "?"} {"\u00b7"} {formatSubmitted(w.submittedAt)}
                        </small>
                        {summary.details.length > 0 ? (
                          <small className="lucky-winner-preview">{summary.details.join(" \u00b7 ")}</small>
                        ) : null}
                      </span>
                    )}
                    {oneDrawPerForm ? null : (
                      <button
                        type="button"
                        className="lucky-btn is-small"
                        disabled={replacing !== null}
                        aria-label={`Redraw a replacement for winner ${w.position}`}
                        onClick={() => void replace(w.responseId)}
                      >
                        {replacing === w.responseId ? "…" : "Redraw"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
            <div className="lucky-actions">
              {oneDrawPerForm ? null : (
                <button type="button" className="lucky-btn is-primary" onClick={() => { setError(""); setView("setup"); }}>Draw again</button>
              )}
              <button type="button" className="lucky-btn" onClick={() => void copyWinners()}>{copied ? "Copied" : "Copy winners"}</button>
              <button type="button" className="lucky-btn" aria-label="Download winners CSV" onClick={() => downloadText(`${slug}-winners.csv`, winnersCsv(details, questions))}>Download CSV</button>
              <span className="lucky-saved" title="Draws are saved automatically">
                <CheckIcon width={14} height={14} />
                Saved
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
