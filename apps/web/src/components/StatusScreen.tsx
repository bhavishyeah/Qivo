import { useEffect, type CSSProperties, type ReactNode } from "react";
import { launchConfetti } from "../lib/confetti";

export type StatusIcon = "check" | "lock" | "alert" | "ticket" | "clock" | "edit";

const PATHS: Record<StatusIcon, ReactNode> = {
  check: <path className="pf-draw" pathLength={1} d="M7.5 12.5l3 3 6-7" />,
  lock: (
    <>
      <rect x="7" y="11" width="10" height="7" rx="1.5" />
      <path d="M9 11V9a3 3 0 0 1 6 0v2" />
    </>
  ),
  alert: <path d="M12 7.5v5.5M12 16.2v.1" />,
  ticket: <path d="M7 9.5h10M7 14.5h10M9 7v10" />,
  clock: <path d="M12 7.5V12l3 2" />,
  edit: <path d="M8.5 15.5l.6-2.6 5.6-5.6 2 2-5.6 5.6zM13.7 8.3l2 2" />,
};

/** Circle icon in the form accent. The check draws itself on (static under reduced motion). */
export function StatusIconSvg({ icon }: { icon: StatusIcon }) {
  return (
    <svg className={`pf-status-svg is-${icon}`} viewBox="0 0 24 24" width="64" height="64" aria-hidden="true" focusable="false">
      <circle className="pf-status-ring" cx="12" cy="12" r="10" />
      {PATHS[icon]}
    </svg>
  );
}

/**
 * End screen on the form theme (--pf-* variables, form font, page background come from the
 * surrounding .public-form-shell). `confetti` fires one burst on mount.
 */
export default function StatusScreen({
  icon,
  heading,
  tone = "info",
  confetti = false,
  accent,
  children,
  shellStyle,
}: {
  icon: StatusIcon;
  heading: string;
  tone?: "success" | "info" | "error";
  confetti?: boolean;
  accent?: string | undefined;
  children?: ReactNode;
  shellStyle?: CSSProperties;
}) {
  useEffect(() => {
    if (!confetti) return undefined;
    return launchConfetti(accent);
  }, [confetti, accent]);
  return (
    <main className="public-form-shell" style={shellStyle}>
      <div className={`public-status-card pf-status is-${tone}`} role={tone === "error" ? "alert" : "status"}>
        <StatusIconSvg icon={icon} />
        <h1 className="pf-status-heading">{heading}</h1>
        {children}
        <p className="public-status-brand">Powered by Qivo Forms</p>
      </div>
    </main>
  );
}
