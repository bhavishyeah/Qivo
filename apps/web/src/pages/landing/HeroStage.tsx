import { lazy, Suspense, useCallback, useMemo, useState, type RefObject } from "react";
import { useAfterFirstPaint } from "./defer";
import ScenePoster from "./ScenePoster";
import { hasWebGL } from "./scene/env";
import SceneBoundary from "./scene/SceneBoundary";

const HeroScene = lazy(() => import("./scene/HeroScene"));

/**
 * Decorative 3D form cards. The static poster paints with the page; the three.js scene loads after first
 * paint into the same slot and fades in over it. Without WebGL, the poster stays.
 */
export default function HeroStage({ scroll }: { scroll: RefObject<number> }) {
  const idle = useAfterFirstPaint();
  const supported = useMemo(() => idle && hasWebGL(), [idle]);
  const [live, setLive] = useState(false);
  const onReady = useCallback(() => setLive(true), []);
  return (
    <div className={`l-hero-stage${live ? " l-live" : ""}`} aria-hidden="true">
      <div className="l-stage-disc" />
      <ScenePoster />
      {supported ? (
        <SceneBoundary>
          <Suspense fallback={null}>
            <HeroScene scroll={scroll} onReady={onReady} />
          </Suspense>
        </SceneBoundary>
      ) : null}
    </div>
  );
}
