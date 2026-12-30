import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import DateTimePicker from "../DateTimePicker";
import Select from "../Select";
import { marqueePlaceholder } from "../../lib/poster/marquee";
import { swatchColors } from "../../lib/poster/posterColors";
import { normalizeLine, type PosterErrors } from "../../lib/poster/posterDetails";
import { FONT_CATALOGUE, fontStack } from "../../lib/poster/posterFonts";
import { SEATS_SNAPSHOT_NOTE } from "../../lib/poster/posterSeats";
import {
  FONT_DEFAULTS,
  FONT_POOLS,
  LAYOUT_IDS,
  LAYOUT_LABELS,
  MARQUEE_MAX,
  SIZES,
  SIZE_IDS,
  SUBHEADING_MAX,
  TAGLINE_MAX,
  VENUE_MAX,
  type PosterFontElement,
  type PosterFontId,
  type PosterFonts,
  type PosterLayoutId,
  type PosterSeatsLabel,
  type PosterSize,
} from "../../lib/poster/posterTypes";

export type DetailsState = {
  tagline: string;
  startsAt: string;
  venue: string;
  subheading: string;
  marqueeText: string;
  marqueeEnabled: boolean;
  texture: boolean;
  showFree: boolean;
  seatsLabel: PosterSeatsLabel;
  fonts: PosterFonts;
};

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
  /** settings.capacity.enabled: numeric seat options need it. */
  capacityEnabled: boolean;
  /** The seats text the poster shows right now, or undefined. */
  seatsText: string | undefined;
  /** Shown under the seats control when the live read failed. */
  seatsNote: string;
  editorHref: string;
  onSize: (size: PosterSize) => void;
  onLayout: (layout: PosterLayoutId) => void;
  onDetails: (next: DetailsState) => void;
};

const FONT_ROWS: { element: PosterFontElement; label: string }[] = [
  { element: "tagline", label: "Tagline font" },
  { element: "title", label: "Title font" },
  { element: "subheading", label: "Sub-heading font" },
  { element: "details", label: "Details font" },
];

const SEAT_OPTIONS: { value: PosterSeatsLabel; label: string; numeric: boolean }[] = [
  { value: "limited", label: "Limited seats", numeric: false },
  { value: "left", label: "Seats left", numeric: true },
  { value: "total", label: "Total seats", numeric: true },
  { value: "hide", label: "Hide", numeric: false },
];

function wideScreen(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(min-width: 900px)").matches;
}

function Group({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: (open: boolean) => void; children: ReactNode }) {
  return (
    <details
      className="poster-box"
      open={open}
      onToggle={(e) => {
        const next = (e.currentTarget as HTMLDetailsElement).open;
        if (next !== open) onToggle(next);
      }}
    >
      <summary className="poster-box-summary">{title}</summary>
      <div className="poster-box-body">{children}</div>
    </details>
  );
}

function Switch(p: { id: string; label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="poster-switch" htmlFor={p.id}>
      <span className="poster-switch-text">
        <span className="poster-switch-label">{p.label}</span>
        {p.hint ? <span className="poster-hint">{p.hint}</span> : null}
      </span>
      <input
        id={p.id}
        type="checkbox"
        role="switch"
        className="poster-switch-input"
        checked={p.checked}
        disabled={p.disabled}
        onChange={(e) => p.onChange(e.target.checked)}
      />
      <span className="poster-switch-track" aria-hidden="true">
        <span className="poster-switch-thumb" />
      </span>
    </label>
  );
}

export function PosterControls(p: Props) {
  const { details, errors } = p;
  const useEventDate = p.eventDate && !details.startsAt ? p.eventDate : null;
  const [open, setOpen] = useState(() => ({ content: true, style: wideScreen(), fonts: false, extras: false }));
  const toggle = (key: keyof typeof open) => (next: boolean) => setOpen((o) => ({ ...o, [key]: next }));
  const set = (patch: Partial<DetailsState>) => p.onDetails({ ...details, ...patch });
  const setFont = (element: PosterFontElement, id: string) => {
    const chosen = FONT_POOLS[element].find((v) => v === id);
    if (!chosen) return;
    const fonts: PosterFonts = { ...details.fonts };
    if (chosen === FONT_DEFAULTS[element]) delete fonts[element];
    else fonts[element] = chosen;
    set({ fonts });
  };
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

        <Group title="Content" open={open.content} onToggle={toggle("content")}>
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
              onChange={(e) => set({ tagline: normalizeLineKeepEdges(e.target.value, TAGLINE_MAX) })}
            />
            {errors.tagline ? <p className="poster-error">{errors.tagline}</p> : null}
          </div>

          <div className="poster-field">
            <div className="poster-label-row">
              <label className="poster-label" htmlFor="poster-subheading">
                Sub-heading
              </label>
              <span className="poster-counter">
                {details.subheading.length}/{SUBHEADING_MAX}
              </span>
            </div>
            <input
              id="poster-subheading"
              className="poster-input"
              type="text"
              maxLength={SUBHEADING_MAX}
              value={details.subheading}
              disabled={p.readOnly}
              placeholder="A line under the name"
              aria-invalid={errors.subheading ? true : undefined}
              onChange={(e) => set({ subheading: normalizeLineKeepEdges(e.target.value, SUBHEADING_MAX) })}
            />
            {errors.subheading ? <p className="poster-error">{errors.subheading}</p> : null}
          </div>

          <div className="poster-field">
            <label className="poster-label" htmlFor="poster-date">
              Date and time
            </label>
            <DateTimePicker
              id="poster-date"
              value={details.startsAt}
              onChange={(v) => set({ startsAt: v })}
              placeholder="Pick a date and time"
              disabled={p.readOnly}
            />
            {useEventDate ? (
              <button type="button" className="poster-link-button" onClick={() => set({ startsAt: useEventDate })}>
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
              onChange={(e) => set({ venue: normalizeLineKeepEdges(e.target.value, VENUE_MAX) })}
            />
            {errors.venue ? <p className="poster-error">{errors.venue}</p> : null}
          </div>
        </Group>

        <Group title="Style" open={open.style} onToggle={toggle("style")}>
          <Switch
            id="poster-texture"
            label="Paper texture"
            hint="Fine grain that makes the poster look printed."
            checked={details.texture}
            disabled={p.readOnly}
            onChange={(v) => set({ texture: v })}
          />
          <Switch
            id="poster-marquee"
            label="Marquee band"
            hint="A strip of repeating text across the poster."
            checked={details.marqueeEnabled}
            disabled={p.readOnly}
            onChange={(v) => set({ marqueeEnabled: v })}
          />
          <div className="poster-field">
            <div className="poster-label-row">
              <label className="poster-label" htmlFor="poster-marquee-text">
                Marquee text
              </label>
              <span className="poster-counter">
                {details.marqueeText.length}/{MARQUEE_MAX}
              </span>
            </div>
            <input
              id="poster-marquee-text"
              className="poster-input"
              type="text"
              maxLength={MARQUEE_MAX}
              value={details.marqueeText}
              disabled={p.readOnly || !details.marqueeEnabled}
              placeholder={marqueePlaceholder(p.eventName)}
              aria-invalid={errors.marqueeText ? true : undefined}
              onChange={(e) => set({ marqueeText: normalizeLineKeepEdges(e.target.value, MARQUEE_MAX) })}
            />
            {errors.marqueeText ? <p className="poster-error">{errors.marqueeText}</p> : null}
          </div>
        </Group>

        <Group title="Fonts" open={open.fonts} onToggle={toggle("fonts")}>
          {FONT_ROWS.map(({ element, label }) => {
            const value: PosterFontId = details.fonts[element] ?? FONT_DEFAULTS[element];
            const id = `poster-font-${element}`;
            return (
              <div className="poster-field" key={element}>
                <label className="poster-label" htmlFor={id}>
                  {label}
                </label>
                <Select
                  id={id}
                  value={value}
                  disabled={p.readOnly}
                  options={FONT_POOLS[element].map((fid) => ({
                    value: fid,
                    label: FONT_CATALOGUE[fid].label,
                    ...(fid === FONT_DEFAULTS[element] ? { meta: "Default" } : {}),
                    labelStyle: { fontFamily: fontStack(fid) },
                  }))}
                  onChange={(v) => setFont(element, v)}
                />
              </div>
            );
          })}
        </Group>

        <Group title="Extras" open={open.extras} onToggle={toggle("extras")}>
          {p.feeText === "Free" ? (
            <Switch
              id="poster-show-free"
              label={'Show "Free" label'}
              hint="Turn off to leave the word Free off the poster."
              checked={details.showFree}
              disabled={p.readOnly}
              onChange={(v) => set({ showFree: v })}
            />
          ) : null}
          {p.capacityEnabled ? (
            <fieldset className="poster-group">
              <legend className="poster-label">Seats label</legend>
              <div className="poster-choice-list" role="radiogroup" aria-label="Seats label">
                {SEAT_OPTIONS.map((o) => (
                  <label key={o.value} className={`poster-choice${details.seatsLabel === o.value ? " is-selected" : ""}`}>
                    <input
                      type="radio"
                      name="poster-seats"
                      value={o.value}
                      checked={details.seatsLabel === o.value}
                      disabled={p.readOnly}
                      onChange={() => set({ seatsLabel: o.value })}
                    />
                    <span>{o.label}</span>
                  </label>
                ))}
              </div>
              {details.seatsLabel === "left" ? <p className="poster-hint">{SEATS_SNAPSHOT_NOTE}</p> : null}
              {p.seatsNote ? (
                <p className="poster-hint" role="status">
                  {p.seatsNote}
                </p>
              ) : null}
            </fieldset>
          ) : null}
          <div className="poster-auto">
            <span className="poster-label">Added automatically from your form settings</span>
            <ul>
              <li>
                Fee: <strong>{p.feeText ?? "hidden (no amount set)"}</strong>
              </li>
              <li>
                Seats: <strong>{p.seatsText ?? (p.capacityEnabled ? "hidden" : "not shown (no seat limit)")}</strong>
              </li>
            </ul>
            <Link className="poster-link" to={p.editorHref}>
              Change in the editor
            </Link>
          </div>
        </Group>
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
