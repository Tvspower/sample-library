import { type ReactNode, useRef } from "react";
import type { FilterCounts, OptionCount } from "../api/client";
import type { Filters } from "./filters";

interface Props {
  filters: Filters;
  counts: FilterCounts | null;
  tags: OptionCount[];
  onChange: (changes: Partial<Filters>) => void;
}

const FIELD = "h-9 border-b-2 border-[#8f82a6] bg-window px-1 font-semibold text-white";

/** The filters, written as a sentence: "Show loops in A minor that feels warm". */
export function FilterSentence({ filters, counts, tags, onChange }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-soft">
      Show
      <Choice
        label="One-shots or loops"
        value={filters.type}
        onPick={(type) => {
          onChange({ type: type as Filters["type"] });
        }}
      >
        <option value="">everything</option>
        <option value="one_shot">one-shots</option>
        <option value="loop">loops</option>
      </Choice>
      in
      <Choice
        label="Key"
        value={filters.key}
        onPick={(key) => {
          onChange({ key });
        }}
      >
        <option value="">any key</option>
        {optionsWith(filters.key, counts?.key ?? [])}
      </Choice>
      that feels
      <Choice
        label="Tag"
        value={filters.tag}
        // As wide as its longest tag, it would push the BPM to a second line.
        className="w-24"
        onPick={(tag) => {
          onChange({ tag });
        }}
      >
        <option value="">any way</option>
        {optionsWith(filters.tag, tags)}
      </Choice>
      from
      <Tempo
        label="Lowest BPM"
        value={filters.bpmMin}
        onType={(bpmMin) => {
          onChange({ bpmMin });
        }}
      />
      to
      <Tempo
        label="Highest BPM"
        value={filters.bpmMax}
        onType={(bpmMax) => {
          onChange({ bpmMax });
        }}
      />
      BPM
    </div>
  );
}

/** The picked value stays in the menu when the other filters leave no sounds with it. */
function optionsWith(picked: string, options: OptionCount[]) {
  const names = options.map(({ value }) => value);
  if (picked && !names.includes(picked)) names.unshift(picked);
  return names.map((name) => (
    <option key={name} value={name}>
      {name}
    </option>
  ));
}

interface ChoiceProps {
  label: string;
  value: string;
  onPick: (value: string) => void;
  className?: string;
  children: ReactNode;
}

export function Choice({ label, value, onPick, className = "", children }: ChoiceProps) {
  const usedMouse = useRef(false);
  return (
    <select
      aria-label={label}
      value={value}
      onPointerDown={() => {
        usedMouse.current = true;
      }}
      onKeyDown={() => {
        usedMouse.current = false;
      }}
      onChange={(event) => {
        onPick(event.target.value);
        // The arrow keys then browse the sounds again. With the keyboard, they are still choosing.
        if (usedMouse.current) event.target.blur();
      }}
      className={`${FIELD} max-w-48 ${className}`}
    >
      {children}
    </select>
  );
}

interface TempoProps {
  label: string;
  value: string;
  onType: (value: string) => void;
  placeholder?: string;
}

export function Tempo({ label, value, onType, placeholder = "any" }: TempoProps) {
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      placeholder={placeholder}
      value={value}
      onChange={(event) => {
        onType(event.target.value);
      }}
      className={`${FIELD} w-12 placeholder:font-normal placeholder:text-dim`}
    />
  );
}
