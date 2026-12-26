import { Channel, invoke } from "@tauri-apps/api/core";
import type { Sample } from "../api/client";
import { kindColor } from "./kinds";

let lastDragged: string[] = [];
let droppedInside = false;

/** Whether these files are the sounds that were last dragged out of this window. */
export function isOwnDrag(paths: string[]): boolean {
  return paths.length > 0 && paths.every((path) => lastDragged.includes(path));
}

/** The dragged sounds were let go over this window, so they were not used anywhere. */
export function ownDragDroppedInside() {
  droppedInside = true;
}

/** Follows whether the mouse button is still down, from the moment that a drag starts. */
export function watchMouseButton(): { isDown: () => boolean; stop: () => void } {
  let down = true;
  const listener = (event: MouseEvent) => {
    if (event.type === "mouseup" || event.buttons === 0) down = false;
  };
  // While the button is down, these also arrive from outside the window.
  window.addEventListener("mouseup", listener, true);
  window.addEventListener("mousemove", listener, true);
  return {
    isDown: () => down,
    stop: () => {
      window.removeEventListener("mouseup", listener, true);
      window.removeEventListener("mousemove", listener, true);
    },
  };
}

/**
 * Drags files out of the window, as File Explorer would: the originals, or copies of them.
 * Calls onDropped when they land in another program.
 */
export function dragFiles(
  samples: Sample[],
  onDropped: () => void,
  paths = samples.flatMap(({ filepath }) => filepath ?? []),
): Promise<void> {
  lastDragged = paths;
  droppedInside = false;
  return invoke("plugin:drag|start_drag", {
    item: paths,
    image: drawLabel(samples, paths),
    // It cannot tell which program took the files.
    onEvent: new Channel<{ result: "Dropped" | "Cancel" }>(({ result }) => {
      if (result === "Dropped" && !droppedInside) onDropped();
    }),
  });
}

/** The picture under the mouse while dragging. */
function drawLabel(samples: Sample[], paths: string[]): string {
  const [first, another] = samples;
  const label = another
    ? `${String(samples.length)} sounds`
    : (paths[0]?.split(/[\\/]/).at(-1) ?? "");
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = 28;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = kindColor(first?.category ?? null);
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#211c2b";
    context.font = "13px Segoe UI";
    context.fillText(label, 10, 19);
  }
  return canvas.toDataURL("image/png");
}
