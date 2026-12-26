import { type PointerEvent as RowPointerEvent, useEffect, useEffectEvent, useRef } from "react";
import type { Sample } from "../api/client";

/** How far the mouse moves before a press becomes a drag, in pixels. */
const DRAG_DISTANCE = 4;

/**
 * Starts a drag of the sound that was pressed.
 *
 * The browser's own drags look again at what is under the mouse once it moves. By then, the bar
 * that opens for the pressed sound can cover the last rows, and nothing would be dragged.
 */
export function useRowDrag(onDrag: (sample: Sample) => void) {
  const pressed = useRef<{ sample: Sample; x: number; y: number } | null>(null);

  const move = useEffectEvent(({ buttons, clientX, clientY }: PointerEvent) => {
    if (!pressed.current) return;
    const { sample, x, y } = pressed.current;
    // The page does not hear about a button that is let go during a drag.
    const isHeld = (buttons & 1) === 1;
    if (isHeld && Math.hypot(clientX - x, clientY - y) < DRAG_DISTANCE) return;
    pressed.current = null;
    if (isHeld) onDrag(sample);
  });

  useEffect(() => {
    const listener = (event: PointerEvent) => {
      move(event);
    };
    window.addEventListener("pointermove", listener);
    return () => {
      window.removeEventListener("pointermove", listener);
    };
  }, []);

  return (sample: Sample, event: RowPointerEvent) => {
    // A finger scrolls the list instead.
    if (event.button !== 0 || event.pointerType === "touch") return;
    pressed.current = { sample, x: event.clientX, y: event.clientY };
  };
}
