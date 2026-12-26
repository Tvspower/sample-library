import type { Filters, Sort } from "./filters";
import { Choice } from "./FilterSentence";

interface Props {
  filters: Filters;
  onChange: (changes: Partial<Filters>) => void;
}

/** The order of the list. Shuffling again gives another order. */
export function SortChoice({ filters, onChange }: Props) {
  const { sort, place } = filters;
  const shuffle = () => {
    onChange({ sort: "random", seed: Math.floor(Math.random() * 2 ** 31) });
  };
  return (
    <>
      <Choice
        label="Sort"
        value={sort}
        onPick={(picked) => {
          if (picked === "random") shuffle();
          else onChange({ sort: picked as Sort });
        }}
      >
        <option value="">{place.view === "recent" ? "last used first" : "by name"}</option>
        <option value="newest">newest first</option>
        <option value="bpm">by BPM</option>
        <option value="random">shuffled</option>
      </Choice>
      {sort === "random" && (
        <button onClick={shuffle} className="h-8 rounded-lg bg-raised px-2.5 hover:bg-selected">
          Shuffle again
        </button>
      )}
    </>
  );
}
