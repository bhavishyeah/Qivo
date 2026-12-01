import { Canvas, useFrame } from "@react-three/fiber";
import { useRef, useState, type RefObject } from "react";
import { MathUtils, type Group } from "three";
import CardSet from "./CardSet";
import { CARD_KINDS } from "./cardKinds";
import { isCompactDevice, prefersReducedMotion } from "./env";
import { blendPose, layoutPosition, newPose, STORY_LAYOUTS } from "./layouts";
import { useCardTextures } from "./useCardTextures";
import { useInView } from "./useInView";
import { useWindowPointer } from "./useWindowPointer";

const COIN = CARD_KINDS.length;

type RigProps = { progress: RefObject<number>; reduced: boolean };

function StoryRig({ progress, reduced }: RigProps) {
  const textures = useCardTextures();
  const pointer = useWindowPointer();
  const tilt = useRef<Group>(null);
  const set = useRef<Group>(null);
  const smooth = useRef(0);
  const scratch = useRef(newPose());

  useFrame((state, dt) => {
    const tiltGroup = tilt.current;
    const root = set.current;
    if (!tiltGroup || !root || root.children.length <= COIN) return;

    const time = state.clock.elapsedTime;
    const live = reduced ? 0 : 1;
    smooth.current = reduced ? 0 : MathUtils.damp(smooth.current, progress.current, 6, dt);

    const t = layoutPosition(smooth.current, STORY_LAYOUTS.length);
    const from = Math.min(Math.floor(t), STORY_LAYOUTS.length - 2);
    const f = t - from;
    const a = STORY_LAYOUTS[from];
    const b = STORY_LAYOUTS[from + 1];
    const out = scratch.current;

    const aspect = state.viewport.width / state.viewport.height;
    const xc = MathUtils.clamp(aspect, 0.55, 1);
    const fit = Math.min(1, state.viewport.width / (5.3 * xc + 0.6), state.viewport.height / 4.0);
    tiltGroup.scale.setScalar(fit);
    tiltGroup.rotation.y = MathUtils.damp(tiltGroup.rotation.y, live * pointer.current.x * 0.18, 4, dt);
    tiltGroup.rotation.x = MathUtils.damp(tiltGroup.rotation.x, live * -pointer.current.y * 0.1, 4, dt);

    for (let i = 0; i <= COIN; i += 1) {
      const node = root.children[i];
      blendPose(i < COIN ? a.cards[i] : a.coin, i < COIN ? b.cards[i] : b.coin, f, out);
      const bob = live * Math.sin(time * 0.9 + i * 1.3) * 0.04;
      node.position.set(out.pos[0] * xc, out.pos[1] + bob, out.pos[2]);
      node.rotation.set(out.rot[0], out.rot[1] + (i === COIN ? time * 1.1 * live : 0), out.rot[2]);
      node.scale.setScalar(out.s);
    }
  });

  if (!textures) return null;
  return (
    <group ref={tilt}>
      <CardSet ref={set} textures={textures} />
    </group>
  );
}

export default function StoryScene({ progress }: { progress: RefObject<number> }) {
  const [wrap, inView] = useInView<HTMLDivElement>();
  const [reduced] = useState(prefersReducedMotion);
  const [compact] = useState(isCompactDevice);

  return (
    <div className="l-canvas" ref={wrap}>
      <Canvas
        flat
        frameloop={reduced ? "demand" : inView ? "always" : "never"}
        dpr={[1, compact ? 1.5 : 2]}
        camera={{ position: [0, 0, 6.8], fov: 35 }}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      >
        <ambientLight intensity={1.15} />
        <directionalLight position={[3, 4, 5]} intensity={2.2} />
        <directionalLight position={[-4, -2, 2]} intensity={0.6} />
        <StoryRig progress={progress} reduced={reduced} />
      </Canvas>
    </div>
  );
}


