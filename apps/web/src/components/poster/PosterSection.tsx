import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { api, ApiRequestError } from "../../lib/api";
import { layoutPoster, planText, type PosterPlan, type PosterSpec } from "../../lib/poster/layoutPoster";
import { paintPlan } from "../../lib/poster/paintPlan";
import { ensurePosterFonts } from "../../lib/poster/posterFonts";
import {
  eventStartToLocalValue,
  feeLabel,
  formatPosterDateTime,
  posterEquals,
  posterFilename,
  posterPayload,
  readPosterEvent,
  resolveEventName,
  sanitizePoster,
  validatePosterDetails,
  type PosterEvent,
} from "../../lib/poster/posterDetails";
import { canShareFiles, canvasToBlob, downloadBlob, sharePoster } from "../../lib/poster/posterExport";
import {
  createSeatsReader,
  exportFailureNote,
  previewFailureNote,
  resolveSeatsText,
  type SeatsReader,
} from "../../lib/poster/posterSeats";
import {
  DEFAULT_LAYOUT,
  DEFAULT_SIZE,
  SIZES,
  type PosterLayoutId,
  type PosterSettings,
  type PosterSize,
} from "../../lib/poster/posterTypes";
import type { FormRecord } from "../../types";
import { PosterControls, type DetailsState } from "./PosterControls";

type Props = {
  form: FormRecord;
  publicUrl: string;
};

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string }
  | { kind: "readonly" };

type RenderState = "pending" | "ready" | "error";

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function toDetails(p: PosterSettings): DetailsState {
  return {
    tagline: p.tagline ?? "",
    startsAt: p.startsAt ?? "",
    venue: p.venue ?? "",
    subheading: p.subheading ?? "",
    marqueeText: p.marqueeText ?? "",
    marqueeEnabled: p.marqueeEnabled !== false,
    texture: p.texture !== false,
    showFree: p.showFree !== false,
    seatsLabel: p.seatsLabel ?? "limited",
    fonts: { ...(p.fonts ?? {}) },
  };
}

/** The settings object the autosave sends (defaults are dropped by posterPayload). */
function toSettings(d: DetailsState, layout: PosterLayoutId, size: PosterSize): PosterSettings {
  return {
    tagline: d.tagline,
    startsAt: d.startsAt,
    venue: d.venue,
    layout,
    size,
    subheading: d.subheading,
    marqueeText: d.marqueeText,
    seatsLabel: d.seatsLabel,
    fonts: d.fonts,
    ...(d.showFree ? {} : { showFree: false as const }),
    ...(d.marqueeEnabled ? {} : { marqueeEnabled: false as const }),
    ...(d.texture ? {} : { texture: false as const }),
  };
}

/** QR colours do not depend on text, so a throwaway plan with a zero measure gives them. */
function qrColorsFor(layout: PosterLayoutId, accent: string | undefined) {
  return layoutPoster({ size: "square", layout, accent, title: "x" }, () => 0).qr;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      textarea.remove();
    }
  }
}

type PublicCapacity = { form?: { capacity?: { seatsLeft?: unknown } } };

export function PosterSection({ form, publicUrl }: Props) {
  const [initial] = useState(() => {
    const stored = sanitizePoster(form.schema.settings.poster);
    // Defaults are filled in so that opening the page never counts as a change.
    return { ...stored, layout: stored.layout ?? DEFAULT_LAYOUT, size: stored.size ?? DEFAULT_SIZE };
  });
  const [details, setDetails] = useState<DetailsState>(() => toDetails(initial));
  const [layout, setLayout] = useState<PosterLayoutId>(initial.layout);
  const [size, setSize] = useState<PosterSize>(initial.size);
  const [event, setEvent] = useState<PosterEvent | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [renderState, setRenderState] = useState<RenderState>("pending");
  const [plan, setPlan] = useState<PosterPlan | null>(null);
  const [notice, setNotice] = useState("");
  const [seatsNote, setSeatsNote] = useState("");
  const [fontsOk, setFontsOk] = useState(true);
  const [canShare] = useState(() => canShareFiles());
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  /** The seats-left number the poster on screen was drawn with (null = none read). */
  const [drawnSeats, setDrawnSeats] = useState<number | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const qrRef = useRef<HTMLCanvasElement>(null);
  const blobRef = useRef<Blob | null>(null);
  /** The seats-left number the current blob was drawn with (null = none). */
  const drawnSeatsRef = useRef<number | null>(null);
  const genRef = useRef(0);
  const lastDetailsKey = useRef("");
  const lastSavedRef = useRef<PosterSettings>(initial);
  const latestRef = useRef<PosterSettings>(initial);
  const inFlightRef = useRef(false);
  const stoppedRef = useRef(false);
  const slug = form.slug;
  const [reader] = useState<SeatsReader>(() =>
    createSeatsReader(async (signal) => {
      const data = await api.get<PublicCapacity>(`/api/forms/public/${encodeURIComponent(slug)}?analytics=off`, { signal });
      const left = data?.form?.capacity?.seatsLeft;
      if (typeof left !== "number") throw new Error("The form has no seat count.");
      return left;
    }),
  );

  const settings = form.schema.settings;
  const accent = settings.theme?.accentColor;
  const capacityEnabled = settings.capacity?.enabled === true;
  const capacityLimit = settings.capacity?.limit;
  const wantsLive = capacityEnabled && details.seatsLabel === "left";
  const baseFee = useMemo(() => feeLabel(settings), [settings]);
  // Show "Free" off: the fee row is dropped. A real fee is never touched.
  const feeText = baseFee === "Free" && !details.showFree ? null : baseFee;
  const eventName = resolveEventName(form, event);
  const eventId = form.eventId ?? null;

  const current = useMemo<PosterSettings>(() => toSettings(details, layout, size), [details, layout, size]);
  const validation = useMemo(() => validatePosterDetails(current), [current]);
  const qrColors = useMemo(() => qrColorsFor(layout, accent), [layout, accent]);

  // The linked event supplies the name and a start date suggestion. Failure is silent: the form title is used.
  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    api
      .get<unknown>(`/api/events/${eventId}`)
      .then((data) => {
        if (!cancelled) setEvent(readPosterEvent(data));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  const startsAtText = formatPosterDateTime(details.startsAt);
  const tagline = details.tagline.trim();
  const subheading = details.subheading.trim();
  const venue = details.venue.trim();
  const marqueeText = details.marqueeText.trim();
  const { marqueeEnabled, texture, fonts, seatsLabel } = details;

  /** Draw the poster with a given seats-left number and return the plan and PNG. Throws on a canvas error. */
  const draw = useCallback(
    async (seatsLeft: number | null, isStale: () => boolean) => {
      const seatsText = resolveSeatsText({ label: seatsLabel, capacityEnabled, limit: capacityLimit, seatsLeft });
      const text = [
        eventName, tagline, subheading, venue, startsAtText ?? "", feeText ?? "", seatsText ?? "", marqueeText,
        "REGISTER NOW SCAN TO REGISTER Fully booked Scan to register Made with Qivo",
      ].join(" ");
      const loaded = await ensurePosterFonts(text, undefined, undefined, undefined, fonts);
      if (isStale()) return null;
      const scratch = document.createElement("canvas").getContext("2d");
      if (!scratch) throw new Error("Canvas 2D is not available.");
      const spec: PosterSpec = {
        size,
        layout,
        accent,
        title: eventName,
        tagline,
        subheading,
        dateText: startsAtText,
        venue,
        fee: feeText,
        seatsText,
        marqueeEnabled,
        marqueeText,
        texture,
        fonts,
      };
      const next = layoutPoster(spec, (font, t) => {
        scratch.font = font;
        return scratch.measureText(t).width;
      });
      await nextFrame();
      if (isStale()) return null;
      const canvas = canvasRef.current;
      if (!canvas) throw new Error("Preview canvas is missing.");
      canvas.width = next.width;
      canvas.height = next.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D is not available.");
      paintPlan(ctx, next, qrRef.current);
      const blob = await canvasToBlob(canvas);
      if (isStale()) return null;
      if (!blob) throw new Error("Could not create the image.");
      return { plan: next, blob, fontsOk: loaded.ok };
    },
    [
      size, layout, accent, eventName, tagline, subheading, venue, startsAtText, feeText, marqueeEnabled, marqueeText, texture,
      fonts, seatsLabel, capacityEnabled, capacityLimit,
    ],
  );

  // Render the poster. Debounced while typing, immediate for toggles, layout and size.
  useEffect(() => {
    const detailsKey = `${eventName}|${tagline}|${subheading}|${venue}|${startsAtText}|${feeText}|${marqueeText}`;
    const delay = detailsKey === lastDetailsKey.current ? 0 : 250;
    lastDetailsKey.current = detailsKey;
    const gen = ++genRef.current;
    const isStale = () => gen !== genRef.current;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          let seats = reader.last();
          if (wantsLive) {
            const read = await reader.read(false);
            if (isStale()) return;
            if (read.ok) {
              seats = read.value;
              setSeatsNote("");
            } else {
              setSeatsNote(previewFailureNote(seats));
            }
          } else {
            setSeatsNote("");
          }
          const out = await draw(seats, isStale);
          if (!out) return;
          blobRef.current = out.blob;
          drawnSeatsRef.current = seats;
          setDrawnSeats(seats);
          setPlan(out.plan);
          setFontsOk(out.fontsOk);
          setNotice("");
          setRenderState("ready");
        } catch (error) {
          if (isStale()) return;
          console.error("Poster render failed.", error);
          blobRef.current = null;
          setRenderState("error");
        }
      })();
    }, delay);
    return () => clearTimeout(timer);
  }, [draw, reader, wantsLive, eventName, tagline, subheading, venue, startsAtText, feeText, marqueeText, publicUrl, qrColors]);

  // Autosave. The endpoint replaces the whole poster object, so while ANY field is
  // invalid nothing is sent: a partial body would erase the last saved value.
  const flush = useCallback(async () => {
    if (inFlightRef.current || stoppedRef.current) return;
    inFlightRef.current = true;
    try {
      for (let guard = 0; guard < 5; guard++) {
        const body = posterPayload(latestRef.current);
        if (posterEquals(body, lastSavedRef.current)) break;
        if (!validatePosterDetails(body).ok) break;
        setSave({ kind: "saving" });
        try {
          await api.patch(`/api/forms/${form.id}/poster`, body);
          lastSavedRef.current = body;
          setSave({ kind: "saved" });
        } catch (error) {
          if (error instanceof ApiRequestError && (error.code === "FORBIDDEN" || error.code === "FORM_NOT_FOUND")) {
            stoppedRef.current = true;
            setSave({ kind: "readonly" });
          } else {
            console.warn("Poster autosave failed.", error);
            setSave({ kind: "error", message: error instanceof Error ? error.message : "Could not save." });
          }
          break;
        }
      }
    } finally {
      inFlightRef.current = false;
    }
  }, [form.id]);

  useEffect(() => {
    latestRef.current = current;
    if (stoppedRef.current || !validation.ok) return;
    if (posterEquals(current, lastSavedRef.current)) return;
    const timer = setTimeout(() => void flush(), 800);
    return () => clearTimeout(timer);
  }, [current, validation.ok, flush]);

  // Leaving the page: send what is pending (a router navigation does not cancel the request).
  useEffect(() => {
    const id = form.id;
    const latest = latestRef;
    const saved = lastSavedRef;
    const stopped = stoppedRef;
    return () => {
      const body = posterPayload(latest.current);
      if (stopped.current || posterEquals(body, saved.current) || !validatePosterDetails(body).ok) return;
      void api.patch(`/api/forms/${id}/poster`, body).catch(() => undefined);
    };
  }, [form.id]);

  const filename = posterFilename(form.slug, size);

  /**
   * The PNG to export. With "Seats left" a fresh count is read first (cache bypassed, 3 s timeout).
   * A changed number redraws the poster; a failed read keeps what the preview shows and says so.
   */
  async function exportBlob(): Promise<Blob | null> {
    if (!wantsLive) return blobRef.current;
    const read = await reader.read(true);
    if (!read.ok) {
      setNotice(exportFailureNote(reader.last()));
      return blobRef.current;
    }
    setNotice("");
    setSeatsNote("");
    if (read.value === drawnSeatsRef.current) return blobRef.current;
    const gen = ++genRef.current;
    try {
      const out = await draw(read.value, () => gen !== genRef.current);
      if (!out) return blobRef.current;
      blobRef.current = out.blob;
      drawnSeatsRef.current = read.value;
      setDrawnSeats(read.value);
      setPlan(out.plan);
      return out.blob;
    } catch (error) {
      console.error("Poster redraw failed.", error);
      return blobRef.current;
    }
  }

  async function onDownload() {
    if (exporting || !blobRef.current) return;
    setExporting(true);
    try {
      const blob = await exportBlob();
      if (!blob) return;
      downloadBlob(blob, filename);
      setNotice((n) => (n.startsWith("Could not refresh") ? `${n} Saved to your downloads.` : "Saved to your downloads."));
    } finally {
      setExporting(false);
    }
  }

  async function onShare() {
    if (exporting || !blobRef.current) return;
    setExporting(true);
    try {
      const blob = await exportBlob();
      if (!blob) return;
      const result = await sharePoster(blob, filename, publicUrl, eventName);
      if (result === "fallback") setNotice("Sharing is not available here, so the image was downloaded.");
      else setNotice((n) => (n.startsWith("Could not refresh") ? n : ""));
    } finally {
      setExporting(false);
    }
  }

  async function onCopy() {
    const ok = await copyText(publicUrl);
    setNotice(ok ? "" : "Copy failed. Select the link on the other tab instead.");
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2000);
  }

  const notes: string[] = [];
  if (plan?.titleTruncated) notes.push("Long name, shortened on the poster.");
  if (plan?.concessions.includes("subHidden")) notes.push("Shortened to fit: sub-heading hidden.");
  else if (plan?.concessions.includes("sub1")) notes.push("Shortened to fit: sub-heading.");
  if (plan?.concessions.includes("taglineHidden")) notes.push("Shortened to fit: tagline hidden.");
  else if (plan?.concessions.includes("tagline1")) notes.push("Shortened to fit: tagline.");
  else if (plan?.concessions.includes("venue1")) notes.push("Shortened to fit: venue.");

  const spec = SIZES[size];
  const ready = renderState === "ready";
  const ariaLabel = plan ? `Poster preview: ${planText(plan)}` : "Poster preview";
  const eventDate = event ? eventStartToLocalValue(event.startDate) : null;
  const shownSeatsText = resolveSeatsText({ label: seatsLabel, capacityEnabled, limit: capacityLimit, seatsLeft: drawnSeats });

  let status = "";
  if (!validation.ok) status = "Fix the highlighted field to save.";
  else if (save.kind === "saving") status = "Saving\u2026";
  else if (save.kind === "saved") status = "Saved";
  else if (save.kind === "readonly") status = "You can view and download this poster but not save changes.";
  else if (save.kind === "error") status = `Could not save: ${save.message}`;

  return (
    <div className="poster-layout" id="poster-panel">
      <div className="poster-preview-col">
        <div
          className="poster-stage"
          style={{ aspectRatio: `${spec.w} / ${spec.h}` }}
          data-size={size}
        >
          <canvas
            ref={canvasRef}
            className="poster-canvas"
            width={spec.w}
            height={spec.h}
            role="img"
            aria-label={ariaLabel}
            data-ready={ready ? "true" : "false"}
          />
          {renderState === "pending" ? <div className="poster-skeleton" aria-hidden="true" /> : null}
          {renderState === "error" ? (
            <div className="poster-render-error" role="alert">
              Could not draw the poster. Try another layout or reload.
            </div>
          ) : null}
        </div>

        <div className="poster-actions">
          {canShare ? (
            <button type="button" className="btn btn-primary" disabled={!ready || exporting} onClick={() => void onShare()}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3v12M7.5 7.5L12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
              </svg>
              Share
            </button>
          ) : null}
          <button
            type="button"
            className={`btn ${canShare ? "btn-secondary" : "btn-primary"}`}
            disabled={!ready || exporting}
            onClick={() => void onDownload()}
          >
            Download PNG
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => void onCopy()}>
            {copied ? "Copied!" : "Copy link"}
          </button>
        </div>

        <p className="poster-status" aria-live="polite">
          {status}
          {save.kind === "error" ? (
            <>
              {" "}
              <button type="button" className="poster-link-button" onClick={() => void flush()}>
                Retry
              </button>
            </>
          ) : null}
        </p>
        {notice ? <p className="poster-notice" role="status">{notice}</p> : null}
        {!fontsOk ? <p className="poster-notice">Fonts did not load. Reload the page for the best result.</p> : null}
        {form.status !== "PUBLISHED" ? (
          <p className="poster-banner">This form is not published, so the QR code will not work yet.</p>
        ) : null}
      </div>

      <div className="poster-controls-col">
        <PosterControls
          size={size}
          layout={layout}
          details={details}
          errors={validation.errors}
          accent={accent}
          readOnly={save.kind === "readonly"}
          eventName={eventName}
          eventSource={event ? "event" : "form"}
          eventDate={eventDate}
          notes={notes}
          feeText={baseFee}
          capacityEnabled={capacityEnabled}
          seatsText={shownSeatsText}
          seatsNote={seatsNote}
          editorHref={`/forms/${form.id}/edit`}
          onSize={setSize}
          onLayout={setLayout}
          onDetails={setDetails}
        />
      </div>

      {/* Hidden QR source. Colours follow the selected layout; error correction Q with a 4 module quiet zone. */}
      <div className="poster-qr-source" aria-hidden="true">
        <QRCodeCanvas
          ref={qrRef}
          value={publicUrl}
          size={1024}
          level="Q"
          marginSize={4}
          bgColor={qrColors.plate}
          fgColor={qrColors.modules}
        />
      </div>
    </div>
  );
}
