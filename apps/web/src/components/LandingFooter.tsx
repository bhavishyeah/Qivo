import { Link } from "react-router-dom";
import Logo from "./Logo";
import "../styles/footer.css";

type LandingFooterProps = {
  /** Where the in-page anchors point. "" on the landing page, "/" from other pages. */
  home?: string;
};

const WORD = ["Q", "i", "v", "o"];

const ARROW = (
  <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true" className="l-footer-arrow">
    <path d="M2 10 10 2M4 2h6v6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/**
 * Site footer. On the landing page it is pinned behind the page and uncovered at the end (see styles/footer.css
 * and useFooterReveal); elsewhere it sits in the normal flow.
 */
export default function LandingFooter({ home = "" }: LandingFooterProps) {
  return (
    <footer className="l-footer" id="site-footer">
      <div className="l-footer-card">
        <div className="l-footer-top">
          <div className="l-footer-brand">
            <Logo to="/" size="lg" />
            <p className="l-footer-blurb">
              Forms for colleges, clubs and events in India. Take fees by UPI, cap the seats and see every response
              in one place.
            </p>
            <a className="l-btn l-btn-leaf l-btn-sm" href="/signup">
              Get started
            </a>
          </div>

          <nav className="l-footer-cols" aria-label="Footer">
            <div>
              <h2 className="l-footer-h">Navigate</h2>
              <ul>
                <li>
                  <a href={`${home}#features`}>Features</a>
                </li>
                <li>
                  <a href={`${home}#how`}>How it works</a>
                </li>
                <li>
                  <a href={`${home}#india`}>India</a>
                </li>
                <li>
                  <Link to="/plans">Plans</Link>
                </li>
                <li>
                  <Link to="/templates">Templates</Link>
                </li>
              </ul>
            </div>
            <div>
              <h2 className="l-footer-h">Account</h2>
              <ul>
                <li>
                  <Link to="/login">Log in {ARROW}</Link>
                </li>
                <li>
                  <Link to="/signup">Get started {ARROW}</Link>
                </li>
                <li>
                  <Link to="/forgot-password">Reset password</Link>
                </li>
              </ul>
            </div>
            <div>
              <h2 className="l-footer-h">Legal</h2>
              <ul>
                <li>
                  <Link to="/privacy">Privacy</Link>
                </li>
                <li>
                  <Link to="/terms">Terms</Link>
                </li>
              </ul>
            </div>
            <div>
              <h2 className="l-footer-h">Made for</h2>
              <ul className="l-footer-plain">
                <li>College fests</li>
                <li>Hackathons</li>
                <li>Workshops</li>
                <li>Seminars</li>
              </ul>
            </div>
          </nav>
        </div>

        <p className="l-footer-word" aria-hidden="true">
          {WORD.map((letter) => (
            <span key={letter} className="l-footer-letter">
              {letter}
            </span>
          ))}
        </p>

        <div className="l-footer-meta">
          <p>&copy; {new Date().getFullYear()} Qivo. Qivo is in English.</p>
          <button
            type="button"
            className="l-footer-top-btn"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          >
            Back to top <span aria-hidden="true">&uarr;</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
