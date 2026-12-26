import type { KitPiece, Sample } from "../api/client";

export type Slot = KitPiece["slot"];

/** A piece whose place is not empty. */
export interface FilledPiece {
  slot: Slot;
  sample: Sample;
}

/** Whether a kit can be built around this sound, by the same rules as in backend/app/search/kits.py. */
export function goesInKit({ category, sub_category, sample_type, is_missing }: Sample): boolean {
  if (sample_type === "loop" || is_missing) return false;
  return (
    category === "Bass" ||
    (category === "Drums" && ["Kick", "Snare", "Clap", "Hi-Hat"].includes(sub_category ?? ""))
  );
}

export function filled(pieces: KitPiece[]): FilledPiece[] {
  return pieces.flatMap(({ slot, sample }) => (sample ? [{ slot, sample }] : []));
}
