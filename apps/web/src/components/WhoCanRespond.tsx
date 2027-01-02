import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ApiRequestError } from "../lib/api";
import {
  attendanceCsv,
  CODE_MAX,
  CODE_MIN,
  DOMAINS_MAX,
  ENTRIES_MAX,
  fetchAccess,
  fetchAttendance,
  generateAccessCode,
  normalizeDomainInput,
  parseEntriesCsv,
  parseEntriesText,
  saveAccess,
  saveAccessEntries,
  STRENGTH_LINES,
  type AccessConfig,
  type AccessMode,
  type AccessUpdate,
  type Attendance,
  type EntriesResult,
  type EntryKind,
} from "../lib/formAccess";

type Choice = "anyone" | "domain" | "list" | "code";

const CHOICES: Array<{ id: Choice; title: string; hint: string }> = [
  { id: "anyone", title: "Anyone with the link", hint: "No restriction." },
  { id: "domain", title: "Email domain", hint: "For example everyone at @college.edu.in." },
  { id: "list", title: "Approved list", hint: "Emails or roll numbers you upload." },
  { id: "code", title: "Access code", hint: "One shared code you give out." },
];

const MAX_FILE_BYTES = 1_000_000;

function choiceOf(mode: AccessMode): Choice {
  return mode === "email_list" || mode === "roll_list" ? "list" : mode;
}

function modeOf(choice: Choice, kind: EntryKind): AccessMode {
  if (choice === "list") return kind === "email" ? "email_list" : "roll_list";
  return choice;
}

function messageOf(err: unknown): string {
  return err instanceof ApiRequestError ? err.message : "Could not reach Qivo. Try again.";
}

function summarise(result: EntriesResult, kind: EntryKind): string {
  const noun = kind === "email" ? "emails" : "roll numbers";
  const parts = [`${result.total} ${noun} on the list`];
  if (result.duplicates > 0) parts.push(`${result.duplicates} duplicate${result.duplicates === 1 ? "" : "s"} skipped`);
  if (result.invalidCount > 0) parts.push(`${result.invalidCount} not valid`);
  return parts.join(", ") + ".";
}

type Props = {
  formId: string;
  /** Reports the saved mode so the editor can lock the sign-in switch. */
  onModeChange?: (mode: AccessMode) => void;
};

/**
 * Editor settings block "Who can respond". It has its own Save (it does not
 * ride on the big settings PATCH). The server never returns the code or the
 * list, only counts, so a list is always replaced as a whole.
 */
export default function WhoCanRespond({ formId, onModeChange }: Props) {
  const [config, setConfig] = useState<AccessConfig | null>(null);
  const [loadError, setLoadError] = useState("");
  const [choice, setChoice] = useState<Choice>("anyone");
  const [kind, setKind] = useState<EntryKind>("email");
  const [domains, setDomains] = useState<string[]>([]);
  const [domainInput, setDomainInput] = useState("");
  const [domainError, setDomainError] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [editingCode, setEditingCode] = useState(false);
  const [pasted, setPasted] = useState("");
  const [fileNote, setFileNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [attendance, setAttendance] = useState<Attendance | null>(null);
  const [attendanceError, setAttendanceError] = useState("");
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const onModeChangeRef = useRef(onModeChange);
  useEffect(() => {
    onModeChangeRef.current = onModeChange;
  });

  const applyConfig = useCallback((next: AccessConfig) => {
    setConfig(next);
    setChoice(choiceOf(next.mode));
    if (next.mode === "email_list") setKind("email");
    if (next.mode === "roll_list") setKind("roll");
    setDomains(next.domains);
    onModeChangeRef.current?.(next.mode);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchAccess(formId)
      .then((next) => {
        if (!cancelled) applyConfig(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(messageOf(err));
      });
    return () => {
      cancelled = true;
    };
  }, [formId, applyConfig]);

  function addDomain() {
    const raw = domainInput.trim();
    if (!raw) return;
    const value = normalizeDomainInput(raw);
    if (!value) {
      setDomainError("Enter a domain like college.edu.in.");
      return;
    }
    if (domains.includes(value)) {
      setDomainInput("");
      setDomainError("");
      return;
    }
    if (domains.length >= DOMAINS_MAX) {
      setDomainError(`You can add up to ${DOMAINS_MAX} domains.`);
      return;
    }
    setDomains([...domains, value]);
    setDomainInput("");
    setDomainError("");
  }

  function onDomainKey(event: KeyboardEvent<HTMLInputElement>) {
    // The settings live inside the big settings form: Enter must not submit it.
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addDomain();
    }
  }

  function onFile(file: File | undefined) {
    setFileNote("");
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setFileNote("That file is too large. Use a file under 1 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const entries = parseEntriesCsv(typeof reader.result === "string" ? reader.result : "");
      if (entries.length === 0) {
        setFileNote("No entries found in that file.");
        return;
      }
      setPasted(entries.join("\n"));
      setFileNote(`Read ${entries.length} entries from ${file.name}.`);
    };
    reader.onerror = () => setFileNote("Could not read that file.");
    reader.readAsText(file);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function handleSave() {
    setError("");
    setStatus("");
    const mode = modeOf(choice, kind);
    let update: AccessUpdate;
    if (mode === "domain") {
      if (domains.length === 0) {
        setError("Add at least one email domain.");
        return;
      }
      update = { mode, domains };
    } else if (mode === "code") {
      const code = codeInput.trim();
      const needsCode = !config?.codeSet || editingCode;
      if (needsCode && (code.length < CODE_MIN || code.length > CODE_MAX)) {
        setError(`Enter a code of ${CODE_MIN} to ${CODE_MAX} characters, or use Generate.`);
        return;
      }
      update = needsCode ? { mode, code } : { mode };
    } else if (mode === "email_list" || mode === "roll_list") {
      update = { mode };
    } else {
      update = { mode: "anyone" };
    }
    const entries = choice === "list" ? parseEntriesText(pasted) : [];
    if (entries.length > ENTRIES_MAX) {
      setError(`A list can hold up to ${ENTRIES_MAX} entries. You have ${entries.length}.`);
      return;
    }
    setSaving(true);
    try {
      let listNote = "";
      if (entries.length > 0) {
        const result = await saveAccessEntries(formId, kind, entries);
        listNote = " " + summarise(result, kind);
        setPasted("");
        setFileNote("");
      }
      const next = await saveAccess(formId, update);
      applyConfig(next);
      setCodeInput("");
      setEditingCode(false);
      setAttendance(null);
      setStatus("Saved." + listNote);
    } catch (err) {
      setError(messageOf(err));
      // The list may have been stored before the mode change failed.
      void fetchAccess(formId)
        .then((latest) => setConfig(latest))
        .catch(() => undefined);
    } finally {
      setSaving(false);
    }
  }

  async function handleAttendance() {
    setAttendanceError("");
    setLoadingAttendance(true);
    try {
      setAttendance(await fetchAttendance(formId));
    } catch (err) {
      setAttendanceError(messageOf(err));
    } finally {
      setLoadingAttendance(false);
    }
  }

  async function copyNotResponded() {
    if (!attendance) return;
    try {
      await navigator.clipboard.writeText(attendance.notResponded.map((r) => r.label).join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  function downloadNotResponded() {
    if (!attendance) return;
    const blob = new Blob([attendanceCsv(attendance.notResponded)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "not-responded.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  if (loadError) {
    return (
      <p className="settings-note settings-note-warning" role="alert">
        {loadError}
      </p>
    );
  }
  if (!config) {
    return (
      <p className="settings-note" role="status">
        Loading who can respond...
      </p>
    );
  }

  const selectedMode = modeOf(choice, kind);
  const savedListCount = kind === "email" ? config.entries.email : config.entries.roll;
  const pastedCount = parseEntriesText(pasted).length;
  const codeFieldVisible = !config.codeSet || editingCode;

  return (
    <div className="wcr" data-testid="who-can-respond">
      <fieldset className="wcr-choices">
        <legend className="wcr-legend">Who can respond</legend>
        {CHOICES.map((c) => (
          <label key={c.id} className={`wcr-choice${choice === c.id ? " is-selected" : ""}`}>
            <input
              type="radio"
              name="who-can-respond"
              value={c.id}
              checked={choice === c.id}
              onChange={() => {
                setChoice(c.id);
                setStatus("");
                setError("");
              }}
            />
            <span>
              <strong>{c.title}</strong>
              <small>{c.hint}</small>
            </span>
          </label>
        ))}
      </fieldset>

      <p className="wcr-strength" data-testid="access-strength">
        {STRENGTH_LINES[selectedMode]}
      </p>

      {choice === "domain" ? (
        <div className="wcr-panel">
          <label htmlFor="wcr-domain">Allowed email domains</label>
          {domains.length > 0 ? (
            <ul className="wcr-chips" aria-label="Allowed domains">
              {domains.map((d) => (
                <li key={d} className="wcr-chip">
                  <span>@{d}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${d}`}
                    onClick={() => setDomains(domains.filter((x) => x !== d))}
                  >
                    x
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="wcr-row">
            <input
              id="wcr-domain"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="college.edu.in"
              value={domainInput}
              onChange={(e) => {
                setDomainInput(e.target.value);
                setDomainError("");
              }}
              onKeyDown={onDomainKey}
              aria-invalid={domainError ? true : undefined}
              aria-describedby={domainError ? "wcr-domain-err" : undefined}
            />
            <button type="button" className="secondary-button compact" onClick={addDomain}>
              Add
            </button>
          </div>
          {domainError ? (
            <p id="wcr-domain-err" className="wcr-error" role="alert">
              {domainError}
            </p>
          ) : null}
          <small className="muted">
            Matches the exact domain and its subdomains. Respondents must sign in with Google.
          </small>
        </div>
      ) : null}

      {choice === "list" ? (
        <div className="wcr-panel">
          <div className="wcr-kind" role="radiogroup" aria-label="What is on the list">
            <label className={kind === "email" ? "is-selected" : ""}>
              <input type="radio" name="wcr-kind" checked={kind === "email"} onChange={() => setKind("email")} />
              <span>Emails (Google sign-in)</span>
            </label>
            <label className={kind === "roll" ? "is-selected" : ""}>
              <input type="radio" name="wcr-kind" checked={kind === "roll"} onChange={() => setKind("roll")} />
              <span>Roll numbers</span>
            </label>
          </div>
          <p className="wcr-count" data-testid="list-count">
            {savedListCount} {kind === "email" ? "emails" : "roll numbers"} saved
            {savedListCount > 0 ? ` (${kind === "email" ? config.responded.email : config.responded.roll} responded)` : ""}.
          </p>
          <label htmlFor="wcr-paste">
            {savedListCount > 0 ? "Replace the list" : "Add the list"} (one per line, up to {ENTRIES_MAX})
          </label>
          <textarea
            id="wcr-paste"
            rows={6}
            spellCheck={false}
            autoCapitalize="none"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={kind === "email" ? "asha@college.edu.in\nravi@college.edu.in" : "2021-CS-014\n2021-CS-015"}
          />
          <div className="wcr-row wcr-row-wrap">
            <span className="wcr-count" aria-live="polite">
              {pastedCount} {pastedCount === 1 ? "entry" : "entries"} ready
            </span>
            <input
              ref={fileRef}
              id="wcr-file"
              className="wcr-file"
              type="file"
              accept=".csv,text/csv,text/plain,.txt"
              aria-label="Upload a CSV file"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
            <button type="button" className="secondary-button compact" onClick={() => fileRef.current?.click()}>
              Upload CSV
            </button>
          </div>
          {fileNote ? (
            <p className="wcr-note" role="status">
              {fileNote}
            </p>
          ) : null}
          <small className="muted">
            {kind === "email"
              ? "Pasting a list replaces the current one. Only Google accounts on the list can respond, once each."
              : "Pasting a list replaces the current one. Upper or lower case and spaces do not matter."}{" "}
            Save to apply. The list is never shown again, only counts.
          </small>
          {config.mode === "roll_list" && kind === "roll" ? (
            <div className="wcr-attendance">
              <div className="wcr-row wcr-row-wrap">
                <strong>Who has not responded</strong>
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() => void handleAttendance()}
                  disabled={loadingAttendance}
                >
                  {loadingAttendance ? "Loading..." : attendance ? "Refresh" : "Show"}
                </button>
              </div>
              {attendanceError ? (
                <p className="wcr-error" role="alert">
                  {attendanceError}
                </p>
              ) : null}
              {attendance ? (
                <div data-testid="attendance">
                  <p className="wcr-count">
                    {attendance.responded} of {attendance.total} responded.{" "}
                    {attendance.notResponded.length} not yet.
                  </p>
                  {attendance.notResponded.length > 0 ? (
                    <>
                      <ul className="wcr-missing">
                        {attendance.notResponded.map((r) => (
                          <li key={r.label}>{r.label}</li>
                        ))}
                      </ul>
                      <div className="wcr-row wcr-row-wrap">
                        <button type="button" className="secondary-button compact" onClick={() => void copyNotResponded()}>
                          {copied ? "Copied" : "Copy"}
                        </button>
                        <button type="button" className="secondary-button compact" onClick={downloadNotResponded}>
                          Download CSV
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {choice === "code" ? (
        <div className="wcr-panel">
          {config.codeSet && !editingCode ? (
            <>
              <p className="wcr-count" data-testid="code-set">
                Code is set. It is not shown again.
              </p>
              <div className="wcr-row wcr-row-wrap">
                <button type="button" className="secondary-button compact" onClick={() => setEditingCode(true)}>
                  Change
                </button>
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() => {
                    setCodeInput(generateAccessCode());
                    setEditingCode(true);
                  }}
                >
                  Generate new
                </button>
              </div>
            </>
          ) : null}
          {codeFieldVisible ? (
            <>
              <label htmlFor="wcr-code">Access code ({CODE_MIN} to {CODE_MAX} characters)</label>
              <div className="wcr-row">
                <input
                  id="wcr-code"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={CODE_MAX}
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                />
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() => setCodeInput(generateAccessCode())}
                >
                  Generate
                </button>
              </div>
              <small className="muted">
                Copy the code before you save. After saving it is never shown again. Capital letters and spaces do not
                matter.
              </small>
            </>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="wcr-error" role="alert">
          {error}
        </p>
      ) : null}
      {status ? (
        <p className="wcr-note" role="status">
          {status}
        </p>
      ) : null}
      <div className="wcr-actions">
        <button type="button" className="primary-button compact" onClick={() => void handleSave()} disabled={saving}>
          {saving ? "Saving..." : "Save who can respond"}
        </button>
      </div>
    </div>
  );
}
