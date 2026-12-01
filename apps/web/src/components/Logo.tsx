import type { ReactNode } from "react";
import { Link } from "react-router-dom";

/**
 * Icon slot. Drop the SVG at apps/web/src/assets/logo-icon.svg and every
 * wordmark shows it before the text. With no file there, only the wordmark
 * renders. PWA/favicon icons are separate files in apps/web/public.
 *
 * Logo asset guidance (do not edit the SVG from code — replace the file):
 *   path:        apps/web/src/assets/logo-icon.svg
 *   canvas:      192x192px (or 96x96px) square, transparent background
 *   size:        keep under 5KB
 *   display:     32x32px on desktop, 28x28px on narrow (<640px) screens
 *                (see the .logo img.logo-icon rule in styles/primitives.css);
 *                icon-only navbar logos (app nav, editor header) show it at
 *                40x40px desktop / 36x36px narrow, so keep the artwork filling
 *                the canvas with little empty padding
 */
const iconFiles = import.meta.glob<string>("../assets/logo-icon.svg", {
  eager: true,
  query: "?url",
  import: "default",
});
const ICON_URL: string | undefined = Object.values(iconFiles)[0];

type LogoProps = {
  to?: string;
  size?: "sm" | "md" | "lg";
  tone?: "auto" | "on-indigo";
  icon?: ReactNode;
  className?: string;
  ariaLabel?: string;
  /**
   * Show only the icon (no "Qivo" text) when an icon is available. Used in the
   * app navbar and editor header, where the icon artwork already carries the
   * name. Falls back to the wordmark when there is no icon file.
   */
  iconOnly?: boolean;
};

export default function Logo({
  to,
  size = "md",
  tone = "auto",
  icon,
  className,
  ariaLabel = "Qivo",
  iconOnly = false,
}: LogoProps) {
  const showWord = !(iconOnly && (icon || ICON_URL));
  const classes = [
    "logo",
    `logo-${size}`,
    tone === "on-indigo" ? "logo-on-indigo" : "",
    showWord ? "" : "logo-icon-only",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  const content = (
    <>
      {icon ? (
        <span className="logo-icon" aria-hidden="true">
          {icon}
        </span>
      ) : ICON_URL ? (
        <img className="logo-icon" src={ICON_URL} alt="" aria-hidden="true" width={32} height={32} />
      ) : null}
      {showWord ? <span className="logo-word">Qivo</span> : null}
    </>
  );
  if (to) {
    return (
      <Link to={to} className={classes} aria-label={ariaLabel}>
        {content}
      </Link>
    );
  }
  return <span className={classes}>{content}</span>;
}
