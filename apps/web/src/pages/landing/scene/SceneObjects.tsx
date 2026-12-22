import type { ThreeEvent } from "@react-three/fiber";
import type { Ref } from "react";
import type { Group } from "three";
import { CARD_EDGE, CARD_KINDS } from "./cardKinds";
import type { CardTextures } from "./cardTextures";
import { isLowEndDevice } from "./env";
import { getSlab } from "./geometry";
import { PALETTE as C, SOFT } from "./palette";

type Handlers = {
  onHover?: (index: number | null) => void;
  onPress?: (index: number) => void;
};

type SceneObjectsProps = Handlers & {
  /** Root group. Its children follow the order in objects.ts. */
  ref?: Ref<Group>;
  textures: CardTextures;
};

const CARD = { w: 1.5, h: 2, r: 0.13, depth: 0.06 };
const QR = { w: 1.1, h: 1.1, r: 0.1, depth: 0.08 };
const TOGGLE = { w: 1.1, h: 0.55, r: 0.275, depth: 0.12 };

const BAR_COLORS = [SOFT.cherry, SOFT.midnight, SOFT.forest, SOFT.wine];
const BAR_HEIGHTS = [0.5, 0.9, 0.7, 1.25];

/** A rounded stroke between two points in the XY plane, used to build the tick. */
function stroke(a: [number, number], b: [number, number]) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return {
    position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.08] as [number, number, number],
    rotationZ: Math.atan2(dy, dx) - Math.PI / 2,
    length: Math.hypot(dx, dy),
  };
}

const TICK = [stroke([-0.26, 0.02], [-0.08, -0.2]), stroke([-0.08, -0.2], [0.28, 0.24])];

/** Segment counts for round parts: half as many on low-end devices. */
const detail = (segments: number) => (isLowEndDevice() ? Math.max(8, Math.round(segments / 2)) : segments);
export default function SceneObjects({ ref, textures, onHover, onPress }: SceneObjectsProps) {
  const card = getSlab(CARD.w, CARD.h, CARD.r, CARD.depth);
  const qr = getSlab(QR.w, QR.h, QR.r, QR.depth);
  const toggle = getSlab(TOGGLE.w, TOGGLE.h, TOGGLE.r, TOGGLE.depth);

  const handlers = (index: number) => ({
    onPointerOver: (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation();
      onHover?.(index);
    },
    onPointerOut: () => onHover?.(null),
    onPointerDown: (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation();
      onHover?.(index);
      onPress?.(index);
    },
  });

  let next = 0;
  const take = () => handlers(next++);

  return (
    <group ref={ref}>
      {CARD_KINDS.map((kind, index) => (
        <group key={kind} {...take()}>
          <mesh geometry={card.body}>
            <meshStandardMaterial color={CARD_EDGE[kind]} roughness={0.5} metalness={0.05} />
          </mesh>
          <mesh geometry={card.face} position={[0, 0, card.faceZ]}>
            <meshBasicMaterial map={textures.cards[index]} toneMapped={false} />
          </mesh>
        </group>
      ))}

      {/* Rupee coin */}
      <group {...take()}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.46, 0.46, 0.09, detail(64)]} />
          <meshStandardMaterial attach="material-0" color={SOFT.forest} roughness={0.35} metalness={0.25} />
          <meshBasicMaterial attach="material-1" map={textures.coin} toneMapped={false} />
          <meshStandardMaterial attach="material-2" color={SOFT.forest} roughness={0.35} metalness={0.25} />
        </mesh>
      </group>

      {/* QR tile */}
      <group {...take()}>
        <mesh geometry={qr.body}>
          <meshStandardMaterial color={SOFT.midnight} roughness={0.5} metalness={0.05} />
        </mesh>
        <mesh geometry={qr.face} position={[0, 0, qr.faceZ]}>
          <meshBasicMaterial map={textures.qr} toneMapped={false} />
        </mesh>
      </group>

      {/* Tick badge */}
      <group {...take()}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.5, 0.5, 0.1, detail(48)]} />
          <meshStandardMaterial color={SOFT.forest} roughness={0.4} metalness={0.1} />
        </mesh>
        {TICK.map((s) => (
          <mesh key={s.rotationZ} position={s.position} rotation={[0, 0, s.rotationZ]}>
            <capsuleGeometry args={[0.065, s.length, detail(6), detail(16)]} />
            <meshStandardMaterial color={C.leaf} roughness={0.35} />
          </mesh>
        ))}
      </group>

      {/* Bar chart */}
      <group {...take()}>
        <mesh position={[0, -0.64, 0]}>
          <boxGeometry args={[1.5, 0.1, 0.55]} />
          <meshStandardMaterial color={SOFT.plum} roughness={0.5} />
        </mesh>
        {BAR_HEIGHTS.map((height, i) => (
          <mesh key={i} position={[-0.5 + i * 0.335, -0.59 + height / 2, 0]}>
            <boxGeometry args={[0.26, height, 0.3]} />
            <meshStandardMaterial color={BAR_COLORS[i]} roughness={0.45} metalness={0.05} />
          </mesh>
        ))}
      </group>

      {/* Seat progress ring */}
      <group {...take()}>
        <mesh>
          <torusGeometry args={[0.55, 0.09, detail(16), detail(64)]} />
          <meshStandardMaterial color={C.sand} roughness={0.6} />
        </mesh>
        <mesh rotation={[0, 0, Math.PI / 2]}>
          <torusGeometry args={[0.55, 0.115, detail(16), detail(64), Math.PI * 1.4]} />
          <meshStandardMaterial color={SOFT.cherry} roughness={0.4} metalness={0.1} />
        </mesh>
      </group>

      {/* Switch */}
      <group {...take()}>
        <mesh geometry={toggle.body}>
          <meshStandardMaterial color={SOFT.forest} roughness={0.45} metalness={0.1} />
        </mesh>
        <mesh position={[0.28, 0, 0.1]}>
          <sphereGeometry args={[0.2, detail(32), detail(24)]} />
          <meshStandardMaterial color={C.leaf} roughness={0.3} />
        </mesh>
      </group>
    </group>
  );
}


