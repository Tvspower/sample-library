import { isTauri } from "@tauri-apps/api/core";
import type { Sample } from "../api/client";
import { shownName } from "./shownName";

interface Props {
  samples: Sample[];
  small: boolean;
  /** Some would be changed to fit the project if they were dragged alone. */
  ownTempo: boolean;
  onDrag: () => void;
  onFavorite: (favorite: boolean) => void;
  /** Opens or closes the tags or the collections. */
  onPanel: (panel: "tags" | "collect") => void;
  onClear: () => void;
}

const ACTION = "h-8 rounded-lg bg-raised px-3 whitespace-nowrap text-ink hover:bg-selected";

// More names than fit in the widest window.
const NAMES_SHOWN = 20;

/** The sounds that are selected together, at the bottom of the window. */
export function PickedBar({
  samples,
  small,
  ownTempo,
  onDrag,
  onFavorite,
  onPanel,
  onClear,
}: Props) {
  const onDisk = samples.filter((sample) => !sample.is_missing);
  const areFavorites = samples.every((sample) => sample.is_favorite);
  return (
    <footer
      aria-label="Selected sounds"
      className={`flex shrink-0 items-center bg-bar ${small ? "gap-3 px-3.5 py-3" : "gap-4 px-5 py-3.5"}`}
    >
      <div className="min-w-0 flex-1 text-sm text-soft">
        <h2 className={`font-bold text-ink ${small ? "text-base" : "text-xl"}`}>
          {countOf(samples)} selected
        </h2>
        {/* On the line of the names, so that the bar does not grow and cover the last rows. */}
        <p className="truncate">
          {ownTempo && (
            <span className="text-ink">
              {small
                ? "Loops keep their own BPM"
                : "Loops dragged together keep their own BPM and key"}
              {" · "}
            </span>
          )}
          {samples
            .slice(0, NAMES_SHOWN)
            .map(({ filename }) => shownName(filename))
            .join(", ")}
        </p>
        <div className="mt-1.5 flex gap-1.5">
          <button
            onClick={() => {
              onFavorite(!areFavorites);
            }}
            className={ACTION}
          >
            {areFavorites ? "Unfavorite" : "Favorite"}
          </button>
          {!small && (
            <>
              <button
                onClick={() => {
                  onPanel("tags");
                }}
                className={ACTION}
              >
                Edit tags
              </button>
              <button
                onClick={() => {
                  onPanel("collect");
                }}
                className={ACTION}
              >
                Collect
              </button>
            </>
          )}
          <button onClick={onClear} className={ACTION}>
            {small ? "Clear" : "Clear selection"}
          </button>
        </div>
      </div>
      {isTauri() && onDisk.length > 0 && (
        <div
          draggable
          onDragStart={(event) => {
            event.preventDefault();
            onDrag();
          }}
          className={`flex shrink-0 cursor-grab items-center bg-ink font-bold text-window ${
            small ? "h-11 rounded-lg px-3.5" : "h-14 rounded-xl px-5"
          }`}
        >
          Drag {countOf(onDisk)}
        </div>
      )}
    </footer>
  );
}

function countOf(samples: Sample[]): string {
  return samples.length === 1 ? "1 sound" : `${samples.length.toLocaleString("en")} sounds`;
}
