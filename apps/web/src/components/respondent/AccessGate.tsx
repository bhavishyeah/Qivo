import { useRef, useState, type CSSProperties, type FormEvent } from "react";

type Props = {
  mode: "code" | "roll_list";
  /** Resolves with null when the value was accepted, or the plain message to show. */
  onVerify: (value: string) => Promise<string | null>;
  /** A message from a rejected submit, shown until the respondent edits the field. */
  initialError?: string;
  accent?: string | null | undefined;
};

/**
 * Shown instead of the questions on an access code or roll number form. The
 * server checks the value (POST /access-check); the same value is then sent
 * with the submit, order and draft calls, where the server checks it again.
 */
export default function AccessGate({ mode, onVerify, initialError = "", accent }: Props) {
  const isCode = mode === "code";
  const [value, setValue] = useState("");
  const [error, setError] = useState(initialError);
  const [working, setWorking] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);


  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) {
      setError(isCode ? "Enter the access code." : "Enter your roll number.");
      inputRef.current?.focus();
      return;
    }
    setWorking(true);
    setError("");
    try {
      const message = await onVerify(trimmed);
      if (message) {
        setError(message);
        inputRef.current?.focus();
      }
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="public-form-body access-gate" aria-labelledby="access-gate-title" data-testid="access-gate">
      <h2 id="access-gate-title" className="access-gate-title">
        {isCode ? "Enter the access code" : "Enter your roll number"}
      </h2>
      <p className="access-gate-lead">
        {isCode
          ? "This form is only for people who have the access code. Ask the organiser if you do not have it."
          : "This form is only for people on the organiser's list. Enter your roll number to continue."}
      </p>
      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="question-field">
          <label htmlFor="access-gate-input">
            <span className="question-label">{isCode ? "Access code" : "Roll number"}</span>
          </label>
          <input
            id="access-gate-input"
            ref={inputRef}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={isCode ? 40 : 100}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError("");
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "access-gate-error" : undefined}
          />
        </div>
        {error ? (
          <p id="access-gate-error" className="submit-error" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          className="submit-button access-gate-button"
          disabled={working}
          style={accent ? ({ background: accent } as CSSProperties) : undefined}
        >
          {working ? "Checking..." : "Continue"}
        </button>
      </form>
    </section>
  );
}
