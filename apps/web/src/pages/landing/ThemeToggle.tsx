import { useState } from "react";
import { applyScheme, setStoredScheme, type ColorScheme } from "../../lib/colorScheme";
import { prefersReducedMotion } from "./scene/env";

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => unknown };

function current(): ColorScheme {
  return document.documentElement.dataset.colorScheme === "dark" ? "dark" : "light";
}

/** Light/dark switch for the landing page. The choice is stored, so the app opens in the same theme. */
export default function ThemeToggle() {
  const [scheme, setScheme] = useState<ColorScheme>(current);
  const dark = scheme === "dark";

  function toggle() {
    const next: ColorScheme = dark ? "light" : "dark";
    setStoredScheme(next);
    const doc = document as ViewTransitionDocument;
    if (doc.startViewTransition && !prefersReducedMotion()) {
      doc.startViewTransition(() => applyScheme(next));
    } else {
      applyScheme(next);
    }
    setScheme(next);
  }

  return (
    <button
      type="button"
      className="l-theme"
      onClick={toggle}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      title={dark ? "Light mode" : "Dark mode"}
    >
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" className="l-theme-icon">
        {dark ? (
          <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="12" cy="12" r="4" fill="currentColor" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </g>
        ) : (
          <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" fill="currentColor" />
        )}
      </svg>
    </button>
  );
}
