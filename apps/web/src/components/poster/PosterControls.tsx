import { Link } from "react-router-dom";
import DateTimePicker from "../DateTimePicker";
import { swatchColors } from "../../lib/poster/posterColors";
import { normalizeLine, type PosterErrors } from "../../lib/poster/posterDetails";
import {
  LAYOUT_IDS,
  LAYOUT_LABELS,
  SIZES,
  SIZE_IDS,
  TAGLINE_MAX,
  VENUE_MAX,
  type PosterLayoutId,
  type PosterSize,
} from "../../lib/poster/posterTypes";

export type DetailsState = { tagline: string; startsAt: string; venue: string };

type Props = {
  size: PosterSize;
  layout: PosterLayoutId;
  details: DetailsState;
  errors: PosterErrors;
  accent: string | null | undefined;
  readOnly: boolean;
  eventName: string;
  eventSource: "event" | "form";
  eventDate: string | null;
  notes: string[];
  feeText: string | null;
  limitedSeats: boolean;
  editorHref: string;
  onSize: (size: PosterSize) => void;
  onLayout: (layout: PosterLayoutId) => void;
  onDetails: (next: DetailsState) => void;
};

export function PosterControls(p: Props) {
  const { details, errors } = p;
  const useEventDate = p.eventDate && !details.startsAt ? p.eventDate : null;
  return (
    <>
      <fieldset className="poster-group">
        <legend className="poster-label">Size</legend>
        <div className="poster-segments" role="radiogroup" aria-label="Poster size">
          {SIZE_IDS.map((id) => (
            <label key={id} className={`poster-segment${p.size === id ? " is-selected" : ""}`}>
              <input
                type="radio"
                name="poster-size"
                value={id}
                checked={p.size === id}
                onChange={() => p.onSize(id)}
              />
              <span className="poster-segment-title">{SIZES[id].label}</span>
              <span className="poster-segment-sub">
                {SIZES[id].w} &times; {SIZES[id].h}
              </span>
            </label>
          ))}
        </div>
        <p className="poster-hint">
          {SIZES[p.size].label}: {SIZES[p.size].hint}.
        </p>
      </fieldset>

      <fieldset className="poster-group">
        <legend className="poster-label">Layout</legend>
        <div className="poster-swatches" role="radiogroup" aria-label="Poster layout">
          {LAYOUT_IDS.map((id) => {
            const c = swatchColors(id, p.accent);
            return (
              <label key={id} className={`poster-swatch${p.layout === id ? " is-selected" : ""}`}>
                <input
                  type="radio"
                  name="poster-layout"
                  value={id}
                  checked={p.layout === id}
                  onChange={() => p.onLayout(id)}
                />
                <span
                  className={`poster-swatch-art poster-swatch-${id}`}
                  style={{ background: c.bg, ["--sw-block" as string]: c.block, ["--sw-ink" as string]: c.ink }}
                  aria-hidden="true"
                >
                  <i className="sw-title" />
                  <i className="sw-line" />
                  <i className="sw-qr" />
                </span>
                <span className="poster-swatch-name">{LAYOUT_LABELS[id]}</span>
                {p.layout === id ? (
                  <span className="poster-swatch-check" aria-hidden="true">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>
      </fieldset>

      <section className="poster-details" aria-labelledby="poster-details-title">
        <h2 id="poster-details-title" className="poster-details-title">
          Poster details
        </h2>

        <div className="poster-field">
          <span className="poster-label">Event name</span>
          <p className="poster-readonly">{p.eventName}</p>
          <p className="poster-hint">
            {p.eventSource === "event" ? "From the linked event." : "From the form title."}
            {p.notes.map((n) => (
              <span key={n}> {n}</span>
            ))}
          </p>
        </div>

        <div className="poster-field">
          <label className="poster-label" htmlFor="poster-date">
            Date and time
          </label>
          <DateTimePicker
            id="poster-date"
            value={details.startsAt}
            onChange={(v) => p.onDetails({ ...details, startsAt: v })}
            placeholder="Pick a date and time"
            disabled={p.readOnly}
          />
          {useEventDate ? (
            <button
              type="button"
              className="poster-link-button"
              onClick={() => p.onDetails({ ...details, startsAt: useEventDate })}
            >
              Use event date
            </button>
          ) : null}
          {errors.startsAt ? <p className="poster-error">{errors.startsAt}</p> : null}
        </div>

        <div className="poster-field">
          <div className="poster-label-row">
            <label className="poster-label" htmlFor="poster-venue">
              Venue
            </label>
            <span className="poster-counter">
              {details.venue.length}/{VENUE_MAX}
            </span>
          </div>
          <input
            id="poster-venue"
            className="poster-input"
            type="text"
            maxLength={VENUE_MAX}
            value={details.venue}
            disabled={p.readOnly}
            placeholder="Main Auditorium, City College"
            aria-invalid={errors.venue ? true : undefined}
            onChange={(e) => p.onDetails({ ...details, venue: normalizeLineKeepEdges(e.target.value, VENUE_MAX) })}
          />
          {errors.venue ? <p className="poster-error">{errors.venue}</p> : null}
        </div>

        <div className="poster-field">
          <div className="poster-label-row">
            <label className="poster-label" htmlFor="poster-tagline">
              Tagline
            </label>
            <span className="poster-counter">
              {details.tagline.length}/{TAGLINE_MAX}
            </span>
          </div>
          <input
            id="poster-tagline"
            className="poster-input"
            type="text"
            maxLength={TAGLINE_MAX}
            value={details.tagline}
            disabled={p.readOnly}
            placeholder="Join us for an unforgettable evening"
            aria-invalid={errors.tagline ? true : undefined}
            onChange={(e) => p.onDetails({ ...details, tagline: normalizeLineKeepEdges(e.target.value, TAGLINE_MAX) })}
          />
          {errors.tagline ? <p className="poster-error">{errors.tagline}</p> : null}
        </div>

        <div className="poster-auto">
          <span className="poster-label">Added automatically from your form settings</span>
          <ul>
            <li>
              Fee: <strong>{p.feeText ?? "hidden (no amount set)"}</strong>
            </li>
            <li>
              Seats: <strong>{p.limitedSeats ? "\u201CLimited seats\u201D is shown" : "not shown (no seat limit)"}</strong>
            </li>
          </ul>
          <Link className="poster-link" to={p.editorHref}>
            Change in the editor
          </Link>
        </div>
      </section>
    </>
  );
}

/**
 * Like normalizeLine but keeps a trailing space while the user is still typing
 * ("Hello " must not lose its space before the next word).
 */
function normalizeLineKeepEdges(value: string, max: number): string {
  const trailing = /\s$/.test(value) && value.trim() !== "" ? " " : "";
  const body = normalizeLine(value, max);
  return body + (body.length + trailing.length <= max ? trailing : "");
}
