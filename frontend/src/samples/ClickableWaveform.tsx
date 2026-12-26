import { Waveform } from "./Waveform";

interface Props {
  sampleId: number;
  color: string;
  /** Left out while the sound does not play. */
  progress?: (() => number | null) | undefined;
  /** Called with the clicked place, from 0 (the start of the sound) to 1. */
  onPlayFrom: (position: number) => void;
}

/** Fills its parent, which has to be positioned. */
export function ClickableWaveform({ sampleId, color, progress, onPlayFrom }: Props) {
  return (
    <div
      data-testid={`waveform ${String(sampleId)}`}
      className="absolute inset-0 cursor-pointer"
      onMouseDown={(event) => {
        // The row behind it would play the sound from the start.
        event.stopPropagation();
        const { left, width } = event.currentTarget.getBoundingClientRect();
        onPlayFrom((event.clientX - left) / width);
      }}
    >
      <Waveform sampleId={sampleId} color={color} progress={progress} />
    </div>
  );
}
