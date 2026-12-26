import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { errorMessage } from "../api/client";

const CHANGED = "hotkey changed";

/** The keys that open the small window. Everything that shows them follows a change. */
export function useHotkey() {
  const [keys, setKeys] = useState("");
  const [works, setWorks] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () => {
      invoke<[string, boolean]>("hotkey")
        .then(([keys, works]) => {
          setKeys(keys);
          setWorks(works);
        })
        .catch((reason: unknown) => {
          setError(errorMessage(reason));
        });
    };
    load();
    window.addEventListener(CHANGED, load);
    return () => {
      window.removeEventListener(CHANGED, load);
    };
  }, []);

  const choose = async (chosen: string) => {
    setError(null);
    try {
      await invoke("set_hotkey", { keys: chosen });
      window.dispatchEvent(new Event(CHANGED));
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  return { keys, works, error, choose };
}
