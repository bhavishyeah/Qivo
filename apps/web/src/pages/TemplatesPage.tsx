/**
 * Public templates gallery at /templates. Anyone can browse and preview; "Use"
 * sends a visitor to log in (or straight to the new-form page when signed in).
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import LandingFooter from "../components/LandingFooter";
import Logo from "../components/Logo";
import TemplateGallery from "../components/TemplateGallery";
import TemplatePreviewModal from "../components/TemplatePreviewModal";
import { ApiRequestError, getToken } from "../lib/api";
import {
  fetchPublicTemplatePreview,
  fetchPublicTemplates,
  loginPathForTemplate,
  newFormPathForTemplate,
  type TemplateSummary,
} from "../lib/templates";
import "../styles/plans.css";
export default function TemplatesPage() {
  const navigate = useNavigate();
  const signedIn = Boolean(getToken());
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const [error, setError] = useState("");
  const [previewing, setPreviewing] = useState<TemplateSummary | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchPublicTemplates().then(
      (list) => {
        if (!cancelled) setTemplates(list);
      },
      (err: unknown) => {
        if (!cancelled) setError(err instanceof ApiRequestError ? err.message : "Could not load templates.");
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const load = useCallback((id: string) => fetchPublicTemplatePreview(id), []);
  function handleUse(template: TemplateSummary) {
    navigate(signedIn ? newFormPathForTemplate(template.id) : loginPathForTemplate(template.id));
  }
  return (
    <div className="plans-root plans-shell tpl-shell">
      <header className="plans-nav">
        <Logo to="/" size="lg" />
        <nav className="plans-nav-links" aria-label="Templates navigation">
          <Link to="/">Home</Link>
          {signedIn ? (
            <Link to="/dashboard" className="l-btn l-btn-solid l-btn-sm">
              Dashboard
            </Link>
          ) : (
            <>
              <Link to="/login">Log in</Link>
              <Link to="/signup" className="l-btn l-btn-solid l-btn-sm">
                Get started
              </Link>
            </>
          )}
        </nav>
      </header>
      <main className="tpl-page">
        <section className="tpl-hero">
          <p className="plans-kicker">Templates</p>
          <h1 className="tpl-title">Start from a ready-made form</h1>
          <p className="tpl-subtitle">
            Pick a template, look inside, and make it yours. Every template is a draft you can change before you
            publish.
          </p>
        </section>
        {error ? (
          <p className="msg msg-error" role="alert">
            {error}
          </p>
        ) : null}
        {!templates && !error ? <p className="muted">Loading templates...</p> : null}
        {templates ? (
          <TemplateGallery
            templates={templates}
            onPreview={setPreviewing}
            onUse={handleUse}
            useLabel={signedIn ? "Use this template" : "Log in to use"}
          />
        ) : null}
      </main>
      <LandingFooter home="/" />
      {previewing ? (
        <TemplatePreviewModal
          template={previewing}
          load={load}
          onClose={() => setPreviewing(null)}
          onUse={(t) => {
            setPreviewing(null);
            handleUse(t);
          }}
          useLabel={signedIn ? "Use this template" : "Log in to use"}
        />
      ) : null}
    </div>
  );
}