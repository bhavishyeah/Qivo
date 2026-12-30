import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal dialog: focus moves inside on open, Tab is trapped, Escape
 * and a backdrop click close it, and focus returns to the opener on close.
 */
export default function Modal({
  title,
  onClose,
  children,
  role = "dialog",
  wide = false,
  sheet = false,
  className,
  hideHeader = false,
  dismissible = true,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  role?: "dialog" | "alertdialog";
  wide?: boolean;
  /** On phones the panel becomes a full-width bottom sheet (max 90vh, scrolls inside). */
  sheet?: boolean;
  /** Extra class on the panel (used by the respondent sign-in prompt). */
  className?: string;
  /** Hides the built-in header; the title stays as the accessible name. */
  hideHeader?: boolean;
  /**
   * false makes Escape and backdrop clicks no-ops and hides the close button
   * (the focus trap stays active). Read at event time, so it can change while open.
   */
  dismissible?: boolean;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  // eslint-disable-next-line react-hooks/refs -- latest-callback ref pattern; avoids re-subscribing the effect when onClose changes
  onCloseRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  // eslint-disable-next-line react-hooks/refs -- latest-value ref pattern, read inside event handlers
  dismissibleRef.current = dismissible;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // An open Select list handles its own Escape.
        if ((event.target as HTMLElement | null)?.closest?.('[role="listbox"]')) return;
        event.preventDefault();
        event.stopPropagation();
        if (dismissibleRef.current) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const firstEl = items[0]!;
      const lastEl = items[items.length - 1]!;
      // Focus can be lost when the focused control is removed (activeElement falls
      // back to body); pull it back inside instead of letting Tab leave the dialog.
      if (!panel.contains(document.activeElement) || document.activeElement === panel) {
        event.preventDefault();
        (event.shiftKey ? lastEl : firstEl).focus();
        return;
      }
      if (event.shiftKey && document.activeElement === firstEl) {
        event.preventDefault();
        lastEl.focus();
      } else if (!event.shiftKey && document.activeElement === lastEl) {
        event.preventDefault();
        firstEl.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      opener?.focus?.();
    };
  }, []);

  return createPortal(
    <div className={`modal-backdrop app-root${sheet ? " is-sheet-host" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget && dismissible) onClose(); }}>
      <div
        ref={panelRef}
        className={`modal-panel${wide ? " is-wide" : ""}${sheet ? " is-sheet" : ""}${className ? ` ${className}` : ""}`}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        {hideHeader ? (
          <h2
            id={titleId}
            style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}
          >
            {title}
          </h2>
        ) : (
          <div className="modal-header">
            <h2 id={titleId}>{title}</h2>
            {dismissible ? (
              <button type="button" className="modal-close" aria-label="Close dialog" onClick={onClose}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            ) : null}
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}