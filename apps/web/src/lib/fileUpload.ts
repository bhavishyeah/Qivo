// Per-question file upload limits shared by the form editor and the public form.
// Groups map onto the MIME list the API accepts (see apps/api questionTypes.ts).

export const DEFAULT_MAX_FILE_MB = 5;
export const FILE_SIZE_OPTIONS_MB = [1, 2, 5, 10] as const;

export type FileTypeGroup = {
  id: string;
  label: string;
  mimes: string[];
  extensions: string[];
};

export const FILE_TYPE_GROUPS: FileTypeGroup[] = [
  { id: "images", label: "Images", mimes: ["image/*"], extensions: [] },
  { id: "pdf", label: "PDF", mimes: ["application/pdf"], extensions: [".pdf"] },
  {
    id: "documents",
    label: "Documents",
    mimes: [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/msword",
    ],
    extensions: [".docx", ".doc"],
  },
  {
    id: "spreadsheets",
    label: "Spreadsheets",
    mimes: [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
    ],
    extensions: [".xlsx", ".xls"],
  },
  {
    id: "presentations",
    label: "Presentations",
    mimes: [
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "application/vnd.ms-powerpoint",
    ],
    extensions: [".pptx", ".ppt"],
  },
];

/** True when every MIME of the group is in the allowed list. */
export function isGroupSelected(allowed: string[], group: FileTypeGroup): boolean {
  return group.mimes.every((m) => allowed.includes(m));
}

/** Add or remove a whole group; an empty result means "any allowed type". */
export function toggleGroup(allowed: string[], group: FileTypeGroup, on: boolean): string[] {
  const rest = allowed.filter((m) => !group.mimes.includes(m));
  return on ? [...rest, ...group.mimes] : rest;
}

/** Names of the selected groups, e.g. ["Images", "PDF"]. Unknown MIMEs are kept as-is. */
export function allowedGroupLabels(allowed: string[]): string[] {
  const labels = FILE_TYPE_GROUPS.filter((g) => g.mimes.some((m) => allowed.includes(m))).map(
    (g) => g.label,
  );
  const known = new Set(FILE_TYPE_GROUPS.flatMap((g) => g.mimes));
  return [...labels, ...allowed.filter((m) => !known.has(m))];
}

/** Value for the file input's `accept` attribute. Empty string = no restriction. */
export function buildAccept(allowed: string[]): string {
  const parts: string[] = [];
  for (const mime of allowed) {
    parts.push(mime);
    const group = FILE_TYPE_GROUPS.find((g) => g.mimes.includes(mime));
    if (group) {
      const idx = group.mimes.indexOf(mime);
      const ext = group.extensions[idx];
      if (ext) parts.push(ext);
    }
  }
  return parts.join(",");
}

export function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

/**
 * Check a chosen file against the question's limits. Returns a friendly message
 * or null. Browsers do not always report a MIME type, so the extension is used
 * as a fallback for the documents groups.
 */
export function validateUploadFile(
  file: { name: string; type: string; size: number },
  settings: { maxFileSizeMB?: number; allowedFileTypes?: string[] } | undefined,
): string | null {
  const maxMb = settings?.maxFileSizeMB ?? DEFAULT_MAX_FILE_MB;
  const allowed = settings?.allowedFileTypes ?? [];
  if (allowed.length > 0) {
    const ext = extensionOf(file.name);
    const ok = allowed.some((mime) => {
      if (mime === "image/*") return file.type.startsWith("image/");
      if (file.type === mime) return true;
      const group = FILE_TYPE_GROUPS.find((g) => g.mimes.includes(mime));
      const mimeExt = group?.extensions[group.mimes.indexOf(mime)];
      return Boolean(mimeExt && ext === mimeExt);
    });
    if (!ok) {
      return `This file type is not allowed. Allowed: ${allowedGroupLabels(allowed).join(", ")}.`;
    }
  }
  if (file.size > maxMb * 1024 * 1024) {
    return `This file is ${formatMb(file.size)}. The limit is ${maxMb} MB.`;
  }
  return null;
}
