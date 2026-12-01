import { PALETTE as C } from "./palette";

export type CardKind = "name" | "year" | "upi" | "rating" | "seats";

/** Order matters: layouts.ts addresses cards by index (2 is the UPI card). */
export const CARD_KINDS: readonly CardKind[] = ["name", "year", "upi", "rating", "seats"];

/** Edge colour of each card body. */
export const CARD_ACCENT: Record<CardKind, string> = {
  name: C.cherry,
  year: C.midnight,
  upi: C.forest,
  rating: C.wine,
  seats: C.plum,
};
