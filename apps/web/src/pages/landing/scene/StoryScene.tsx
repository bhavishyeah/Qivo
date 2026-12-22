import { Canvas, useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState, type RefObject } from "react";
import { MathUtils, type Group } from "three";
import Confetti from "./Confetti";
import { isCompactDevice, isLowEndDevice, maxPixelRatio, prefersReducedMotion } from "./env";
import { blendPose, layoutPosition, newPose, STORY_LAYOUTS } from "./layouts";
import { OBJ, OBJECT_COUNT } from "./objects";
import SceneObjects from "./SceneObjects";
import { useCardTextures } from "./useCardTextures";
import { useInView } from "./useInView";
import { useWindowPointer } from "./useWindowPointer";

type RigProps = { progress: RefObject<number>; reduced: boolean; compact: boolean; onReady: () => void };

function StoryRig({ progress, reduced, compact, onReady }: RigProps) {
  const textures = useCardTextures();
  useEffect(() => {
    if (textures) onReady();
  }, [textures, onReady]);
  const pointer = useWindowPointer();
  const tilt = useRef<Group>(null);
  const set = useRef<Group>(null);
  const smooth = useRef(0);
  const burst = useRef(0);
  const scratch = useRef(newPose());

  useFrame((state, dt) => {
    const tiltGroup = tilt.current;
    const root = set.current;
    if (!tiltGroup || !root || root.children.length < OBJECT_COUNT) return;

    const time = state.clock.elapsedTime;
    const live = reduced ? 0 : 1;
    smooth.current = reduced ? 0 : MathUtils.damp(smooth.current, progress.current, 6, dt);

    const t = layoutPosition(smooth.current, STORY_LAYOUTS.length);
    const from = Math.min(Math.floor(t), STORY_LAYOUTS.length - 2);
    const f = t - from;
    const a = STORY_LAYOUTS[from];
    const b = STORY_LAYOUTS[from + 1];
    const out = scratch.current;

    // Confetti goes off when the last step settles.
    burst.current = MathUtils.damp(burst.current, t > 2.6 ? 1 : 0, 3, dt);

    const aspect = state.viewport.width / state.viewport.height;
    const xc = MathUtils.clamp(aspect, 0.55, 1);
    const fit = Math.min(1, state.viewport.width / (4.8 * xc + 0.4), state.viewport.height / 4.2);
    tiltGroup.scale.setScalar(fit);
    tiltGroup.rotation.y = MathUtils.damp(tiltGroup.rotation.y, live * pointer.current.x * 0.18, 4, dt);
    tiltGroup.rotation.x = MathUtils.damp(tiltGroup.rotation.x, live * -pointer.current.y * 0.1, 4, dt);

    for (let i = 0; i < OBJECT_COUNT; i += 1) {
      const node = root.children[i];
      blendPose(a[i], b[i], f, out);
      node.visible = out.s > 0.02;
      const bob = live * Math.sin(time * 0.9 + i * 1.3) * 0.04;
      node.position.set(out.pos[0] * xc, out.pos[1] + bob, out.pos[2]);
      const spin = i === OBJ.COIN ? time * 1.1 * live : i === OBJ.RING ? time * 0.6 * live : 0;
      node.rotation.set(out.rot[0], out.rot[1] + (i === OBJ.RING ? 0 : spin), out.rot[2] + (i === OBJ.RING ? spin : 0));
      node.scale.setScalar(out.s);
    }
  });

  if (!textures) return null;
  return (
    <group ref={tilt}>
      <SceneObjects ref={set} textures={textures} />
      <Confetti count={compact ? 28 : 56} burst={burst} onlyOnBurst reduced={reduced} />
    </group>
  );
}

export default function StoryScene({ progress, onReady }: { progress: RefObject<number>; onReady: () => void }) {
  const [wrap, inView] = useInView<HTMLDivElement>();
  const [reduced] = useState(prefersReducedMotion);
  const [compact] = useState(isCompactDevice);
  const [lowEnd] = useState(isLowEndDevice);
  const [dpr] = useState(maxPixelRatio);

  return (
    <div className="l-canvas" ref={wrap}>
      <Canvas
        flat
        frameloop={reduced ? "demand" : inView ? "always" : "never"}
        dpr={[1, dpr]}
        camera={{ position: [0, 0, 6.8], fov: 35 }}
        gl={{ antialias: !lowEnd, alpha: true, powerPreference: "high-performance" }}
      >
        <ambientLight intensity={1.5} />
        <directionalLight position={[3, 4, 5]} intensity={2.4} />
        <directionalLight position={[-4, -2, 2]} intensity={0.6} />
        <StoryRig progress={progress} reduced={reduced} compact={compact || lowEnd} onReady={onReady} />
      </Canvas>
    </div>
  );
}


