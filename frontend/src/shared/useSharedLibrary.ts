import { useCallback, useEffect, useState } from "react";
import {
  errorMessage,
  fetchSharedLibrary,
  type SharedLibraryStatus,
  turnSharedLibrary,
} from "../api/client";

const POLL_MS = 500;
const WORKING = ["downloading", "adding", "removing"];

export interface SharedLibrary {
  /** Null until the backend has answered once. */
  status: SharedLibraryStatus | null;
  problem: string | null;
  turn: (on: boolean) => Promise<void>;
}

/** Whether Klank's shared library is turned on, and how far that is. */
export function useSharedLibrary(): SharedLibrary {
  const [status, setStatus] = useState<SharedLibraryStatus | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const working = status === null || WORKING.includes(status.state);

  const update = useCallback(async (request: Promise<SharedLibraryStatus>) => {
    try {
      setStatus(await request);
      setProblem(null);
    } catch (reason) {
      setProblem(errorMessage(reason));
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void update(fetchSharedLibrary()), 0);
    const timer = working
      ? setInterval(() => void update(fetchSharedLibrary()), POLL_MS)
      : undefined;
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [working, update]);

  const turn = useCallback((on: boolean) => update(turnSharedLibrary(on)), [update]);
  return { status, problem: problem ?? status?.error ?? null, turn };
}

/** Says what is happening now, or null when nothing is. */
export function describeProgress(status: SharedLibraryStatus | null): string | null {
  if (status?.state === "downloading") return "Downloading the list of Klank’s free library…";
  if (status?.state === "removing") return "Taking Klank’s free library out…";
  if (status?.state !== "adding") return null;
  const [done, total] = [status.done, status.total].map((count) => count.toLocaleString("en"));
  return `Adding Klank’s free library: ${done ?? ""} of ${total ?? ""} sounds`;
}
