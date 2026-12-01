/** Order of the 3D objects inside the scene root group. layouts.ts and SceneObjects.tsx both rely on it. */
export const OBJ = {
  NAME: 0,
  YEAR: 1,
  UPI: 2,
  RATING: 3,
  SEATS: 4,
  COIN: 5,
  QR: 6,
  CHECK: 7,
  BARS: 8,
  RING: 9,
  TOGGLE: 10,
} as const;

export const OBJECT_COUNT = 11;
