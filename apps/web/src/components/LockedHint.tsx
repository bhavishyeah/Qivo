/**
 * Wraps a control that is disabled due to plan limits.
 * Uses aria-disabled + aria-describedby instead of disabling the element so
 * the tooltip is still reachable by keyboard and screen readers.
 */
import { cloneElement, useId, type ReactElement } from "react";

interface LockedHintProps {
  /** The control to lock. Must accept `aria-disabled` and `aria-describedby`. */
  children: ReactElement;
  /** If false, nothing is locked — render children as-is. */
  locked: boolean;
  message?: string;
  showPlansLink?: boolean;
  /** Show the message inline below the control instead of a tooltip. */
  inline?: boolean;
}

export default function LockedHint({
  children,
  locked,
  message = "Needs Qivo Pass or an institution account",
  showPlansLink = true,
  inline = false,
}: LockedHintProps) {
  const descId = useId();

  if (!locked) return <>{children}</>;

  const child = children as ReactElement<Record<string, unknown>>;
  const lockedChild = cloneElement(child, {
    "aria-disabled": true,
    "aria-describedby": descId,
    onClick: (e: React.MouseEvent) => e.preventDefault(),
    style: {
      ...((child.props.style as React.CSSProperties | undefined) ?? {}),
      cursor: "not-allowed",
      opacity: 0.6,
    },
  });

  return (
    <span className={`locked-hint-wrapper${inline ? " locked-hint-inline" : ""}`}>
      {lockedChild}
      <span id={descId} className="locked-hint-message" role="tooltip">
        {message}
        {showPlansLink && (
          <>
            {" "}
            <a href="/plans" className="locked-hint-link">
              See plans
            </a>
          </>
        )}
      </span>
    </span>
  );
}
