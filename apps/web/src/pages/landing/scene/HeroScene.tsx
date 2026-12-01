import { Canvas, useFrame } from "@react-three/fiber";
import { useRef, useState, type RefObject } from "react";
import { MathUtils, type Group } from "three";
import CardSet from "./CardSet";
import { CARD_KINDS } from "./cardKinds";
import { isCompactDevice, prefersReducedMotion } from "./env";
import { heroFan } from "./layouts";
import { useCardTextures } from "./useCardTextures";
import { useInView } from "./useInView";
import { useWindowPointer } from "./useWindowPointer";

const COIN = CARD_KINDS.length;
const easeOutCubic = (x: number) => 1 - Math.pow(1 - MathUtils.clamp(x, 0, 1), 3);

type RigProps = { scroll: RefObject<number>; reduced: boolean };

function HeroRig({ scroll, reduced }: RigProps) {
  const textures = useCardTextures();
  const pointer = useWindowPointer();
  const tilt = useRef<Group>(null);
  const set = useRef<Group>(null);
  const hovered = useRef<number | null>(null);
  const hoverAmount = useRef<number[]>(Array.from({ length: COIN + 1 }, () => 0));
  const burst = useRef(0);
  const introAt = useRef<number | null>(null);

  useFrame((state, dt) => {
    const tiltGroup = tilt.current;
    const root = set.current;
    if (!tiltGroup || !root || root.children.length <= COIN) return;

    const time = state.clock.elapsedTime;
    if (introAt.current === null) introAt.current = time;
    const since = reduced ? 99 : time - introAt.current;
    const live = reduced ? 0 : 1;
    const away = scroll.current;

    const fit = Math.min(1, state.viewport.width / 4.4);
    tiltGroup.scale.setScalar(fit);
    tiltGroup.position.y = away * 1.3 * fit;
    tiltGroup.rotation.y = MathUtils.damp(tiltGroup.rotation.y, live * pointer.current.x * 0.35 + away * 0.5, 4, dt);
    tiltGroup.rotation.x = MathUtils.damp(tiltGroup.rotation.x, live * -pointer.current.y * 0.18, 4, dt);

    burst.current = Math.max(0, burst.current - dt * 0.9);
    const spread = 1 + burst.current * 0.45 + away * 0.5;

    for (let i = 0; i < COIN; i += 1) {
      const card = root.children[i];
      const rest = heroFan(i);
      const enter = easeOutCubic((since - i * 0.12) / 1.1);
      const h = (hoverAmount.current[i] = MathUtils.damp(hoverAmount.current[i], hovered.current === i ? 1 : 0, 8, dt));
      const bob = live * Math.sin(time * 0.9 + i * 1.3);
      card.position.set(
        rest.pos[0] * spread,
        rest.pos[1] + bob * 0.05 + (1 - enter) * -3.2 + h * 0.12,
        rest.pos[2] + h * 0.55,
      );
      card.rotation.set(-h * 0.05, rest.rot[1] * (1 - h * 0.6), rest.rot[2] + live * Math.sin(time * 0.6 + i) * 0.012);
      card.scale.setScalar(MathUtils.lerp(0.5, 1, enter) * (1 + h * 0.05));
    }

    const coin = root.children[COIN];
    const enterCoin = easeOutCubic((since - 0.9) / 1);
    const hc = (hoverAmount.current[COIN] = MathUtils.damp(hoverAmount.current[COIN], hovered.current === COIN ? 1 : 0, 8, dt));
    coin.position.set(1.25 * spread, -1.3 + live * Math.sin(time * 1.1) * 0.12 + (1 - enterCoin) * -2.4, 0.9);
    coin.rotation.y = reduced ? 0.45 : time * (1.1 + hc * 4);
    coin.scale.setScalar(enterCoin * 0.95 * (1 + hc * 0.1));
  });

  if (!textures) return null;
  return (
    <group ref={tilt}>
      <CardSet
        ref={set}
        textures={textures}
        onHover={(index) => {
          hovered.current = index;
        }}
        onPress={() => {
          burst.current = 1;
        }}
      />
    </group>
  );
}

export default function HeroScene({ scroll }: { scroll: RefObject<number> }) {
  const [wrap, inView] = useInView<HTMLDivElement>();
  const [reduced] = useState(prefersReducedMotion);
  const [compact] = useState(isCompactDevice);

  return (
    <div className="l-canvas" ref={wrap}>
      <Canvas
        flat
        frameloop={reduced ? "demand" : inView ? "always" : "never"}
        dpr={[1, compact ? 1.5 : 2]}
        camera={{ position: [0, 0, 6.6], fov: 35 }}
        gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      >
        <ambientLight intensity={1.15} />
        <directionalLight position={[3, 4, 5]} intensity={2.2} />
        <directionalLight position={[-4, -2, 2]} intensity={0.6} />
        <HeroRig scroll={scroll} reduced={reduced} />
      </Canvas>
    </div>
  );
}

