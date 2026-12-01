import type { ThreeEvent } from "@react-three/fiber";
import type { Ref } from "react";
import type { Group } from "three";
import { CARD_ACCENT, CARD_KINDS } from "./cardKinds";
import type { CardTextures } from "./cardTextures";
import { FACE_Z, getCardGeometry } from "./geometry";
import { PALETTE as C } from "./palette";

type CardHandlers = {
  onHover?: (index: number | null) => void;
  onPress?: (index: number) => void;
};

type CardSetProps = CardHandlers & {
  /** Root group. Children 0-4 are the cards in CARD_KINDS order, child 5 is the rupee coin. */
  ref?: Ref<Group>;
  textures: CardTextures;
};

export default function CardSet({ ref, textures, onHover, onPress }: CardSetProps) {
  const { body, face } = getCardGeometry();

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

  return (
    <group ref={ref}>
      {CARD_KINDS.map((kind, index) => (
        <group key={kind} {...handlers(index)}>
          <mesh geometry={body}>
            <meshStandardMaterial color={CARD_ACCENT[kind]} roughness={0.5} metalness={0.05} />
          </mesh>
          <mesh geometry={face} position={[0, 0, FACE_Z]}>
            <meshBasicMaterial map={textures.cards[index]} toneMapped={false} />
          </mesh>
        </group>
      ))}
      <group {...handlers(CARD_KINDS.length)}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.46, 0.46, 0.09, 64]} />
          <meshStandardMaterial attach="material-0" color={C.forest} roughness={0.35} metalness={0.25} />
          <meshBasicMaterial attach="material-1" map={textures.coin} toneMapped={false} />
          <meshStandardMaterial attach="material-2" color={C.forest} roughness={0.35} metalness={0.25} />
        </mesh>
      </group>
    </group>
  );
}
