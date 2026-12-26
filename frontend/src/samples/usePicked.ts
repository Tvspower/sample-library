import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, fetchSamples, type Sample } from "../api/client";

// The backend takes no more at once.
export const MOST_PICKED = 500;

interface Options {
  filters: string;
  sampleAt: (index: number) => Sample | undefined;
  onProblem: (problem: string | null) => void;
}

const NONE: ReadonlyMap<number, Sample> = new Map();

/** The sounds that are picked together, by id. Empty while only one sound is selected. */
export function usePicked({ filters, sampleAt, onProblem }: Options) {
  const [picked, setPicked] = useState(NONE);
  /** Where the range started that Shift makes longer or shorter. */
  const anchor = useRef<number | null>(null);
  const loading = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      loading.current?.abort();
    },
    [],
  );

  const clearPicked = useCallback(() => {
    loading.current?.abort();
    anchor.current = null;
    setPicked(NONE);
  }, []);

  const tooMany = () => {
    onProblem(`You can select up to ${String(MOST_PICKED)} sounds at once.`);
  };

  /**
   * Adds a sound or takes it out. The sound that was selected alone stays in.
   * Returns whether any are left.
   */
  const toggle = (sample: Sample, alone: Sample | undefined): boolean => {
    onProblem(null);
    loading.current?.abort();
    anchor.current = null;
    const changed = new Map(picked);
    if (changed.size === 0 && alone) changed.set(alone.id, alone);
    if (!changed.delete(sample.id)) changed.set(sample.id, sample);
    if (changed.size > MOST_PICKED) tooMany();
    else setPicked(changed);
    return changed.size > 0;
  };

  /** Picks everything between two places in the list, instead of what was picked. */
  const pickRange = (from: number, to: number) => {
    onProblem(null);
    loading.current?.abort();
    anchor.current ??= from;
    const first = Math.min(anchor.current, to);
    const count = Math.max(anchor.current, to) - first + 1;
    if (count > MOST_PICKED) {
      tooMany();
      return;
    }
    const show = (samples: Sample[]) => {
      setPicked(new Map(samples.map((sample) => [sample.id, sample])));
    };
    const loaded = Array.from({ length: count }, (_, offset) => sampleAt(first + offset));
    if (loaded.every((sample) => sample !== undefined)) {
      show(loaded);
      return;
    }
    const request = new AbortController();
    loading.current = request;
    fetchSamples(filters, count, first, request.signal)
      .then(({ items }) => {
        if (!request.signal.aborted) show(items);
      })
      .catch((reason: unknown) => {
        if (!request.signal.aborted) onProblem(errorMessage(reason));
      });
  };

  const pickAll = (total: number) => {
    anchor.current = null;
    pickRange(0, total - 1);
  };

  /** Shows the new values of sounds that are picked. */
  const updatePicked = (changed: Sample[]) => {
    const byId = new Map(changed.map((sample) => [sample.id, sample]));
    setPicked(
      (current) => new Map([...current].map(([id, sample]) => [id, byId.get(id) ?? sample])),
    );
  };

  /** New sounds may have moved the start of the range. */
  const forgetAnchor = () => {
    anchor.current = null;
  };

  return { picked, toggle, pickRange, pickAll, clearPicked, updatePicked, forgetAnchor };
}
