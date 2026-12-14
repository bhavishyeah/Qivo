import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { Color, Object3D, type InstancedMesh } from "three";
import { PALETTE as C, SOFT } from "./palette";

const COLORS = [SOFT.cherry, SOFT.forest, C.leaf, SOFT.midnight, SOFT.wine, C.sand, SOFT.plum];

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type ConfettiProps = {
  count: number;
  /** 0 to 1. Pushes the pieces outward. */
  burst: RefObject<number>;
  /** When true the pieces only show while burst is above zero (story finale). */
  onlyOnBurst?: boolean;
  reduced: boolean;
};

/** Small paper rectangles drifting around the scene. One draw call. */
export default function Confetti({ count, burst, onlyOnBurst = false, reduced }: ConfettiProps) {
  const mesh = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new Object3D(), []);
  const seeds = useMemo(() => {
    const rnd = mulberry32(42);
    return Array.from({ length: count }, () => ({
      x: (rnd() - 0.5) * 5.2,
      y: (rnd() - 0.5) * 5,
      z: (rnd() - 0.5) * 3 - 0.5,
      speed: 0.4 + rnd() * 0.8,
      phase: rnd() * Math.PI * 2,
      spin: 0.4 + rnd() * 1.4,
      size: 0.6 + rnd() * 0.8,
    }));
  }, [count]);

  useLayoutEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const color = new Color();
    seeds.forEach((_, i) => m.setColorAt(i, color.set(COLORS[i % COLORS.length])));
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [seeds]);

  useFrame((state) => {
    const m = mesh.current;
    if (!m) return;
    const t = reduced ? 0 : state.clock.elapsedTime;
    const push = burst.current;
    const show = onlyOnBurst ? Math.min(1, push * 1.5) : 1;
    seeds.forEach((s, i) => {
      const radial = 1 + push * (onlyOnBurst ? 0.6 : 0.8);
      dummy.position.set(
        s.x * radial + Math.sin(t * s.speed + s.phase) * 0.15,
        s.y * radial + Math.cos(t * s.speed * 0.8 + s.phase) * 0.2,
        s.z,
      );
      dummy.rotation.set(t * s.spin, t * s.spin * 0.7, s.phase);
      dummy.scale.setScalar(s.size * show + 0.0001);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[0.07, 0.12, 0.02]} />
      <meshStandardMaterial roughness={0.6} />
    </instancedMesh>
  );
}


