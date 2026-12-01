import { lazy, Suspense, useState, type RefObject } from "react";
import { hasWebGL } from "./scene/env";
import SceneBoundary from "./scene/SceneBoundary";

const HeroScene = lazy(() => import("./scene/HeroScene"));

/** Decorative 3D form cards. Without WebGL, the flat disc behind it is all that shows. */
export default function HeroStage({ scroll }: { scroll: RefObject<number> }) {
  const [supported] = useState(hasWebGL);
  return (
    <div className="l-hero-stage" aria-hidden="true">
      <div className="l-stage-disc" />
      {supported ? (
        <SceneBoundary>
          <Suspense fallback={null}>
            <HeroScene scroll={scroll} />
          </Suspense>
        </SceneBoundary>
      ) : null}
    </div>
  );
}
