import { useEffect, useState } from "react";

/** How sounds are played and dragged, in both windows. */
export interface Playback {
  /** From 0 to 100. */
  volume: number;
  repeatLoops: boolean;
  /** Whether loops are played and dragged in the project's BPM and key. */
  matchLoops: boolean;
}

const VOLUME = "preview volume";
const REPEAT = "repeat loops";
const MATCH = "match loops";

/** These settings are still there after a restart. */
export function usePlayback(): [Playback, (changes: Partial<Playback>) => void] {
  const [playback, setPlayback] = useState(load);

  useEffect(() => {
    // Only fires for changes made in another window of the app.
    const listener = () => {
      setPlayback(load());
    };
    window.addEventListener("storage", listener);
    return () => {
      window.removeEventListener("storage", listener);
    };
  }, []);

  const change = (changes: Partial<Playback>) => {
    const changed = { ...playback, ...changes };
    localStorage.setItem(VOLUME, String(changed.volume));
    localStorage.setItem(REPEAT, String(changed.repeatLoops));
    localStorage.setItem(MATCH, String(changed.matchLoops));
    setPlayback(changed);
  };
  return [playback, change];
}

function load(): Playback {
  return {
    volume: Number(localStorage.getItem(VOLUME) ?? 100),
    repeatLoops: localStorage.getItem(REPEAT) !== "false",
    matchLoops: localStorage.getItem(MATCH) !== "false",
  };
}
