import { useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import { buildTextures, loadCardFonts, type CardTextures } from "./cardTextures";
import { isCompactDevice, isLowEndDevice } from "./env";

/** Draws the card faces once fonts are ready. Returns null until then. Disposes the textures on unmount. */
export function useCardTextures(): CardTextures | null {
  const gl = useThree((state) => state.gl);
  const [textures, setTextures] = useState<CardTextures | null>(null);

  useEffect(() => {
    let cancelled = false;
    let made: CardTextures | null = null;
    const scale = isLowEndDevice() ? 1 : isCompactDevice() ? 1.5 : 2;
    const anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    void loadCardFonts()
      .then(() => buildTextures(scale, anisotropy, () => cancelled))
      .then((built) => {
        if (!built) return;
        if (cancelled) {
          built.cards.forEach((texture) => texture.dispose());
          built.coin.dispose();
          built.qr.dispose();
          return;
        }
        made = built;
        setTextures(built);
      });
    return () => {
      cancelled = true;
      made?.cards.forEach((texture) => texture.dispose());
      made?.coin.dispose();
      made?.qr.dispose();
    };
  }, [gl]);

  return textures;
}

