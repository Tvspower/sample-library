import { useEffect, useEffectEvent, useState } from "react";
import { fetchSamples, type SamplePage } from "../api/client";
import { smoothly } from "../smoothly";
import { PAGE_SIZE } from "./useSamplePages";

/** The start of a list that was loaded before the list was shown. */
export interface FirstPage {
  page: SamplePage;
  version: number | string;
}

interface List {
  key: string;
  filters: string;
  first: FirstPage | null;
}

/**
 * Which list to show. After a change of the filters, that is the old one until the new one has
 * its first sounds, so that the screen is never empty in between.
 */
export function useNextList(
  key: string,
  filters: string,
  version: number | string,
  visible: boolean,
) {
  const [shown, setShown] = useState<List | null>(null);
  if (!visible && shown) setShown(null);
  if (visible && !shown) setShown({ key, filters, first: null });
  const shownKey = shown?.key;
  const currentVersion = useEffectEvent(() => version);

  useEffect(() => {
    if (shownKey === undefined || shownKey === key) return;
    const request = new AbortController();
    const asked = currentVersion();
    const show = (first: FirstPage | null) => {
      if (request.signal.aborted) return;
      smoothly("sounds", () => {
        setShown({ key, filters, first });
      });
    };
    fetchSamples(filters, PAGE_SIZE, 0, request.signal)
      .then((page) => {
        show({ page, version: asked });
      })
      .catch(() => {
        // The list asks again, and says what is wrong.
        show(null);
      });
    return () => {
      request.abort();
    };
  }, [shownKey, key, filters]);

  return { list: shown ?? { key, filters, first: null }, isLoading: visible && shownKey !== key };
}
