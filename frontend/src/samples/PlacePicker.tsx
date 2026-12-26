import { EXTRA } from "../Mock";
import type { Place } from "./filters";

interface Props {
  view: Place["view"];
  /** Some sounds are only online. */
  hasOnline: boolean;
  onPick: (view: Place["view"]) => void;
}

const VIEWS = [
  { view: "all", label: "All sounds" },
  { view: "here", label: "On my PC" },
  { view: "favorites", label: "Favorites" },
  { view: "folders", label: "Folders" },
  { view: "collections", label: "Collections" },
  { view: "recent", label: "Recently used" },
] as const;

/** Chooses between the whole library, the favorites, a folder, the collections and the recently used sounds. */
export function PlacePicker({ view, hasOnline, onPick }: Props) {
  return (
    <div role="group" aria-label="Sounds to look through" className="flex flex-wrap gap-1.5">
      {VIEWS.filter((option) => option.view !== "here" || hasOnline || view === "here").map(
        (option) => (
          <button
            key={option.view}
            aria-pressed={option.view === view}
            onClick={() => {
              onPick(option.view);
            }}
            className={`h-11.5 rounded-lg px-3 whitespace-nowrap ${
              option.view === view
                ? "bg-ink font-semibold text-window"
                : EXTRA ? "text-soft hover:bg-raised" : "bg-raised hover:bg-selected"
            }`}
          >
            {option.label}
          </button>
        ),
      )}
    </div>
  );
}
