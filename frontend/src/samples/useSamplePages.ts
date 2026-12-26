import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { FirstPage } from "./useNextList";
import { errorMessage, fetchSamples, type Sample, type SamplePage } from "../api/client";

export const PAGE_SIZE = 100;

interface Place {
  /** The places in the list that must be found again after new sounds came in. */
  keep: () => number[];
  /** Where those sounds are now, or null for a sound that is no longer in the list. */
  onMoved: (moved: ReadonlyMap<number, number | null>) => void;
}

/**
 * Loads the sounds that pass the filters, one page at a time as the list scrolls.
 * A new version loads them again, and the old ones stay in place until then.
 */
export function useSamplePages(
  filters: string,
  version: number | string,
  first: FirstPage | null,
  place: Place,
) {
  const [total, setTotal] = useState(first?.page.total ?? null);
  const [notCompared, setNotCompared] = useState(first?.page.not_analyzed ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [pages, setPages] = useState<ReadonlyMap<number, Sample[]>>(
    () => new Map(first ? [[0, first.page.items]] : []),
  );
  const [hasFirst] = useState(first !== null);
  const requested = useRef(new Set<number>());
  const lifetime = useRef<AbortController | null>(null);
  const loadedVersion = useRef(first?.version ?? version);
  // How often the pages were replaced. The visible ones are then asked for again.
  const [refreshes, setRefreshes] = useState(0);

  const loadPage = useCallback(
    (page: number) => {
      const signal = lifetime.current?.signal;
      if (!signal || requested.current.has(page)) return;
      requested.current.add(page);
      fetchSamples(filters, PAGE_SIZE, page * PAGE_SIZE, signal)
        .then((result) => {
          if (signal.aborted) return;
          setError(null);
          setTotal(result.total);
          setNotCompared(result.not_analyzed ?? 0);
          setPages((loaded) => new Map(loaded).set(page, result.items));
        })
        .catch((reason: unknown) => {
          if (signal.aborted) return;
          requested.current.delete(page);
          setError(errorMessage(reason));
        });
    },
    [filters],
  );

  useEffect(() => {
    const requestedPages = requested.current;
    lifetime.current = new AbortController();
    if (hasFirst) requestedPages.add(0);
    else loadPage(0);
    return () => {
      lifetime.current?.abort();
      requestedPages.clear();
    };
  }, [loadPage, hasFirst]);

  const sampleAt = (index: number): Sample | undefined =>
    pages.get(Math.floor(index / PAGE_SIZE))?.[index % PAGE_SIZE];

  const refresh = useEffectEvent(async (signal: AbortSignal) => {
    const kept = place.keep().flatMap((index) => {
      const sample = sampleAt(index);
      return sample ? [{ index, id: sample.id }] : [];
    });
    const fresh = new Map<number, SamplePage>();
    const load = async (page: number) => {
      const result =
        fresh.get(page) ?? (await fetchSamples(filters, PAGE_SIZE, page * PAGE_SIZE, signal));
      fresh.set(page, result);
      return result;
    };

    const start = await load(Math.floor((kept[0]?.index ?? 0) / PAGE_SIZE));
    const lastPage = Math.max(Math.ceil(start.total / PAGE_SIZE) - 1, 0);
    // A sound moves by at most as many places as sounds came or went.
    const reach = Math.ceil(Math.abs(start.total - (total ?? 0)) / PAGE_SIZE) + 1;
    const moved = new Map<number, number | null>();
    for (const { index, id } of kept) {
      const old = Math.floor(index / PAGE_SIZE);
      moved.set(index, null);
      for (const page of pagesAround(old, reach, lastPage)) {
        const position = (await load(page)).items.findIndex((item) => item.id === id);
        if (position === -1) continue;
        moved.set(index, page * PAGE_SIZE + position);
        break;
      }
    }

    if (signal.aborted) return;
    // Replaced in one go, because old and new pages do not fit together.
    lifetime.current?.abort();
    lifetime.current = new AbortController();
    requested.current.clear();
    for (const page of fresh.keys()) requested.current.add(page);
    setError(null);
    setTotal(start.total);
    setNotCompared(start.not_analyzed ?? 0);
    setPages(new Map([...fresh].map(([page, { items }]) => [page, items])));
    setRefreshes((count) => count + 1);
    place.onMoved(moved);
  });

  useEffect(() => {
    if (loadedVersion.current === version) return;
    const controller = new AbortController();
    refresh(controller.signal)
      .then(() => {
        if (!controller.signal.aborted) loadedVersion.current = version;
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      controller.abort();
    };
  }, [version]);

  const loadRange = useCallback(
    (first: number, last: number) => {
      for (let page = Math.floor(first / PAGE_SIZE); page <= Math.floor(last / PAGE_SIZE); page++) {
        loadPage(page);
      }
    },
    [loadPage],
  );

  /** Show the new values of sounds in their places, even if the filters no longer fit them. */
  const replace = useCallback((...changed: Sample[]) => {
    const byId = new Map(changed.map((item) => [item.id, item]));
    setPages((loaded) => {
      const swap = (item: Sample) => byId.get(item.id) ?? item;
      return new Map([...loaded].map(([page, items]) => [page, items.map(swap)]));
    });
  }, []);

  return { total, notCompared, error, refreshes, sampleAt, loadRange, replace };
}

/** This page first, then the ones next to it, and so on. */
function pagesAround(page: number, reach: number, last: number): number[] {
  const around = [page];
  for (let distance = 1; distance <= reach; distance++)
    around.push(page + distance, page - distance);
  return around.filter((item) => item >= 0 && item <= last);
}
