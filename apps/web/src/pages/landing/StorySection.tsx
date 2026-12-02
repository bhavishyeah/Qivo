import { animate, stagger } from "animejs";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { hasWebGL, prefersReducedMotion } from "./scene/env";
import SceneBoundary from "./scene/SceneBoundary";

gsap.registerPlugin(ScrollTrigger);

const StoryScene = lazy(() => import("./scene/StoryScene"));

const STORY: ReadonlyArray<readonly [string, string, string]> = [
  ["01", "Build the form", "Add your questions. Set a seat limit, and turn on a UPI fee if the event is paid."],
  ["02", "Share the link", "Send the link or show the QR code on a projector. Invite people to respond, edit or view."],
  [
    "03",
    "Collect fees",
    "Show your UPI ID and check each UTR and screenshot yourself. Razorpay is available where it is enabled.",
  ],
  ["04", "Review responses", "Check payments, watch the numbers, and export to CSV or Excel."],
];

/**
 * Pinned scroll story. The section stays on screen while scroll progress moves the 3D cards
 * through four layouts and switches the text. With reduced motion there is no pin: the steps
 * show as a plain list beside a still scene.
 */
export default function StorySection() {
  const sectionRef = useRef<HTMLElement>(null);
  const pinRef = useRef<HTMLDivElement>(null);
  const progress = useRef(0);
  const [active, setActive] = useState(0);
  const [supported] = useState(hasWebGL);

  useEffect(() => {
    const section = sectionRef.current;
    const pin = pinRef.current;
    if (!section || !pin || prefersReducedMotion()) return;
    section.dataset.pin = "on";
    const trigger = ScrollTrigger.create({
      trigger: pin,
      start: "top top",
      end: "+=300%",
      pin: true,
      anticipatePin: 1,
      onUpdate: (self) => {
        progress.current = self.progress;
        pin.style.setProperty("--p", self.progress.toFixed(3));
        setActive(Math.min(STORY.length - 1, Math.floor(self.progress * STORY.length)));
      },
    });
    return () => {
      trigger.kill();
      delete section.dataset.pin;
      pin.style.removeProperty("--p");
    };
  }, []);

  // anime.js: the text of each new step slides in piece by piece.
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    const pin = pinRef.current;
    if (!pin || prefersReducedMotion()) return;
    const parts = pin.querySelectorAll<HTMLElement>(".l-story-step.is-active > *");
    const run = animate(parts, {
      translateY: [32, 0],
      opacity: [0, 1],
      duration: 900,
      delay: stagger(80),
      ease: "outExpo",
    });
    return () => {
      run.revert();
    };
  }, [active]);

  return (
    <section
      className="l-story"
      id="how"
      aria-labelledby="story-h"
      data-scene={supported ? "on" : "off"}
      ref={sectionRef}
    >
      <div className="l-story-pin" ref={pinRef}>
        <div className="l-wrap l-story-grid">
          <div className="l-story-text">
            <p className="l-label">How it works</p>
            <h2 id="story-h" className="l-h2 l-story-h">
              From blank form to <span className="l-script">paid</span> registrations.
            </h2>
            <ol className="l-story-steps">
              {STORY.map(([num, title, line], i) => (
                <li
                  key={num}
                  className={`l-story-step${i === active ? " is-active" : ""}`}
                  aria-current={i === active ? "step" : undefined}
                >
                  <span className="l-story-num" aria-hidden="true">
                    {num}
                  </span>
                  <p className="l-story-title">{title}</p>
                  <p className="l-story-line">{line}</p>
                </li>
              ))}
            </ol>
            <div className="l-story-rail" aria-hidden="true">
              <span className="l-story-rail-fill" />
            </div>
          </div>
          {supported ? (
            <div className="l-story-stage" aria-hidden="true">
              <SceneBoundary>
                <Suspense fallback={null}>
                  <StoryScene progress={progress} />
                </Suspense>
              </SceneBoundary>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
