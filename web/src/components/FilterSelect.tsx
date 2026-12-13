/**
 * A labelled filter or sort `<select>` whose options, and so whose values, are
 * typed (QUAL-027): the change handler receives one of the option values, never
 * an unchecked cast of the DOM string.
 */

import type {ReactElement} from 'react';

export interface FilterOption<V extends string> {
  value: V;
  label: string;
}

interface FilterSelectProps<V extends string> {
  id: string;
  /** Announced, not drawn: the options say what the control is. */
  label: string;
  value: V;
  options: readonly FilterOption<V>[];
  onChange: (value: V) => void;
}

/** The options for every key of a label map, in `keys` order. */
export function optionsFrom<V extends string>(
  labels: Readonly<Record<V, string>>,
  keys: readonly V[],
): FilterOption<V>[] {
  return keys.map(key => ({value: key, label: labels[key]}));
}

export function FilterSelect<V extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: FilterSelectProps<V>): ReactElement {
  const choose = (raw: string): void => {
    const option = options.find(candidate => candidate.value === raw);
    if (option !== undefined) {
      onChange(option.value);
    }
  };

  return (
    <>
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="select" value={value} onChange={event => choose(event.target.value)}>
        {options.map(option => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </>
  );
}
