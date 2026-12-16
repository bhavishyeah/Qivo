import { useEffect, useRef } from "react";
import Select, { type SelectOption } from "./Select";
/**
 * The respondent-facing dropdown: the custom Select (listbox, bottom sheet on narrow screens,
 * typeahead) themed with the form's --pf-* variables. Replaces the native <select>, which renders
 * the OS dialog on Android. The stored value stays the option's value string.
 */
export default function PublicDropdown({
  id,
  labelId,
  fallbackLabel,
  name,
  value,
  options,
  onChange,
  onBlur,
  required,
  invalid,
  describedBy,
}: {
  id: string;
  /** Id of the visible <label>; omitted when the question has no title. */
  labelId?: string | undefined;
  /** Accessible name used when there is no visible label (e.g. "Question 2"). */
  fallbackLabel?: string | undefined;
  name: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  onBlur?: (() => void) | undefined;
  required?: boolean | undefined;
  invalid?: boolean | undefined;
  describedBy?: string | undefined;
}) {
  const blur = useRef(onBlur);
  useEffect(() => {
    blur.current = onBlur;
  });
  return (
    <Select
      id={id}
      name={name}
      value={value}
      options={options}
      onChange={onChange}
      placeholder="Choose"
      inheritTheme
      required={required}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      aria-labelledby={labelId ? `${labelId} ${id}` : undefined}
      aria-label={labelId ? undefined : fallbackLabel}
      // Run after the chosen value has been committed, so the handler sees the new answer.
      onClose={() => window.setTimeout(() => blur.current?.(), 0)}
    />
  );
}
