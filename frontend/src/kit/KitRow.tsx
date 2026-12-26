import { isTauri } from "@tauri-apps/api/core";
import type { Sample } from "../api/client";
import { ClickableWaveform } from "../samples/ClickableWaveform";
import { kindColor } from "../samples/kinds";
import { shownName } from "../samples/shownName";
import { formatDuration } from "../samples/timeScale";
import type { Slot } from "./slots";

interface Props {
  slot: Slot;
  sample: Sample | null;
  kept: boolean;
  /** Left out when another sound was played last. */
  progress: (() => number) | undefined;
  onPlay: (position?: number) => void;
  onDrag: () => void;
  onKeep: () => void;
  onSwap: () => void;
}

const BUTTON = "h-9 w-18 rounded-lg";
const MISSING: Record<Slot, string> = {
  Kick: "No kicks found in your library.",
  Snare: "No snares or claps found in your library.",
  "Hi-Hat": "No hi-hats found in your library.",
  Bass: "No single bass sounds found in your library.",
};

export function KitRow({ slot, sample, kept, progress, onPlay, onDrag, onKeep, onSwap }: Props) {
  const color = kindColor(slot === "Bass" ? "Bass" : "Drums");
  return (
    <li aria-label={slot} className="flex items-center gap-4 rounded-xl bg-sidebar px-4 py-3">
      <span
        className="w-18 shrink-0 rounded-md px-2.5 py-1 text-sm font-semibold text-window"
        style={{ backgroundColor: color }}
      >
        {slot}
      </span>
      {sample ? (
        <>
          <div
            draggable={isTauri()}
            onMouseDown={() => {
              onPlay();
            }}
            onDragStart={(event) => {
              // The browser's own drag cannot carry a real file.
              event.preventDefault();
              onDrag();
            }}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-4"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold" title={sample.filepath ?? sample.filename}>
                {shownName(sample.filename)}
              </p>
              <p className="truncate text-sm text-dim">
                {formatDuration(sample.duration_ms)}
                {sample.key && ` · ${sample.key}`}
              </p>
            </div>
            <div className="relative h-10 min-w-0 flex-1 max-[900px]:hidden">
              <ClickableWaveform
                key={sample.id}
                sampleId={sample.id}
                color={color}
                progress={progress}
                onPlayFrom={onPlay}
              />
            </div>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <button
              aria-pressed={kept}
              title="Stays when you press New kit"
              onClick={onKeep}
              className={`${BUTTON} ${
                kept ? "bg-ink font-semibold text-window" : "bg-raised hover:bg-selected"
              }`}
            >
              {kept ? "Kept" : "Keep"}
            </button>
            <button onClick={onSwap} className={`${BUTTON} bg-raised hover:bg-selected`}>
              Swap
            </button>
          </div>
        </>
      ) : (
        <p className="py-3 text-soft">{MISSING[slot]}</p>
      )}
    </li>
  );
}
