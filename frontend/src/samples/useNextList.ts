import { useEffect, useEffectEvent, useState } from "react";
import { fetchSamples, type SamplePage } from "../api/client";
import { smoothly } from "../smoothly";
import { type Filters, toQuery } from "./filters";
import { PAGE_SIZE } from "./useSamplePages";

/** The start of a list that was loaded before the list was shown. */
export interface FirstPage {
  page: SamplePage;
  version: number | string;
}

interface List {
  key: string;
  filters: Filters;
  query: string;
  first: FirstPage | null;
}

/**
 * Which list to show. After a change of the filters, that is the old one until the new one has
 * its first sounds, so that the screen is never empty in between.
 */
export function useNextList(
  key: string,
  filters: Filters,
  version: number | string,
  visible: boolean,
) {
  const query = toQuery(filters);
  const wanted = { key, filters, query, first: null };
  const [shown, setShown] = useState<List | null>(null);
  if (!visible && shown) setShown(null);
  if (visible && !shown) setShown(wanted);
  const shownKey = shown?.key;
  const latest = useEffectEvent(() => ({ filters, version }));

  useEffect(() => {
    if (shownKey === undefined || shownKey === key) return;
    const request = new AbortController();
    const asked = latest();
    const show = (first: FirstPage | null) => {
      if (request.signal.aborted) return;
      smoothly("sounds", () => {
        setShown({ key, filters: asked.filters, query, first });
      });
    };
    fetchSamples(query, PAGE_SIZE, 0, request.signal)
      .then((page) => {
        show({ page, version: asked.version });
      })
      .catch(() => {
        // The list asks again, and says what is wrong.
        show(null);
      });
    return () => {
      request.abort();
    };
  }, [shownKey, key, query]);

  return { list: shown ?? wanted, isLoading: visible && shownKey !== key };
}
