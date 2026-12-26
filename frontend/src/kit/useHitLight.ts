import { type RefObject, useEffect } from "react";
import type { Slot } from "./slots";

// The hi-hat hits so often that a strong light would flicker.
const BRIGHTNESS: Record<Slot, number> = { Kick: 0.3, Snare: 0.3, "Hi-Hat": 0.13, Bass: 0.3 };
const FADE_PER_SECOND = 7;
const LABEL_GROWTH = 0.07;

/** Lights up a row each time the beat hits its piece. */
export function useHitLight(
  light: RefObject<HTMLElement | null>,
  label: RefObject<HTMLElement | null>,
  slot: Slot,
  sinceHit: (() => number | null) | undefined,
) {
  useEffect(() => {
    if (!sinceHit || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const show = (strength: number) => {
      if (light.current) light.current.style.opacity = String(strength * BRIGHTNESS[slot]);
      if (label.current) label.current.style.scale = String(1 + strength * LABEL_GROWTH);
    };
    let frame = 0;
    const next = () => {
      const since = sinceHit();
      show(since === null ? 0 : Math.exp(-since * FADE_PER_SECOND));
      frame = requestAnimationFrame(next);
    };
    next();
    return () => {
      cancelAnimationFrame(frame);
      show(0);
    };
  }, [light, label, slot, sinceHit]);
}
