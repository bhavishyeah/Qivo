import { useThree } from "@react-three/fiber";
import { useEffect, useState } from "react";
import { buildTextures, loadCardFonts, type CardTextures } from "./cardTextures";
import { isCompactDevice } from "./env";

/** Draws the card faces once fonts are ready. Returns null until then. Disposes the textures on unmount. */
export function useCardTextures(): CardTextures | null {
  const gl = useThree((state) => state.gl);
  const [textures, setTextures] = useState<CardTextures | null>(null);

  useEffect(() => {
    let cancelled = false;
    let made: CardTextures | null = null;
    const scale = isCompactDevice() ? 1.5 : 2;
    const anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
    void loadCardFonts().then(() => {
      if (cancelled) return;
      made = buildTextures(scale, anisotropy);
      setTextures(made);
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

