import { isTauri } from "@tauri-apps/api/core";
import type { Sample } from "../api/client";
import { ClickableWaveform } from "./ClickableWaveform";
import { kindColor } from "./kinds";
import { PlayButton } from "./PlayButton";
import type { Player } from "./usePlayer";

interface Props {
  sample: Sample;
  projectBpm: number | null;
  player: Player;
  onDrag: () => void;
  onFindSimilar: () => void;
  pickingKind: boolean;
  /** Opens or closes the menu of kinds. */
  onPickKind: () => void;
}

/** The selected sound, at the bottom of the small window. */
export function SmallPlayerBar({
  sample,
  projectBpm,
  player,
  onDrag,
  onFindSimilar,
  pickingKind,
  onPickKind,
}: Props) {
  const color = kindColor(sample.category);
  const kind = sample.sub_category ?? sample.category;
  let state: string | null = null;
  if (sample.sample_type === "loop" && projectBpm !== null) {
    state = sample.bpm ? `At ${String(projectBpm)} BPM` : "BPM unknown";
  }
  if (player.failed) state = sample.is_online ? "Could not be downloaded." : "Could not be played.";
  if (sample.is_missing) state = "The file is missing. The full window can look for it.";

  return (
    <footer
      aria-label="Selected sound"
      className="flex shrink-0 flex-col gap-2.5 bg-bar px-3.5 py-3"
    >
      {!sample.is_missing && (
        <div className="relative h-9">
          <ClickableWaveform
            key={sample.id}
            sampleId={sample.id}
            color={color}
            progress={player.progress}
            onPlayFrom={(position) => {
              player.play(sample, position);
            }}
          />
        </div>
      )}
      <div className="flex items-center gap-3">
        {!sample.is_missing && <PlayButton sample={sample} player={player} className="size-11" />}
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{sample.filename}</h2>
          <div className="mt-0.5 flex items-center gap-2 text-xs">
            {!sample.is_missing && (
              <>
                <button
                  aria-label={`Kind: ${kind ?? "unknown"}. Change it`}
                  aria-expanded={pickingKind}
                  onClick={onPickKind}
                  className="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 font-semibold text-window hover:brightness-110"
                  style={{ backgroundColor: color }}
                >
                  {kind ? `${kind}${sample.category_unsure ? "?" : ""}` : "Set kind"}
                  <span aria-hidden>{pickingKind ? "▾" : "▴"}</span>
                </button>
                <button
                  onClick={onFindSimilar}
                  className="h-6 shrink-0 rounded-md bg-raised px-2 hover:bg-selected"
                >
                  Find similar
                </button>
              </>
            )}
            {state && (
              <p className={`truncate ${player.failed ? "text-red-400" : "text-soft"}`}>{state}</p>
            )}
          </div>
        </div>
        {isTauri() && !sample.is_missing && (
          <div
            draggable
            onDragStart={(event) => {
              event.preventDefault();
              onDrag();
            }}
            className="flex h-11 shrink-0 cursor-grab items-center rounded-lg px-3.5 font-bold text-window"
            style={{ backgroundColor: color }}
          >
            Drag
          </div>
        )}
      </div>
    </footer>
  );
}
