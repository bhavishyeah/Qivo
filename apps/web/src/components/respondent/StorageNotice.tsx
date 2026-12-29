import { useState } from "react";
import { STORAGE_NOTICE_COPY } from "../../lib/consentCopy";
import { dismissStorageNotice, isStorageNoticeDismissed } from "../../lib/consent";

/**
 * One-time, non-modal notice about browser storage on the first visit to a
 * public form. It informs; it does not ask for consent, so it has one button.
 * The first line says the important part (no cookies); the full list of what is
 * kept sits behind "What is kept?" so the bar stays small on a phone. Hidden
 * while the sign-in prompt is open.
 */
export default function StorageNotice({ hidden = false }: { hidden?: boolean }) {
  const [dismissed, setDismissed] = useState(() => isStorageNoticeDismissed());
  if (dismissed || hidden) return null;
  return (
    <div className="rsp-storage-notice" role="region" aria-label="Storage notice">
      <div className="rsp-notice-text">
        <p>
          Qivo does not set cookies. It keeps a few things in your browser's local storage.{" "}
          <a href="/privacy" target="_blank" rel="noopener noreferrer">
            See our Privacy Policy
          </a>
          .
        </p>
        <details>
          <summary>What is kept?</summary>
          <span data-testid="storage-notice-copy">{STORAGE_NOTICE_COPY}</span>
        </details>
      </div>
      <button
        type="button"
        className="rsp-notice-btn"
        onClick={() => {
          dismissStorageNotice();
          setDismissed(true);
        }}
      >
        Got it
      </button>
    </div>
  );
}
