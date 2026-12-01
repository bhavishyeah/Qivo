import { useEffect, useRef, type RefObject } from "react";

export type PointerState = { x: number; y: number };

/** Pointer position over the whole window, each axis from -1 to 1 (y up). Works for mouse, pen and touch drags. */
export function useWindowPointer(): RefObject<PointerState> {
  const pointer = useRef<PointerState>({ x: 0, y: 0 });
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      pointer.current.x = (event.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = -((event.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => window.removeEventListener("pointermove", onMove);
  }, []);
  return pointer;
}
