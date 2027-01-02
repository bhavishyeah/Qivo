import { useMemo, useState } from "react";
import { questionCountLabel, type TemplateSummary } from "../lib/templates";
type Props = {
  templates: TemplateSummary[];
  onPreview: (template: TemplateSummary) => void;
  onUse: (template: TemplateSummary) => void;
  /** Shown only on workspace templates. */
  onDelete?: (template: TemplateSummary) => void;
  useLabel?: string;
};
function Card({
  template,
  onPreview,
  onUse,
  onDelete,
  useLabel,
}: { template: TemplateSummary } & Omit<Props, "templates">) {
  return (
    <li className="tpl-card">
      <div className="tpl-card-head">
        <h3 className="tpl-card-title">{template.name}</h3>
        {template.category ? <span className="tpl-badge">{template.category}</span> : null}
      </div>
      {template.description ? <p className="tpl-card-desc">{template.description}</p> : null}
      <p className="tpl-card-meta">
        <span>{questionCountLabel(template.questionCount)}</span>
        {template.hasPayment ? <span className="tpl-fee">Has a fee</span> : null}
      </p>
      <div className="tpl-card-actions">
        <button type="button" className="btn btn-secondary" onClick={() => onPreview(template)}>
          Preview
        </button>
        <button type="button" className="btn btn-primary" onClick={() => onUse(template)}>
          {useLabel ?? "Use this template"}
        </button>
        {template.custom && onDelete ? (
          <button type="button" className="btn btn-ghost" onClick={() => onDelete(template)}>
            Delete
          </button>
        ) : null}
      </div>
    </li>
  );
}
/** Card grid of templates with category chips. One column on phones. */
export default function TemplateGallery({ templates, onPreview, onUse, onDelete, useLabel }: Props) {
  const [category, setCategory] = useState("All");
  const builtIns = templates.filter((t) => !t.custom);
  const custom = templates.filter((t) => t.custom);
  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const t of builtIns) if (t.category) set.add(t.category);
    return ["All", ...set];
  }, [builtIns]);
  const shown = category === "All" ? builtIns : builtIns.filter((t) => t.category === category);
  const cardProps = { onPreview, onUse, ...(onDelete ? { onDelete } : {}), ...(useLabel ? { useLabel } : {}) };
  return (
    <div className="tpl-gallery">
      {categories.length > 2 ? (
        <div className="tpl-chips" role="group" aria-label="Filter templates by category">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              className="tpl-chip"
              aria-pressed={c === category}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>
      ) : null}
      <ul className="tpl-grid" aria-label="Templates">
        {shown.map((t) => (
          <Card key={t.id} template={t} {...cardProps} />
        ))}
      </ul>
      {custom.length > 0 ? (
        <>
          <h2 className="tpl-group-title">Your workspace templates</h2>
          <ul className="tpl-grid" aria-label="Your workspace templates">
            {custom.map((t) => (
              <Card key={t.id} template={t} {...cardProps} />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}