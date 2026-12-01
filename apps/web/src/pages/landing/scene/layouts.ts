import { MathUtils } from "three";
import { OBJ, OBJECT_COUNT } from "./objects";

type Vec3 = [number, number, number];
export type Pose = { pos: Vec3; rot: Vec3; s: number };
/** One pose per object, indexed by OBJ. */
export type Layout = Pose[];

const pose = (pos: Vec3, rot: Vec3 = [0, 0, 0], s = 1): Pose => ({ pos, rot, s });
const hidden = (): Pose => pose([0, 0, -1], [0, 0, 0], 0.001);

/** Fill every object not listed with a hidden pose. */
function layout(poses: Partial<Record<keyof typeof OBJ, Pose>>): Layout {
  const out: Layout = Array.from({ length: OBJECT_COUNT }, hidden);
  (Object.keys(poses) as Array<keyof typeof OBJ>).forEach((key) => {
    const p = poses[key];
    if (p) out[OBJ[key]] = p;
  });
  return out;
}

/** Hero: three form cards that never overlap, with the coin, QR tile and tick around them. */
export const HERO_LAYOUT: Layout = layout({
  UPI: pose([0, -0.25, 0.6], [0, 0, 0], 0.95),
  NAME: pose([-1.3, 1.3, -0.3], [0, 0.35, 0.1], 0.6),
  RATING: pose([1.3, 1.25, -0.3], [0, -0.35, -0.1], 0.6),
  COIN: pose([1.2, -1.45, 0.9], [0, 0, 0], 0.8),
  QR: pose([-1.2, -1.4, 0.6], [0, 0.3, -0.08], 0.85),
  CHECK: pose([0.02, 1.7, 0.3], [0, 0, 0], 0.55),
});

/** One layout per story step: build, share, collect fees, review. */
export const STORY_LAYOUTS: readonly Layout[] = [
  // 1. Questions in a column, with the seat-limit switch.
  layout({
    NAME: pose([-1.0, 1.25, 0], [0, 0.3, 0], 0.55),
    YEAR: pose([-1.0, 0.05, 0.05], [0, 0.3, 0], 0.55),
    RATING: pose([-1.0, -1.15, 0.1], [0, 0.3, 0], 0.55),
    TOGGLE: pose([1.15, 0.7, 0.4], [0, -0.3, 0], 1),
    SEATS: pose([1.2, -0.7, 0], [0, -0.35, 0.05], 0.55),
  }),
  // 2. The QR tile in front, forms around it.
  layout({
    QR: pose([0, 0.1, 1.0], [0, 0, 0], 1.7),
    NAME: pose([-1.85, 1.0, -0.6], [0, 0.5, 0.1], 0.5),
    YEAR: pose([-1.9, -0.8, -0.6], [0, 0.5, -0.1], 0.5),
    RATING: pose([1.85, 1.0, -0.6], [0, -0.5, -0.1], 0.5),
    UPI: pose([1.9, -0.8, -0.6], [0, -0.5, 0.1], 0.5),
  }),
  // 3. The UPI card comes forward with the coin and a progress ring.
  layout({
    UPI: pose([-0.45, 0, 1.2], [0, 0.12, 0], 1.1),
    COIN: pose([0.95, 0.55, 2.3], [0.2, 0, 0.15], 1),
    RING: pose([1.55, -0.95, 0.6], [0, 0, 0], 0.8),
    CHECK: pose([-1.75, 1.25, 0.4], [0, 0, 0], 0.6),
  }),
  // 4. Responses as a chart, with the finished tick and seat ring.
  layout({
    BARS: pose([0.1, -0.1, 0.8], [-0.2, -0.35, 0], 1.5),
    CHECK: pose([-1.5, 1.2, 0.6], [0, 0, 0], 0.9),
    RING: pose([1.5, 1.1, 0.5], [0, 0, 0], 0.95),
    NAME: pose([-1.8, -1.1, 0], [0, 0.4, 0], 0.5),
    SEATS: pose([1.8, -1.1, 0], [0, -0.4, 0], 0.55),
  }),
];

export function smoothstep(x: number): number {
  const t = MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

/** Scroll progress (0 to 1) to a position between layouts. Each step holds, then moves on around the step boundary. */
export function layoutPosition(progress: number, steps: number): number {
  const u = MathUtils.clamp(progress, 0, 1) * steps;
  let t = 0;
  for (let boundary = 1; boundary < steps; boundary += 1) t += smoothstep((u - boundary + 0.25) / 0.5);
  return t;
}

export function blendPose(a: Pose, b: Pose, f: number, out: Pose): void {
  for (let k = 0; k < 3; k += 1) {
    out.pos[k] = MathUtils.lerp(a.pos[k], b.pos[k], f);
    out.rot[k] = MathUtils.lerp(a.rot[k], b.rot[k], f);
  }
  out.s = MathUtils.lerp(a.s, b.s, f);
}

export function newPose(): Pose {
  return pose([0, 0, 0]);
}

