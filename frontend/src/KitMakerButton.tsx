import { KINDS } from "./samples/kinds";

interface Props {
  open: boolean;
  onClick: () => void;
}

/** A small beat on a drum machine: the kind of sound on each pad, or none. */
const PADS = [
  ["Drums", null, "Synth", null],
  [null, "Vocals", null, "Bass"],
  ["Drums", null, null, "FX"],
];

export function KitMakerButton({ open, onClick }: Props) {
  return (
    <button
      aria-pressed={open}
      onClick={onClick}
      // A low window needs the room for the kinds of sound.
      className={`flex h-24 items-center justify-between rounded-xl px-4 text-lg font-bold hover:bg-selected [@media(height<35rem)]:h-13 ${open ? "bg-selected" : "bg-raised"}`}
    >
      Kit maker
      <svg viewBox="0 0 93 69" className="h-2/3" aria-hidden>
        {PADS.flatMap((row, y) =>
          row.map((name, x) => (
            <rect
              key={`${String(x)}/${String(y)}`}
              x={x * 24}
              y={y * 24}
              width="21"
              height="21"
              rx="5.5"
              fill={KINDS.find((kind) => kind.name === name)?.color ?? "#ffffff1c"}
            />
          )),
        )}
      </svg>
    </button>
  );
}
