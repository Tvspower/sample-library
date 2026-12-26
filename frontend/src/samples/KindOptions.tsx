import { KINDS } from "./kinds";

/** Every kind and its parts, for a menu. The values are a category and a part, such as "Drums|Kick". */
export function KindOptions() {
  return (
    <>
      {KINDS.map(({ name, categories, parts }) => (
        <optgroup key={name} label={name}>
          {!categories.includes(parts[0] ?? "") && <option value={`${name}|`}>{name}</option>}
          {parts.map((part) => (
            <option key={part} value={categories.includes(part) ? `${part}|` : `${name}|${part}`}>
              {part}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
