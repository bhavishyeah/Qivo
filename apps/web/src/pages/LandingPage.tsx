import { useRef } from "react";
import { Link } from "react-router-dom";
import LandingFooter from "../components/LandingFooter";
import Logo from "../components/Logo";
import CoinPlayground from "./landing/CoinPlayground";
import HeroStage from "./landing/HeroStage";
import LandingDemo from "./landing/LandingDemo";
import {
  useCardPops,
  useFooterReveal,
  useHeroScroll,
  useMagnetic,
  useMarquee,
  usePopWords,
  useScrollReveals,
  useScrollScenery,
} from "./landing/motion";
import RippleGrid from "./landing/RippleGrid";
import StorySection from "./landing/StorySection";
import ThemeToggle from "./landing/ThemeToggle";
import "../styles/landing.css";

const STRIP = ["plum", "forest", "cherry", "midnight", "wine", "leaf", "sand", "milk"] as const;

const MARQUEE = [
  "UPI payments",
  "Seat limits",
  "Resume later",
  "Quiz mode",
  "Webhooks",
  "Installable app",
] as const;

const FEATURES: ReadonlyArray<readonly [string, string]> = [
  [
    "Question types",
    "Short and long text, choice, checkboxes, dropdown, grids, scale, rating, date, time, file upload and signature.",
  ],
  ["Sharing and invites", "Share a link or QR code. Invite people to respond, edit or view."],
  [
    "Manual UPI and Razorpay",
    "Show a UPI ID and check each UTR and screenshot yourself. Online Razorpay payments are switched on per account.",
  ],
  ["Response capacity", "Set a seat limit. The form shows that it is full when the seats run out."],
  ["Save and resume", "Partial answers are kept so people can return and finish."],
  [
    "Piping and sections",
    "Reuse an earlier answer in a later question. Show sections only when a condition is met.",
  ],
  ["Quiz mode", "Give each question a score and a correct answer."],
  ["Webhooks", "Post each response to a URL you control."],
  ["Review before publish", "Send a form for review, ask for changes, then publish."],
  ["Export", "Download responses as CSV or Excel."],
  ["Dark mode", "Follows your device, or switch it yourself."],
  ["Installable app", "Add Qivo to your home screen like any other app."],
];

const INDIA: ReadonlyArray<readonly [string, string]> = [
  ["Fees by UPI", "Collect registration fees on your own UPI ID, or through Razorpay where it is enabled. Amounts are in rupees."],
  ["College events", "Fests, hackathons, workshops and seminars, with a seat limit on each."],
  ["Clubs and departments", "Add teammates to a workspace as admin, editor or viewer."],
  [
    "Registration and attendance",
    "Use one form to register people and another to take attendance or feedback.",
  ],
];

function Strip({ className = "" }: { className?: string }) {
  return (
    <div className={`l-strip ${className}`.trim()} aria-hidden="true">
      {STRIP.map((name) => (
        <span key={name} className={`l-strip-seg l-strip-${name}`} />
      ))}
    </div>
  );
}

export default function LandingPage() {
  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const heroScroll = useHeroScroll(heroRef);
  useScrollReveals(rootRef);
  useMarquee(rootRef);
  useScrollScenery(rootRef);
  useCardPops(rootRef);
  usePopWords(rootRef);
  useFooterReveal(rootRef);
  useMagnetic(rootRef);

  return (
    <div className="app-root app-shell l-root" ref={rootRef}>
      <a className="l-skip" href="#main">
        Skip to content
      </a>

      <div className="l-page">
      <header className="l-hero" ref={heroRef}>
        <div className="l-wrap">
          <nav className="l-nav" aria-label="Primary">
            <Logo to="/" size="lg" />
            <ul className="l-nav-links">
              <li className="l-nav-anchor">
                <a href="#features">Features</a>
              </li>
              <li className="l-nav-anchor">
                <a href="#how">How it works</a>
              </li>
              <li className="l-nav-anchor">
                <a href="#india">India</a>
              </li>
              <li className="l-nav-anchor">
                <Link to="/templates">Templates</Link>
              </li>
              <li>
                <ThemeToggle />
              </li>
              <li>
                <Link to="/login" className="l-nav-login">
                  Log in
                </Link>
              </li>
              <li>
                <Link to="/signup" className="l-btn l-btn-solid l-btn-sm" data-magnetic>
                  Get started
                </Link>
              </li>
            </ul>
          </nav>

          <div className="l-hero-grid">
            <div className="l-hero-copy">
              <p className="l-kicker" data-intro-item>
                Forms for colleges, clubs and events in India
              </p>
              <h1 className="l-h1">
                <span className="l-h1-line">
                  <span className="l-h1-inner" data-intro-line>
                    Registrations
                  </span>
                </span>
                <span className="l-h1-line l-h1-script-line">
                  <span className="l-h1-inner l-script" data-intro-line>
                    and fees,
                  </span>
                </span>
                <span className="l-h1-line">
                  <span className="l-h1-inner" data-intro-line>
                    in one form.
                  </span>
                </span>
              </h1>
              <p className="l-lede" data-intro-item>
                Qivo is a form builder for colleges, teachers, student clubs and event organisers. Take fees by UPI,
                cap the number of seats, and see every response in one place.
              </p>
              <div className="l-actions" data-intro-item>
                <Link to="/signup" className="l-btn l-btn-accent l-btn-lg" data-magnetic>
                  Get started
                </Link>
                <a href="#how" className="l-btn l-btn-outline l-btn-lg" data-magnetic>
                  See how it works
                </a>
              </div>
            </div>
            <HeroStage scroll={heroScroll} />
          </div>
        </div>
      </header>

      <div className="l-marquee" aria-hidden="true">
        <div className="l-marquee-track">
          {[0, 1].map((copy) => (
            <ul key={copy} className="l-marquee-list">
              {[...MARQUEE, ...MARQUEE].map((term, i) => (
                <li key={`${term}-${i}`} className="l-marquee-item">
                  {term}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>

      <main id="main">
        <StorySection />

        <section className="l-try" aria-labelledby="try-h">
          <div className="l-wrap l-try-grid">
            <div className="l-try-copy">
              <p className="l-label">Try it</p>
              <h2 id="try-h" className="l-h2 reveal">
                Fill in a <span className="l-script">sample</span> form.
              </h2>
              <p className="l-body reveal">
                This is what your respondents see. Pick a year, continue to payment, and paste a UTR. Nothing leaves
                this page.
              </p>
            </div>
            <div className="l-try-demo reveal">
              <LandingDemo />
            </div>
          </div>
        </section>

        <section className="l-features" id="features" aria-labelledby="features-h">
          <div className="l-wrap l-features-grid">
            <div className="l-features-head reveal">
              <p className="l-label">Features</p>
              <h2 id="features-h" className="l-h2">
                Everything on the form, and <span className="l-script">what happens after.</span>
              </h2>
            </div>
            <ul className="l-cards">
              {FEATURES.map(([term, line], i) => (
                <li key={term} className={`l-card l-card-${i % 6}`}>
                  <div className="l-card-inner">
                    <span className="l-card-num">{String(i + 1).padStart(2, "0")}</span>
                    <p className="l-card-term">{term}</p>
                    <p className="l-card-line">{line}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="l-india" id="india" aria-labelledby="india-h">
          <div className="l-wrap l-india-grid">
            <div className="l-india-aside">
              <p className="l-rupee" aria-hidden="true">
                {"\u20B9"}
              </p>
              <CoinPlayground />
            </div>
            <div className="l-india-body">
              <h2 id="india-h" className="l-h2 reveal">
                Made for how Indian colleges <span className="l-script">run events.</span>
              </h2>
              <ul className="l-cards l-cards-dark">
                {INDIA.map(([term, line], i) => (
                  <li key={term} className={`l-card l-card-d${i % 4}`}>
                    <div className="l-card-inner">
                      <span className="l-card-num">{String(i + 1).padStart(2, "0")}</span>
                      <p className="l-card-term">{term}</p>
                      <p className="l-card-line">{line}</p>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="l-mono-note">Qivo is in English.</p>
            </div>
          </div>
        </section>

        <section className="l-close" aria-labelledby="close-h">
          <div className="l-wrap l-close-grid">
            <div className="l-close-copy">
              <h2 id="close-h" className="l-h2 l-close-h">
                <span className="l-pop">Build</span> <span className="l-pop">your</span>{" "}
                <span className="l-pop">first</span> <span className="l-pop">form</span>{" "}
                <span className="l-pop l-script">today.</span>
              </h2>
              <p className="l-lede l-pop">
                Set up a registration form, share the link, and watch the responses come in.
              </p>
              <div className="l-actions l-pop">
                <Link to="/signup" className="l-btn l-btn-inverse l-btn-lg" data-magnetic>
                  Get started
                </Link>
                <Link to="/login" className="l-btn l-btn-outline-inverse l-btn-lg" data-magnetic>
                  Log in
                </Link>
              </div>
            </div>
            <div className="l-close-art">
              <RippleGrid />
            </div>
          </div>
          <Strip className="l-strip-lg" />
        </section>
      </main>
      </div>

      <LandingFooter />
    </div>
  );
}
