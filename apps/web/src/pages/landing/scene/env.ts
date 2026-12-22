export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/** Phones and tablets: lower pixel ratio and smaller textures. 3D still renders. */
export function isCompactDevice(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(max-width: 767px), (pointer: coarse)").matches
    : false;
}

export function hasWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    return gl !== null;
  } catch {
    return false;
  }
}
/** Few cores or little memory: lighter geometry, no antialiasing, smaller textures. 3D still renders. */
export function isLowEndDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const { hardwareConcurrency, deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  return (
    (typeof hardwareConcurrency === "number" && hardwareConcurrency > 0 && hardwareConcurrency <= 4) ||
    (typeof deviceMemory === "number" && deviceMemory <= 4)
  );
}

/** Pixel ratio ceiling for the canvas: 1.5 on touch screens and low-end devices, 2 elsewhere. */
export function maxPixelRatio(): number {
  return isCompactDevice() || isLowEndDevice() ? 1.5 : 2;
}

/** Resolves on the next animation frame, so long set-up work can be split across frames. */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 16);
  });
}