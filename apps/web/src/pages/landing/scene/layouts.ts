import { MathUtils } from "three";

type Vec3 = [number, number, number];
export type Pose = { pos: Vec3; rot: Vec3; s: number };
export type Layout = { cards: Pose[]; coin: Pose };

const pose = (pos: Vec3, rot: Vec3 = [0, 0, 0], s = 1): Pose => ({ pos, rot, s });
const HIDDEN = pose([0, 0, -1], [0, 0, 0], 0.001);
const range = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));

/** Resting hero fan. Index 2 is the front card. */
export function heroFan(i: number): Pose {
  const c = i - 2;
  return pose([c * 0.62, -Math.abs(c) * 0.1, -Math.abs(c) * 0.25], [0, -c * 0.16, -c * 0.07]);
}

/** One layout per story step: build, share, collect fees, review. */
export const STORY_LAYOUTS: readonly Layout[] = [
  // 1. A column of questions, like the form builder.
  {
    cards: range(5, (i) => pose([i % 2 === 0 ? -0.18 : 0.18, 1.55 - i * 0.8, i * 0.06], [0, -0.3, 0], 0.55)),
    coin: HIDDEN,
  },
  // 2. Opened out wide, ready to send.
  {
    cards: range(5, (i) => {
      const c = i - 2;
      return pose([c * 1.0, -Math.abs(c) * 0.12, -Math.abs(c) * 0.35], [0, -c * 0.22, -c * 0.05], 0.8);
    }),
    coin: HIDDEN,
  },
  // 3. The UPI card comes forward and the rupee coin appears.
  {
    cards: [
      pose([-1.9, 0.7, -0.8], [0, 0.45, 0.05], 0.6),
      pose([-1.9, -0.7, -0.8], [0, 0.45, -0.05], 0.6),
      pose([-0.35, 0, 1.2], [0, 0.12, 0], 1.1),
      pose([1.95, 0.7, -0.8], [0, -0.45, -0.05], 0.6),
      pose([1.95, -0.7, -0.8], [0, -0.45, 0.05], 0.6),
    ],
    coin: pose([0.95, 0.55, 2.3], [0.2, 0, 0.15], 1),
  },
  // 4. Laid out as a grid of responses.
  {
    cards: [
      pose([-1.15, 0.72, 0], [-0.12, 0, 0], 0.52),
      pose([0, 0.72, 0], [-0.12, 0, 0], 0.52),
      pose([1.15, 0.72, 0], [-0.12, 0, 0], 0.52),
      pose([-0.58, -0.72, 0], [-0.12, 0, 0], 0.52),
      pose([0.58, -0.72, 0], [-0.12, 0, 0], 0.52),
    ],
    coin: HIDDEN,
  },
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

