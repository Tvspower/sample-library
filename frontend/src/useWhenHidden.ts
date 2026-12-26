import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";

/** Stops a sound when the window hides. It would go on, out of reach of the keyboard. */
export function useWhenHidden(stop: () => void) {
  useEffect(() => {
    if (!isTauri()) return;
    const listening = getCurrentWindow().listen("hidden", stop);
    return () => {
      void listening.then((stopListening) => {
        stopListening();
      });
    };
  }, [stop]);
}
