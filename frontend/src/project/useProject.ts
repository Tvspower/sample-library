import { useEffect, useState } from "react";

/** The FL Studio project that the user is working on. */
export interface Project {
  /** As typed, so this may not be a number. */
  bpm: string;
  key: string;
}

const BPM = "project BPM";
const KEY = "project key";
// The tempos that FL Studio allows.
const SLOWEST = 10;
const FASTEST = 522;

/** The project's BPM and key, which are still there after a restart. */
export function useProject(): [Project, (changes: Partial<Project>) => void] {
  const [project, setProject] = useState(load);

  useEffect(() => {
    // Only fires for changes made in another window of the app.
    const listener = () => {
      setProject(load());
    };
    window.addEventListener("storage", listener);
    return () => {
      window.removeEventListener("storage", listener);
    };
  }, []);

  const change = (changes: Partial<Project>) => {
    const changed = { ...project, ...changes };
    localStorage.setItem(BPM, changed.bpm);
    localStorage.setItem(KEY, changed.key);
    setProject(changed);
  };
  return [project, change];
}

function load(): Project {
  return { bpm: localStorage.getItem(BPM) ?? "", key: localStorage.getItem(KEY) ?? "" };
}

/** Puts the cursor in the field for the project's BPM. */
export function focusProjectBpm() {
  document.querySelector<HTMLInputElement>("[aria-label='Project BPM']")?.focus();
}

/** The BPM as a number, or null when nothing usable was typed. */
export function projectBpm({ bpm }: Project): number | null {
  const number = Number(bpm);
  return number >= SLOWEST && number <= FASTEST ? number : null;
}
