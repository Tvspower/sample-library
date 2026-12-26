import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useEffectEvent, useState } from "react";
import { isOwnDrag, ownDragDroppedInside } from "../samples/dragFiles";

/** Tells whether something is held over the window, and passes on what is dropped. */
export function useFolderDrop(onDrop: (paths: string[]) => void): boolean {
  const [over, setOver] = useState(false);
  const drop = useEffectEvent(onDrop);

  useEffect(() => {
    // A browser does not tell where a dropped folder is.
    if (!isTauri()) return;
    const listening = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === "enter") setOver(!isOwnDrag(payload.paths));
      if (payload.type === "leave" || payload.type === "drop") setOver(false);
      if (payload.type === "drop") {
        if (isOwnDrag(payload.paths)) ownDragDroppedInside();
        else drop(payload.paths);
      }
    });
    return () => {
      void listening.then((stop) => {
        stop();
      });
    };
  }, []);

  return over;
}
