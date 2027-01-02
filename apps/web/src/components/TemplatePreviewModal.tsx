import { useEffect, useState } from "react";
import Modal from "./Modal";
import { ApiRequestError } from "../lib/api";
import {
  questionCountLabel,
  questionTypeLabel,
  type TemplatePreview,
  type TemplateSummary,
} from "../lib/templates";
type Props = {
  template: TemplateSummary;
  load: (id: string) => Promise<TemplatePreview>;
  onClose: () => void;
  onUse: (template: TemplateSummary) => void;
  useLabel?: string;
};
/** Read-only look inside a template: poster line, fee note, sections and questions. */
export default function TemplatePreviewModal({ template, load, onClose, onUse, useLabel }: Props) {
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    load(template.id).then(
      (data) => {
        if (!cancelled) setPreview(data);
      },
      (err: unknown) => {
        if (!cancelled) setError(err instanceof ApiRequestError ? err.message : "Could not load the preview.");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [template.id, load]);
  return (
    <Modal title={`Preview: ${template.name}`} onClose={onClose} wide sheet className="tpl-preview-panel">
      <div className="tpl-preview">
        {error ? (
          <p className="msg msg-error" role="alert">
            {error}
          </p>
        ) : null}
        {!preview && !error ? <p className="muted">Loading...</p> : null}
        {preview ? (
          <>
            {preview.description ? <p className="tpl-preview-desc">{preview.description}</p> : null}
            {preview.poster.tagline ? (
              <p className="tpl-preview-poster">
                <span className="tpl-preview-label">Poster line</span>
                <span className="tpl-preview-tagline">{preview.poster.tagline}</span>
                {preview.poster.subheading ? <span className="muted"> {preview.poster.subheading}</span> : null}
              </p>
            ) : null}
            {preview.paymentNote ? (
              <p className="tpl-preview-fee" role="note">
                {preview.paymentNote}
              </p>
            ) : null}
            <p className="muted">{questionCountLabel(preview.questionCount)}</p>
            {preview.sections.map((section, si) => (
              <section key={si} className="tpl-preview-section">
                <h3>{section.title || `Section ${si + 1}`}</h3>
                <ol className="tpl-preview-questions">
                  {section.questions.map((q, qi) => (
                    <li key={qi}>
                      <p className="tpl-preview-q">
                        {q.label}
                        {q.required ? <span className="tpl-preview-req"> (required)</span> : null}
                      </p>
                      <p className="tpl-preview-type">
                        {questionTypeLabel(q.type)}
                        {q.scale ? `, ${q.scale.min} to ${q.scale.max}` : ""}
                      </p>
                      {q.description ? <p className="tpl-preview-hint">{q.description}</p> : null}
                      {q.options.length > 0 ? (
                        <ul className="tpl-preview-options">
                          {q.options.map((o, oi) => (
                            <li key={oi}>{o}</li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </>
        ) : null}
      </div>
      <div className="tpl-preview-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
        <button type="button" className="btn btn-primary" onClick={() => onUse(template)}>
          {useLabel ?? "Use this template"}
        </button>
      </div>
    </Modal>
  );
}