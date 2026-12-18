import { useState } from "react";
import { starValues } from "../lib/questionTypes";
/**
 * Star rating for respondents. Native radio inputs (visually hidden) keep the
 * group keyboard accessible; the stars fill up to the selected or hovered value.
 * Stars use the form accent (--pf-star, the accent darkened only when needed for 3:1 on the card).
 */
export function StarRating({
  name,
  min,
  max,
  value,
  onChange,
  labelledBy,
  describedBy,
  required,
  invalid,
  disabled,
}: {
  name: string;
  min: number;
  max: number;
  value: number | null;
  onChange: (value: number) => void;
  labelledBy: string;
  describedBy?: string | undefined;
  required?: boolean | undefined;
  invalid?: boolean | undefined;
  disabled?: boolean | undefined;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const stars = starValues(min, max);
  const shown = hover ?? value ?? 0;
  return (
    <>
      <div
        className="star-rating"
        role="radiogroup"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-required={required ? true : undefined}
        aria-invalid={invalid ? true : undefined}
        onMouseLeave={() => setHover(null)}
      >
        {stars.map((n) => (
          <label
            key={n}
            className={`star-rating-item${n <= shown ? " is-filled" : ""}`}
            onMouseEnter={() => setHover(n)}
          >
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              disabled={disabled}
              aria-label={`${n} of ${max} stars`}
              onChange={() => onChange(n)}
              onFocus={() => setHover(n)}
              onBlur={() => setHover(null)}
            />
            <svg className="star-rating-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M12 2.8l2.85 5.93 6.45.86-4.72 4.5 1.2 6.4L12 17.3l-5.78 3.19 1.2-6.4L2.7 9.59l6.45-.86z" />
            </svg>
          </label>
        ))}
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {value !== null ? `${value} of ${max} stars selected` : ""}
      </span>
    </>
  );
}
