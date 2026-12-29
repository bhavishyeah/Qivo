import { CONSENT_DETAIL, CONSENT_SENTENCE } from "../../lib/consentCopy";

/**
 * The consent card. Accept and Reject are the SAME size, weight and style: no
 * filled primary button, no pre-selection, no dark pattern. Terms and Privacy
 * open in a new tab so the form and the answers are never unmounted.
 */
export default function ConsentCard({
  onAccept,
  onReject,
  busy = false,
  rejected = false,
  rejectMessage,
}: {
  onAccept: () => void;
  onReject: () => void;
  busy?: boolean;
  /** True after Reject: the explanation is shown and the buttons stay available. */
  rejected?: boolean;
  rejectMessage: string;
}) {
  return (
    <section className="rsp-consent" aria-labelledby="rsp-consent-title">
      <h3 id="rsp-consent-title" className="rsp-consent-title">
        Before you continue
      </h3>
      <p className="rsp-consent-statement">
        <strong data-testid="consent-sentence">{CONSENT_SENTENCE}</strong>.
      </p>
      <p className="rsp-consent-detail">{CONSENT_DETAIL}</p>
      <p className="rsp-consent-links">
        <a href="/terms" target="_blank" rel="noopener noreferrer">
          Terms
        </a>
        <span aria-hidden="true"> · </span>
        <a href="/privacy" target="_blank" rel="noopener noreferrer">
          Privacy Policy
        </a>
      </p>
      {rejected ? (
        <p className="rsp-note" role="status" data-testid="reject-explanation">
          {rejectMessage}
        </p>
      ) : null}
      <div className="rsp-consent-actions">
        <button type="button" className="rsp-choice" onClick={onReject} disabled={busy}>
          Reject
        </button>
        <button type="button" className="rsp-choice" onClick={onAccept} disabled={busy}>
          Accept
        </button>
      </div>
    </section>
  );
}
