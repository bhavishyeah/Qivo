import type { ReactNode, Ref } from "react";
import RichText from "./RichText";

/**
 * Title block of the respondent form (live form, preview, edit-response). Section 1 shows the full
 * card (cover, logo, title, description). Later sections show a slim card with a one line title.
 * Both have a 1px border in the exact form accent. The section line is the focus target.
 */
export default function FormHeaderCard({
  title,
  description,
  coverUrl,
  logoUrl,
  logoAlt,
  compact,
  sectionLabel,
  cardRef,
  headingRef,
  children,
}: {
  title: string;
  description?: string | undefined;
  coverUrl?: string | undefined;
  logoUrl?: string | undefined;
  logoAlt?: string | undefined;
  compact: boolean;
  /** "Section 2 of 4 - Title"; omitted for single section forms. */
  sectionLabel?: string | undefined;
  cardRef?: Ref<HTMLElement>;
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  return (
    <header ref={cardRef} className={`public-form-header pf-header-card${compact ? " is-compact" : ""}`} data-compact={compact ? "true" : "false"}>
      {!compact && coverUrl ? <img className="public-form-cover" src={coverUrl} alt="" /> : null}
      {!compact && logoUrl ? <img className="pf-header-logo" src={logoUrl} alt={logoAlt ?? ""} /> : null}
      <h1 className="public-form-title">{title}</h1>
      {!compact && description ? (
        <div className="public-form-description">
          <RichText text={description} block />
        </div>
      ) : null}
      {sectionLabel ? (
        <h2 className="public-section-counter" tabIndex={-1} ref={headingRef}>
          {sectionLabel}
        </h2>
      ) : null}
      {children}
    </header>
  );
}
