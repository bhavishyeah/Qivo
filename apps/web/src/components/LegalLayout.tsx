import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import Logo from "./Logo";
import { LEGAL_LAST_UPDATED } from "../lib/legal";
import "../styles/legal.css";

export type LegalSection = { id: string; title: string; body: ReactNode };

type LegalLayoutProps = {
  title: string;
  description: string;
  intro?: ReactNode;
  sections: LegalSection[];
};

/** Shared shell for the Privacy Policy and Terms pages. */
export default function LegalLayout({ title, description, intro, sections }: LegalLayoutProps) {
  useEffect(() => {
    const prevTitle = document.title;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const created = !meta;
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "description";
      document.head.appendChild(meta);
    }
    const prevDesc = meta.content;
    document.title = `${title} | Qivo`;
    meta.content = description;
    return () => {
      document.title = prevTitle;
      if (created) meta.remove();
      else meta.content = prevDesc;
    };
  }, [title, description]);

  return (
    <div className="legal-root">
      <header className="legal-header">
        <Logo to="/" size="sm" />
      </header>
      <main className="legal-main">
        <h1 id="top">{title}</h1>
        <p className="legal-updated">Last updated: {LEGAL_LAST_UPDATED}</p>
        {intro ? <div className="legal-intro">{intro}</div> : null}
        <nav className="legal-toc" aria-label="Contents">
          <ol>
            {sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`}>{s.title}</a>
              </li>
            ))}
          </ol>
        </nav>
        {sections.map((s) => (
          <section key={s.id} className="legal-section" aria-labelledby={s.id}>
            <h2 id={s.id}>{s.title}</h2>
            {s.body}
          </section>
        ))}
      </main>
      <footer className="legal-footer">
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        <Link to="/plans">Plans</Link>
        <Link to="/">Home</Link>
      </footer>
    </div>
  );
}
