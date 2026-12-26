import type { KitPiece, Sample } from "../api/client";

export type Slot = KitPiece["slot"];
export const SLOTS: Slot[] = ["Kick", "Snare", "Hi-Hat", "Bass"];

/** A piece whose place is not empty. */
export interface FilledPiece {
  slot: Slot;
  sample: Sample;
}

/** The place of a sound in a kit, by the same rules as in backend/app/search/kits.py. */
function slotOf({ category, sub_category, sample_type }: Sample): Slot | null {
  if (sample_type === "loop") return null;
  if (category === "Bass") return "Bass";
  if (category !== "Drums") return null;
  if (sub_category === "Clap") return "Snare";
  return SLOTS.find((slot) => slot === sub_category) ?? null;
}

/** Whether a kit can be built around this sound. */
export function goesInKit(sample: Sample): boolean {
  return !sample.is_missing && slotOf(sample) !== null;
}

/** These sounds as a kit, or null if one has no place in it. */
export function kitOf(samples: Sample[]): KitPiece[] | null {
  const pieces = SLOTS.map((slot) => ({
    slot,
    sample: samples.find((sample) => slotOf(sample) === slot) ?? null,
  }));
  const used = filled(pieces).length;
  return used > 0 && used === samples.length ? pieces : null;
}

export function filled(pieces: KitPiece[]): FilledPiece[] {
  return pieces.flatMap(({ slot, sample }) => (sample ? [{ slot, sample }] : []));
}
