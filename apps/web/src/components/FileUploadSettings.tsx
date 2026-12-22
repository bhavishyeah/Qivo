import {
  DEFAULT_MAX_FILE_MB,
  FILE_SIZE_OPTIONS_MB,
  FILE_TYPE_GROUPS,
  isGroupSelected,
  toggleGroup,
} from "../lib/fileUpload";
import type { Question } from "../types";

const labelStyle = { display: "block", fontSize: "0.75rem", color: "var(--color-text-subtle)", marginBottom: 6 } as const;

/**
 * Per-question file upload limits shown in the editor's question card:
 * maximum size (1, 2, 5, 10 MB) and allowed type groups. No groups selected
 * means any supported type. One file per question.
 */
export default function FileUploadSettings({
  question,
  onChange,
}: {
  question: Question;
  onChange: (id: string, patch: Partial<Question>) => void;
}) {
  const maxMb = question.settings?.maxFileSizeMB ?? DEFAULT_MAX_FILE_MB;
  const allowed = question.settings?.allowedFileTypes ?? [];
  const sizes: number[] = [...FILE_SIZE_OPTIONS_MB];
  if (!sizes.includes(maxMb)) sizes.push(maxMb);
  sizes.sort((a, b) => a - b);

  function patch(next: Partial<NonNullable<Question["settings"]>>) {
    onChange(question.id, { settings: { ...question.settings, ...next } });
  }

  return (
    <div className="file-upload-settings" style={{ marginTop: 14 }}>
      <p style={{ margin: "0 0 8px", fontSize: "0.82rem", fontWeight: 750 }}>File upload settings</p>
      <div style={{ display: "flex", gap: 20, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div>
          <span style={labelStyle} id={`${question.id}-size-label`}>Maximum file size</span>
          <div role="radiogroup" aria-labelledby={`${question.id}-size-label`} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {sizes.map((mb) => (
              <button
                key={mb}
                type="button"
                role="radio"
                aria-checked={mb === maxMb}
                className={mb === maxMb ? "primary-button" : "secondary-button"}
                style={{ minHeight: 36, padding: "6px 12px" }}
                onClick={() => patch({ maxFileSizeMB: mb })}
              >
                {mb} MB
              </button>
            ))}
          </div>
        </div>
        <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
          <legend style={{ ...labelStyle, padding: 0 }}>Allowed file types</legend>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.82rem", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={allowed.length === 0}
                onChange={(e) => {
                  if (e.target.checked) patch({ allowedFileTypes: [] });
                }}
              />
              Any allowed type
            </label>
            {FILE_TYPE_GROUPS.map((group) => (
              <label key={group.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.82rem", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={isGroupSelected(allowed, group)}
                  onChange={(e) => patch({ allowedFileTypes: toggleGroup(allowed, group, e.target.checked) })}
                />
                {group.label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <p className="muted" style={{ marginTop: 6, fontSize: "0.75rem" }}>
        Respondents upload one file, up to {maxMb} MB.
        {allowed.length === 0 ? " Any supported type is accepted." : ""}
      </p>
    </div>
  );
}
