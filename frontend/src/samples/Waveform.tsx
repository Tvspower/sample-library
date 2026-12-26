import { useEffect, useRef, useState } from "react";
import { fetchWaveform } from "../api/client";
import { drawWaveform, type Peaks } from "./drawWaveform";

// Rows that only fly past while scrolling should not each ask for a waveform.
const LOAD_DELAY_MS = 80;

const loaded = new Map<number, Peaks>();

interface Props {
  sampleId: number;
  color: string;
  /** From 0 to 1. Left out or null while the sound does not play. */
  progress?: (() => number | null) | undefined;
}

export function Waveform({ sampleId, color, progress }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [wasLoaded] = useState(() => loaded.has(sampleId));
  const { peaks, failed } = usePeaks(sampleId);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !peaks) return;
    const swells = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const show = () => {
      drawWaveform(element, peaks, color, progress?.() ?? null, swells);
    };
    show();
    if (progress) {
      let frame = 0;
      const next = () => {
        show();
        frame = requestAnimationFrame(next);
      };
      frame = requestAnimationFrame(next);
      return () => {
        cancelAnimationFrame(frame);
      };
    }
    // Otherwise the browser stretches the old picture, which looks blurry.
    const resizing = new ResizeObserver(show);
    resizing.observe(element);
    return () => {
      resizing.disconnect();
    };
  }, [peaks, color, progress]);

  if (failed) return <span className="text-xs text-red-400">Can’t be read</span>;
  return (
    <canvas
      ref={canvas}
      className={`block size-full ${peaks && !wasLoaded ? "motion-safe:animate-appear" : ""}`}
      aria-hidden
    />
  );
}

function usePeaks(sampleId: number) {
  const [found, setFound] = useState<{ id: number; peaks: Peaks | null } | null>(null);
  const known = loaded.get(sampleId);

  useEffect(() => {
    if (loaded.has(sampleId)) return;
    let left = false;
    const timer = setTimeout(() => {
      fetchWaveform(sampleId)
        .then((values) => {
          const peaks = { values, loudest: Math.max(1, ...values) };
          loaded.set(sampleId, peaks);
          if (!left) setFound({ id: sampleId, peaks });
        })
        .catch(() => {
          if (!left) setFound({ id: sampleId, peaks: null });
        });
    }, LOAD_DELAY_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [sampleId]);

  const current = found?.id === sampleId ? found : null;
  return { peaks: known ?? current?.peaks, failed: !known && current?.peaks === null };
}
