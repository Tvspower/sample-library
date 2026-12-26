import type { ReactNode } from "react";
import { type Filters, isRanked } from "./filters";
import { SortChoice } from "./SortChoice";

interface Props {
  filters: Filters;
  onChange: (changes: Partial<Filters>) => void;
}

const PLACES = [
  { view: "all", label: "All" },
  { view: "favorites", label: "Favorites" },
  { view: "recent", label: "Recent" },
] as const;

const TYPES = [
  { type: "one_shot", label: "One-shots" },
  { type: "loop", label: "Loops" },
] as const;

/** Which sounds the small window looks through, and whether it shows only one-shots or loops. */
export function SmallFilters({ filters, onChange }: Props) {
  return (
    <div className="flex flex-wrap justify-between gap-1 text-sm">
      <Group title="Show">
        {PLACES.map(({ view, label }) => (
          <Toggle
            key={view}
            label={label}
            on={filters.place.view === view}
            onClick={() => {
              onChange({ place: { view } });
            }}
          />
        ))}
      </Group>
      <Group title="Length">
        {TYPES.map(({ type, label }) => (
          <Toggle
            key={type}
            label={label}
            on={filters.type === type}
            onClick={() => {
              onChange({ type: filters.type === type ? "" : type });
            }}
          />
        ))}
      </Group>
      {!isRanked(filters) && (
        <Group title="Order">
          <SortChoice filters={filters} onChange={onChange} />
        </Group>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title}>
      <h2 className="mb-1 text-xs text-dim">{title}</h2>
      <div className="flex gap-1">{children}</div>
    </div>
  );
}

function Toggle({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      aria-pressed={on}
      onClick={onClick}
      className={`h-8 rounded-lg px-2.5 ${
        on ? "bg-ink font-semibold text-window" : "bg-raised hover:bg-selected"
      }`}
    >
      {label}
    </button>
  );
}
