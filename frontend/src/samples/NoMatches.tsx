import { useEffect, useState } from "react";
import { fetchSamples } from "../api/client";
import { type Filters, filtersInUse, toQuery } from "./filters";

interface Suggestion {
  label: string;
  rest: Filters;
  count: number;
}

interface Props {
  filters: Filters;
  onChange: (filters: Filters) => void;
}

const EMPTY = {
  all: null,
  missing: null,
  here: "None of your sounds are on this computer yet. Add a folder in Settings, or drag an online sound into your project.",
  favorites: "No favorites yet. Click the heart next to a sound to keep it here.",
  recent: "Nothing used yet. Drag a sound into your project, and it shows up here.",
  collections: "Nothing here yet. Select a sound and press Collect to add it.",
};

/** Says which filter to remove to see sounds again. */
export function NoMatches({ filters, onChange }: Props) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);

  useEffect(() => {
    const request = new AbortController();
    const count = async ({ label, rest }: { label: string; rest: Filters }) => {
      const { total } = await fetchSamples(toQuery(rest), 1, 0, request.signal);
      return { label, rest, count: total };
    };
    Promise.all(filtersInUse(filters).map(count))
      .then(setSuggestions)
      .catch(() => {
        // Without suggestions, "Clear all" still helps.
        if (!request.signal.aborted) setSuggestions([]);
      });
    return () => {
      request.abort();
    };
  }, [filters]);

  if (filtersInUse(filters).length === 0) {
    return <p className="px-5 py-10 text-soft">{EMPTY[filters.place.view]}</p>;
  }
  return (
    <div className="px-5 py-10">
      <h2 className="text-xl font-bold">No sound matches all of this</h2>
      {suggestions.some(({ count }) => count > 0) && (
        <p className="mt-1 text-soft">Take one filter away to see more.</p>
      )}
      <ul className="mt-4 flex flex-col items-start gap-2">
        {suggestions
          .filter(({ count }) => count > 0)
          .map(({ label, rest, count }) => (
            <li key={label}>
              <button
                onClick={() => {
                  onChange(rest);
                }}
                className="rounded-xl bg-raised px-4 py-2 text-left hover:bg-selected"
              >
                <span className="font-semibold">{label}</span>{" "}
                <span className="text-soft">
                  Remove, and see {count === 1 ? "1 sound" : `${count.toLocaleString("en")} sounds`}
                </span>
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}
