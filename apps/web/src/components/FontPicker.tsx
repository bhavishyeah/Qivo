import { useMemo, useState } from "react";
import Select from "./Select";
import { buildFontOptions } from "../lib/fontOptions";

/** Appearance font picker: search box plus a grouped Select (Self-hosted, Google). */
export default function FontPicker({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const [query, setQuery] = useState("");
  const options = useMemo(() => buildFontOptions(query, value), [query, value]);
  const matches = options.length - 1;
  return (
    <>
      <input
        className="input"
        type="search"
        aria-label="Search fonts"
        placeholder="Search fonts"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        style={{ marginBottom: 8 }}
      />
      <Select id={id} value={value} onChange={onChange} options={options} />
      {query.trim() && matches === 0 ? (
        <p className="muted" role="status" style={{ marginTop: 6 }}>No fonts match "{query.trim()}".</p>
      ) : null}
    </>
  );
}
