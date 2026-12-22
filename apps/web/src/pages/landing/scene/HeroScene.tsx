import { Canvas, useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState, type RefObject } from "react";
import { MathUtils, type Group } from "three";
import Confetti from "./Confetti";
import { isCompactDevice, isLowEndDevice, maxPixelRatio, prefersReducedMotion } from "./env";
import { HERO_LAYOUT } from "./layouts";
import { OBJ, OBJECT_COUNT } from "./objects";
import SceneObjects from "./SceneObjects";
import { useCardTextures } from "./useCardTextures";
import { useInView } from "./useInView";
import { useWindowPointer } from "./useWindowPointer";

const easeOutCubic = (x: number) => 1 - Math.pow(1 - MathUtils.clamp(x, 0, 1), 3);

type RigProps = { scroll: RefObject<number>; reduced: boolean; compact: boolean; onReady: () => void };

function HeroRig({ scroll, reduced, compact, onReady }: RigProps) {
  const textures = useCardTextures();
  useEffect(() => {
    if (textures) onReady();
  }, [textures, onReady]);
  const pointer = useWindowPointer();
  const tilt = useRef<Group>(null);
  const set = useRef<Group>(null);
  const hovered = useRef<number | null>(null);
  const hoverAmount = useRef<number[]>(Array.from({ length: OBJECT_COUNT }, () => 0));
  const burst = useRef(0);
  const introAt = useRef<number | null>(null);

  useFrame((state, dt) => {
    const tiltGroup = tilt.current;
    const root = set.current;
    if (!tiltGroup || !root || root.children.length < OBJECT_COUNT) return;

    const time = state.clock.elapsedTime;
    if (introAt.current === null) introAt.current = time;
    const since = reduced ? 99 : time - introAt.current;
    const live = reduced ? 0 : 1;
    const away = scroll.current;

    const fit = Math.min(1, state.viewport.width / (compact ? 4.5 : 3.8), state.viewport.height / 4.3);
    tiltGroup.scale.setScalar(fit);
    tiltGroup.position.y = away * 1.3 * fit;
    tiltGroup.rotation.y = MathUtils.damp(tiltGroup.rotation.y, live * pointer.current.x * 0.35 + away * 0.5, 4, dt);
    tiltGroup.rotation.x = MathUtils.damp(tiltGroup.rotation.x, live * -pointer.current.y * 0.18, 4, dt);

    burst.current = Math.max(0, burst.current - dt * 0.8);
    const spread = 1 + burst.current * 0.3 + away * 0.4;

    for (let i = 0; i < OBJECT_COUNT; i += 1) {
      const node = root.children[i];
      const rest = HERO_LAYOUT[i];
      if (rest.s < 0.01) {
        node.visible = false;
        continue;
      }
      node.visible = true;
      const enter = easeOutCubic((since - 0.1 - i * 0.09) / 1.1);
      const h = (hoverAmount.current[i] = MathUtils.damp(hoverAmount.current[i], hovered.current === i ? 1 : 0, 8, dt));
      const bob = live * Math.sin(time * 0.9 + i * 1.3);
      node.position.set(
        rest.pos[0] * spread,
        rest.pos[1] * spread + bob * 0.06 + (1 - enter) * -3 + h * 0.12,
        rest.pos[2] + h * 0.5,
      );
      const spin = i === OBJ.COIN ? (reduced ? 0.45 : time * (1.1 + h * 4)) : rest.rot[1] * (1 - h * 0.6);
      node.rotation.set(rest.rot[0] - h * 0.05, spin, rest.rot[2] + live * Math.sin(time * 0.6 + i) * 0.015);
      node.scale.setScalar(MathUtils.lerp(0.4, 1, enter) * rest.s * (1 + h * 0.06));
    }
  });

  if (!textures) return null;
  return (
    <group ref={tilt}>
      <SceneObjects
        ref={set}
        textures={textures}
        onHover={(index) => {
          hovered.current = index;
        }}
        onPress={() => {
          burst.current = 1;
        }}
      />
      <Confetti count={compact ? 24 : 44} burst={burst} reduced={reduced} />
    </group>
  );
}

export default function HeroScene({ scroll, onReady }: { scroll: RefObject<number>; onReady: () => void }) {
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
        camera={{ position: [0, 0, 6.6], fov: 35 }}
        gl={{ antialias: !lowEnd, alpha: true, powerPreference: "high-performance" }}
      >
        <ambientLight intensity={1.5} />
        <directionalLight position={[3, 4, 5]} intensity={2.4} />
        <directionalLight position={[-4, -2, 2]} intensity={0.6} />
        <HeroRig scroll={scroll} reduced={reduced} compact={compact || lowEnd} onReady={onReady} />
      </Canvas>
    </div>
  );
}




