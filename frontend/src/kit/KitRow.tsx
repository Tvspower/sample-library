import { isTauri } from "@tauri-apps/api/core";
import { useRef } from "react";
import type { Sample } from "../api/client";
import { ClickableWaveform } from "../samples/ClickableWaveform";
import { kindColor } from "../samples/kinds";
import { shownName } from "../samples/shownName";
import { formatDuration } from "../samples/timeScale";
import type { Slot } from "./slots";
import { useHitLight } from "./useHitLight";

interface Props {
  slot: Slot;
  sample: Sample | null;
  kept: boolean;
  /** Left out while the sound does not play by itself. */
  progress: (() => number) | undefined;
  /** Seconds since the beat hit this piece. Left out while no beat plays. */
  sinceHit: (() => number | null) | undefined;
  /** In milliseconds, before a new sound slides in. */
  slideDelay: number;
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

export function KitRow({
  slot,
  sample,
  kept,
  progress,
  sinceHit,
  slideDelay,
  onPlay,
  onDrag,
  onKeep,
  onSwap,
}: Props) {
  const light = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  useHitLight(light, label, slot, sinceHit);
  const inBeat = () => {
    const since = sinceHit?.() ?? null;
    if (since === null || !sample) return null;
    const position = (since * 1000) / sample.duration_ms;
    return position < 1 ? position : null;
  };
  const color = kindColor(slot === "Bass" ? "Bass" : "Drums");
  return (
    <li
      aria-label={slot}
      className="relative flex items-center gap-4 rounded-xl bg-sidebar px-4 py-3"
    >
      <div
        ref={light}
        className="pointer-events-none absolute inset-0 rounded-xl opacity-0"
        style={{ backgroundColor: color }}
      />
      <span
        ref={label}
        className="relative w-18 shrink-0 rounded-md px-2.5 py-1 text-sm font-semibold text-window"
        style={{ backgroundColor: color }}
      >
        {slot}
      </span>
      {sample ? (
        <>
          <div
            // A new sound slides in.
            key={sample.id}
            draggable={isTauri()}
            onMouseDown={() => {
              onPlay();
            }}
            onDragStart={(event) => {
              // The browser's own drag cannot carry a real file.
              event.preventDefault();
              onDrag();
            }}
            className="motion-safe:animate-slide relative flex min-w-0 flex-1 cursor-pointer items-center gap-4"
            style={{ animationDelay: `${String(slideDelay)}ms` }}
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
                sampleId={sample.id}
                color={color}
                progress={progress ?? (sinceHit && inBeat)}
                onPlayFrom={onPlay}
              />
            </div>
          </div>
          <div className="relative flex shrink-0 gap-1.5">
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
