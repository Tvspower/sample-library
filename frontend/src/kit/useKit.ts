import { useRef, useState } from "react";
import { errorMessage, fetchNewKit, type KitPiece, type Sample } from "../api/client";
import { filled, type Slot } from "./slots";

// Enough to see many other sounds before one comes back. The API takes up to 500.
const MOST_REMEMBERED = 400;

/** The kit on the screen. It is still there after looking at the list of sounds. */
export function useKit(projectKey: string) {
  /** Every kit so far. The last one is shown. */
  const [kits, setKits] = useState<KitPiece[][]>([]);
  const [kept, setKept] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const seen = useRef<number[]>([]);
  const busy = useRef(false);
  const pieces = kits.at(-1) ?? null;
  const samples = filled(pieces ?? []).map(({ sample }) => sample);

  /** Resolves to the new kit, or to null if there is none. */
  const pick = async (keep: number[]): Promise<KitPiece[] | null> => {
    if (busy.current) return null;
    busy.current = true;
    try {
      const picked = await fetchNewKit(keep, seen.current, projectKey);
      const ids = filled(picked).map(({ sample }) => sample.id);
      seen.current = [...new Set([...seen.current, ...ids])].slice(-MOST_REMEMBERED);
      setKits((before) => [...before, picked]);
      setError(null);
      return picked;
    } catch (reason: unknown) {
      setError(`The kit could not be made: ${errorMessage(reason)}`);
      return null;
    } finally {
      busy.current = false;
    }
  };

  return {
    pieces,
    kept,
    error,
    canGoBack: kits.length > 1,
    /** A kit around one sound, which is kept until the user says otherwise. */
    startFrom: ({ id }: Sample) => {
      setKept([id]);
      return pick([id]);
    },
    /** A saved kit. Back leads to the one before it. */
    open: (saved: KitPiece[]) => {
      setKept([]);
      setError(null);
      setKits((before) => [...before, saved]);
    },
    /** Another kit around the pieces that are kept. */
    renew: () => pick(samples.map(({ id }) => id).filter((id) => kept.includes(id))),
    /** Another sound in one place. */
    swap: async (slot: Slot): Promise<Sample | null> => {
      const others = filled(pieces ?? []).filter((piece) => piece.slot !== slot);
      const picked = await pick(others.map(({ sample }) => sample.id));
      return picked?.find((piece) => piece.slot === slot)?.sample ?? null;
    },
    goBack: () => {
      setKits((before) => before.slice(0, -1));
    },
    /** Shows what changed about a sound, also after going back. */
    update: (changed: Sample) => {
      setKits((before) =>
        before.map((kit) =>
          kit.map((piece) =>
            piece.sample?.id === changed.id ? { ...piece, sample: changed } : piece,
          ),
        ),
      );
    },
    toggleKept: (id: number) => {
      setKept((before) =>
        before.includes(id) ? before.filter((other) => other !== id) : [...before, id],
      );
    },
  };
}

export type KitState = ReturnType<typeof useKit>;
