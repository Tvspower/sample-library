import type { Sample } from "../api/client";
import { ClickableWaveform } from "./ClickableWaveform";
import { FavoriteButton } from "./FavoriteButton";
import { kindColor, untaggedLabel } from "./kinds";
import { OnlineMark } from "./OnlineMark";
import { formatBpm, type RowProps } from "./SampleRow";
import { shownName } from "./shownName";
import { formatDuration, percent, timePosition } from "./timeScale";

/** A sound in the small window, on two lines. */
export function SmallRow({ sample, selected, progress, onSelect, onPress, onFavorite }: RowProps) {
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
      className={`grid h-full select-none grid-cols-[minmax(0,1fr)_5.25rem_1.75rem] items-center gap-2.5 border-b border-line pr-2 pl-3.5 ${
        selected ? "bg-selected" : "hover:bg-raised"
      } ${sample.is_missing ? "opacity-50" : ""}`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <p className="truncate font-semibold" title={sample.filepath ?? sample.filename}>
            {shownName(sample.filename)}
          </p>
          {sample.is_online && <OnlineMark />}
        </div>
        <p className="mt-0.5 flex items-center gap-2 text-xs text-soft">
          {sample.category && (
            <span
              className="shrink-0 rounded-md px-1.5 py-px font-semibold text-window"
              style={{ backgroundColor: color }}
            >
              {sample.sub_category ?? sample.category}
              {sample.category_unsure && "?"}
            </span>
          )}
          <span className="truncate">{facts(sample)}</span>
        </p>
      </div>
      {sample.is_missing ? (
        <span />
      ) : (
        <div className="relative h-7" style={{ width: percent(timePosition(sample.duration_ms)) }}>
          <ClickableWaveform
            sampleId={sample.id}
            color={color}
            progress={progress}
            onPlayFrom={onSelect}
          />
        </div>
      )}
      <FavoriteButton sample={sample} selected={selected} onClick={onFavorite} />
    </div>
  );
}

/** Such as "10.43 s · 92 BPM · Am", or "Waiting · 10.43 s" for a sound without a kind. */
function facts(sample: Sample): string {
  const facts = [sample.is_missing ? "File missing" : formatDuration(sample.duration_ms)];
  if (!sample.category) facts.unshift(untaggedLabel(sample));
  if (sample.bpm) facts.push(`${formatBpm(sample.bpm)}${sample.bpm_unsure ? "?" : ""} BPM`);
  if (sample.key) {
    const key = sample.key.replace(" minor", "m").replace(" major", "");
    facts.push(key + (sample.key_unsure ? "?" : ""));
  }
  return facts.join(" · ");
}
