import type { Sample } from "../api/client";
import { kindColor } from "./kinds";
import type { Player } from "./usePlayer";

interface Props {
  sample: Sample;
  player: Player;
  /** Sets the size. */
  className: string;
}

export function PlayButton({ sample, player, className }: Props) {
  return (
    <button
      aria-label={player.playing ? "Stop" : "Play"}
      onClick={() => {
        if (player.playing) player.stop();
        else player.play(sample);
      }}
      className={`grid shrink-0 place-items-center rounded-full text-window ${className}`}
      style={{ backgroundColor: kindColor(sample.category) }}
    >
      <PlayIcon playing={player.playing} />
    </button>
  );
}

export function PlayIcon({ playing }: { playing: boolean }) {
  return (
    <svg viewBox="0 0 18 18" className="size-4.5" fill="currentColor" aria-hidden>
      <path d={playing ? "M4 3h3.6v12H4zM10.4 3H14v12h-3.6z" : "M5 2.5v13l11-6.5z"} />
    </svg>
  );
}
