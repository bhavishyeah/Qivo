import { counterText, nearLimit } from "../lib/editorValidation";

/**
 * Live character counter for a capped field. Hidden until the text reaches 80% of the cap;
 * over the cap it turns into an inline error ("Option is too long: 512/500").
 */
export default function LimitCounter({
  id,
  noun,
  length,
  limit,
}: {
  id?: string;
  noun: string;
  length: number;
  limit: number;
}) {
  if (!nearLimit(length, limit)) return null;
  const over = length > limit;
  return (
    <small
      id={id}
      className={`limit-counter${over ? " is-over" : ""}`}
      role={over ? "alert" : undefined}
      aria-live={over ? undefined : "polite"}
    >
      {counterText(noun, length, limit)}
    </small>
  );
}
