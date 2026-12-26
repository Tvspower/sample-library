import type { PointerEvent } from "react";
import type { Sample } from "../api/client";
import { ClickableWaveform } from "./ClickableWaveform";
import { FavoriteButton } from "./FavoriteButton";
import { kindColor, untaggedLabel } from "./kinds";
import { OnlineMark } from "./OnlineMark";
import { shownName } from "./shownName";
import { percent, timePosition } from "./timeScale";

export interface RowProps {
  sample: Sample | undefined;
  selected: boolean;
  /** Left out when another sound is playing. */
  progress: (() => number) | undefined;
  /** Also plays the sound, from this position (0 to 1) or from its start. */
  onSelect: (position?: number) => void;
  /** The start of a click or a drag. */
  onPress: (event: PointerEvent) => void;
  onFavorite: () => void;
}

// In a narrow window the name needs the space more than the waveform.
export const COLUMNS =
  "grid grid-cols-[6.5rem_minmax(0,3fr)_minmax(0,2fr)_3rem_3.5rem_1.5rem] max-[900px]:grid-cols-[6.5rem_minmax(0,1fr)_3rem_3rem_3.5rem_1.5rem] items-center gap-3 px-5";

export function SampleRow({ sample, selected, progress, onSelect, onPress, onFavorite }: RowProps) {
  if (!sample) return <div className="h-full border-b border-line" />;
  const color = kindColor(sample.category);
  return (
    <div
      role="option"
      aria-selected={selected}
      onMouseDown={() => {
        onSelect();
      }}
      onPointerDown={onPress}
      className={`${COLUMNS} h-full select-none border-b border-line ${
        selected ? "bg-selected" : "hover:bg-raised"
      } ${sample.is_missing ? "opacity-50" : ""}`}
    >
      {sample.category ? (
        <span
          className="truncate rounded-md px-2.5 py-1 text-sm font-semibold text-window"
          style={{ backgroundColor: color }}
        >
          {sample.sub_category ?? sample.category}
          {sample.category_unsure && "?"}
        </span>
      ) : (
        <span className="truncate px-2.5 text-sm text-dim">{untaggedLabel(sample)}</span>
      )}
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-semibold" title={sample.filepath ?? sample.filename}>
          {shownName(sample.filename)}
        </span>
        {sample.is_online && <OnlineMark />}
      </div>
      {sample.is_missing ? (
        <span className="text-xs">File missing</span>
      ) : (
        <div className="relative h-8" style={{ width: percent(timePosition(sample.duration_ms)) }}>
          <ClickableWaveform
            sampleId={sample.id}
            color={color}
            progress={progress}
            onPlayFrom={onSelect}
          />
        </div>
      )}
      <span className="text-right text-sm text-soft tabular-nums">
        {formatBpm(sample.bpm)}
        {sample.bpm_unsure && "?"}
      </span>
      <span className="text-sm text-soft">
        {sample.key && shortKey(sample.key)}
        {sample.key_unsure && "?"}
      </span>
      <FavoriteButton sample={sample} selected={selected} onClick={onFavorite} />
    </div>
  );
}

export function formatBpm(bpm: number | null): string {
  return bpm === null ? "" : String(Math.round(bpm * 10) / 10);
}

function shortKey(key: string): string {
  return key.replace("minor", "min").replace("major", "maj");
}
