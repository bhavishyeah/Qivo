import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiRequestError } from "../lib/api";
import Modal from "../components/Modal";
import Select from "../components/Select";
import TemplateGallery from "../components/TemplateGallery";
import TemplatePreviewModal from "../components/TemplatePreviewModal";
import type { FormRecord, WorkspaceRecord } from "../types";
import { listWorkspaces } from "../lib/workspaces";
import { fetchWorkspaceTemplatePreview, type TemplateSummary } from "../lib/templates";
// A null template means a blank form.
type Choice = { template: TemplateSummary | null };
export default function CreateFormPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const wantedTemplate = searchParams.get("template");
  const [workspaceId, setWorkspaceId] = useState("");
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [previewing, setPreviewing] = useState<TemplateSummary | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const openedFromUrl = useRef(false);
  const wantedTemplateRef = useRef(wantedTemplate);
  const openChoice = useCallback((template: TemplateSummary | null) => {
    setTitle(template ? template.name : "");
    setDialogError("");
    setChoice({ template });
  }, []);
  useEffect(() => {
    async function loadWorkspaces() {
      try {
        const wsData = await listWorkspaces<WorkspaceRecord>();
        setWorkspaces(wsData.workspaces);
        const personal = wsData.workspaces.find((w) => w.type === "PERSONAL");
        if (personal) {
          setWorkspaceId(personal.id);
        } else if (wsData.workspaces.length > 0) {
          setWorkspaceId(wsData.workspaces[0].id);
        }
      } catch (err) {
        setError(err instanceof ApiRequestError ? err.message : "Unable to load workspaces.");
      } finally {
        setLoading(false);
      }
    }
    void loadWorkspaces();
  }, []);
  // Templates are workspace-aware (built-ins + the workspace's custom
  // templates), so the fetch is keyed on workspaceId. Guard against the empty
  // first-render id, which would 400 with INVALID_WORKSPACE_ID.
  useEffect(() => {
    if (!workspaceId) return;
    async function loadTemplates(wsId: string) {
      try {
        const data = await api.get<{ templates: TemplateSummary[] }>(
          `/api/forms/templates?workspaceId=${encodeURIComponent(wsId)}`,
        );
        setTemplates(data.templates);
        // /forms/new?template=<id> (for example after logging in from /templates)
        // opens the name dialog for that template once the list is in.
        const wanted = wantedTemplateRef.current;
        if (!openedFromUrl.current && wanted) {
          openedFromUrl.current = true;
          const found = data.templates.find((t) => t.id === wanted);
          if (found) openChoice(found);
        }
      } catch (err) {
        setError(err instanceof ApiRequestError ? err.message : "Unable to load templates.");
      }
    }
    void loadTemplates(workspaceId);
  }, [workspaceId, openChoice]);

  const loadPreview = useCallback(
    (id: string) => fetchWorkspaceTemplatePreview(workspaceId, id),
    [workspaceId],
  );
  function closeChoice() {
    setChoice(null);
    if (searchParams.has("template")) {
      const next = new URLSearchParams(searchParams);
      next.delete("template");
      setSearchParams(next, { replace: true });
    }
  }
  async function handleDeleteTemplate(template: TemplateSummary) {
    try {
      await api.delete(`/api/forms/templates/${encodeURIComponent(template.id)}`);
      setTemplates((current) => current.filter((t) => t.id !== template.id));
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : "Unable to delete template.");
    }
  }
  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choice || !title.trim() || !workspaceId) return;
    setCreating(true);
    setDialogError("");
    try {
      const template = choice.template;
      const endpoint = template ? "/api/forms/from-template" : "/api/forms";
      const payload = {
        workspaceId,
        title: title.trim(),
        ...(template ? { templateId: template.id } : {}),
      };
      const data = await api.post<{ form: FormRecord; notice?: string }>(endpoint, payload);
      navigate(
        `/forms/${data.form.id}/edit`,
        data.notice ? { state: { notice: data.notice } } : undefined,
      );
    } catch (err) {
      setDialogError(err instanceof ApiRequestError ? err.message : "Unable to create form.");
      setCreating(false);
    }
  }
  if (loading) {
    return (
      <main className="page-shell">
        <div className="status-card">
          <p>Loading...</p>
        </div>
      </main>
    );
  }
  return (
    <main className="page-shell tpl-create">
      <section className="tpl-create-head">
        <p className="eyebrow">New form</p>
        <h1>Create a form</h1>
        <p className="muted">Start from a template, or begin with a blank form.</p>
        {workspaces.length > 1 ? (
          <div className="question-field tpl-workspace">
            <label htmlFor="create-workspace">Workspace</label>
            <Select
              id="create-workspace"
              value={workspaceId}
              onChange={setWorkspaceId}
              options={workspaces.map((ws) => ({ value: ws.id, label: ws.name }))}
            />
          </div>
        ) : null}
        <button type="button" className="btn btn-accent tpl-blank" onClick={() => openChoice(null)}>
          Start with a blank form
        </button>
        {error ? (
          <p className="submit-error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
      <TemplateGallery
        templates={templates}
        onPreview={setPreviewing}
        onUse={openChoice}
        onDelete={(t) => void handleDeleteTemplate(t)}
      />
      {previewing ? (
        <TemplatePreviewModal
          template={previewing}
          load={loadPreview}
          onClose={() => setPreviewing(null)}
          onUse={(t) => {
            setPreviewing(null);
            openChoice(t);
          }}
        />
      ) : null}
      {choice ? (
        <Modal title={choice.template ? `Use "${choice.template.name}"` : "New blank form"} onClose={closeChoice} sheet>
          <form className="tpl-name-form" onSubmit={handleCreate} noValidate>
            <div className="question-field">
              <label htmlFor="create-title">Form title</label>
              <input
                id="create-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Orientation Feedback"
                maxLength={200}
                required
                data-autofocus
              />
            </div>
            {dialogError ? (
              <p className="submit-error" role="alert">
                {dialogError}
              </p>
            ) : null}
            <div className="tpl-preview-actions">
              <button type="button" className="btn btn-secondary" onClick={closeChoice}>
                Cancel
              </button>
              <button className="btn btn-primary" type="submit" disabled={creating || !title.trim()}>
                {creating ? "Creating..." : "Create form"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </main>
  );
}