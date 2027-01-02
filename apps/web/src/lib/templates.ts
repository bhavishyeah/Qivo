import { api, publicGet } from "./api";
export type TemplateSummary = {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  questionCount: number;
  custom: boolean;
  hasPayment?: boolean;
  posterTagline?: string | null;
};
export type TemplatePreviewQuestion = {
  label: string;
  description: string | null;
  type: string;
  required: boolean;
  options: string[];
  scale: { min: number; max: number } | null;
};
export type TemplatePreview = {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  custom: boolean;
  hasPayment: boolean;
  paymentNote: string | null;
  poster: { tagline: string | null; subheading: string | null; venue: string | null; layout: string | null };
  questionCount: number;
  sections: Array<{ title: string; questions: TemplatePreviewQuestion[] }>;
};
/** Built-in templates, no login needed. */
export async function fetchPublicTemplates(): Promise<TemplateSummary[]> {
  const data = await publicGet<{ templates: Array<Omit<TemplateSummary, "custom">> }>("/api/templates");
  return data.templates.map((t) => ({ ...t, custom: false }));
}
export async function fetchPublicTemplatePreview(id: string): Promise<TemplatePreview> {
  const data = await publicGet<{ template: TemplatePreview }>(`/api/templates/${encodeURIComponent(id)}`);
  return data.template;
}
/** Preview of a built-in or workspace template for a signed-in workspace member. */
export async function fetchWorkspaceTemplatePreview(workspaceId: string, id: string): Promise<TemplatePreview> {
  const data = await api.get<{ template: TemplatePreview }>(
    `/api/forms/templates/${encodeURIComponent(id)}/preview?workspaceId=${encodeURIComponent(workspaceId)}`,
  );
  return data.template;
}
/** Where a signed-in visitor lands to name and create a form from this template. */
export function newFormPathForTemplate(id: string): string {
  return `/forms/new?template=${encodeURIComponent(id)}`;
}
/** Login link that returns to the new-form page for this template after sign-in. */
export function loginPathForTemplate(id: string): string {
  return `/login?next=${encodeURIComponent(newFormPathForTemplate(id))}`;
}
export function questionCountLabel(count: number): string {
  return `${count} question${count === 1 ? "" : "s"}`;
}
const TYPE_LABELS: Record<string, string> = {
  SHORT_TEXT: "Short answer",
  LONG_TEXT: "Paragraph",
  EMAIL: "Email",
  NUMBER: "Number",
  DATE: "Date",
  SINGLE_CHOICE: "Choose one",
  MULTIPLE_CHOICE: "Choose any",
  DROPDOWN: "Dropdown",
  RATING: "Rating",
  YES_NO: "Yes or no",
  PHONE: "Phone number",
  URL: "Link",
  FILE_UPLOAD: "File upload",
  SIGNATURE: "Signature",
  LINEAR_SCALE: "Scale",
  MULTI_ENTRY: "Several entries",
  TIME: "Time",
  MULTIPLE_CHOICE_GRID: "Choice grid",
  CHECKBOX_GRID: "Checkbox grid",
  TEXT_BLOCK: "Text",
  IMAGE_BLOCK: "Image",
};
export function questionTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? "Question";
}