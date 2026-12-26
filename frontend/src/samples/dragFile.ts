import { Channel, invoke } from "@tauri-apps/api/core";
import type { Sample } from "../api/client";
import { kindColor } from "./kinds";

let lastDragged: string | null = null;
let droppedInside = false;

/** Whether these files are the sound that was last dragged out of this window. */
export function isOwnDrag(paths: string[]): boolean {
  return paths.length === 1 && paths[0] === lastDragged;
}

/** The dragged sound was let go over this window, so it was not used anywhere. */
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
 * Drags the original file out of the window, as File Explorer would.
 * Calls onDropped when it lands in another program.
 */
export function dragFile(sample: Sample, onDropped: () => void): Promise<void> {
  lastDragged = sample.filepath;
  droppedInside = false;
  return invoke("plugin:drag|start_drag", {
    item: [sample.filepath],
    image: drawLabel(sample),
    // It cannot tell which program took the file.
    onEvent: new Channel<{ result: "Dropped" | "Cancel" }>(({ result }) => {
      if (result === "Dropped" && !droppedInside) onDropped();
    }),
  });
}

/** The picture under the mouse while dragging. */
function drawLabel(sample: Sample): string {
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = 28;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = kindColor(sample.category);
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#211c2b";
    context.font = "13px Segoe UI";
    context.fillText(sample.filename, 10, 19);
  }
  return canvas.toDataURL("image/png");
}
