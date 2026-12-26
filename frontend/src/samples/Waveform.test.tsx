import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stubLayout } from "../stubLayout";
import { Waveform } from "./Waveform";

interface Bar {
  color: string;
  alpha: number;
  left: number;
  height: number;
}

let bars: Bar[];
let resize: () => void;
let nextId = 1;

// Ten bars, all as loud, in a waveform of 1000 by 135 pixels.
beforeEach(() => {
  bars = [];
  stubLayout();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(new Uint8Array(10).fill(50))));
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(135);
  const context = {
    fillStyle: "",
    globalAlpha: 1,
    clearRect: () => {
      bars = [];
    },
    fillRect: (left: number, _top: number, _width: number, height: number) => {
      bars.push({ color: context.fillStyle, alpha: context.globalAlpha, left, height });
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(progress?: () => number) {
  // Waveforms are remembered by their id.
  const id = nextId++;
  const page = render(<Waveform sampleId={id} color="red" progress={progress} />);
  await vi.waitFor(() => {
    expect(bars.length).toBeGreaterThan(0);
  });
  return () => {
    page.rerender(<Waveform sampleId={id} color="red" />);
  };
}

test("while a sound plays, the rest is dimmed and the bars swell at its place", async () => {
  await show(() => 0.5);

  expect(bars.slice(0, 10).map(({ alpha }) => alpha)).toEqual([
    ...Array<number>(6).fill(1),
    ...Array<number>(4).fill(0.35),
  ]);
  expect(bars[5]?.height).toBeCloseTo(135);
  expect(bars[0]?.height).toBeCloseTo(100);
  expect(bars[10]).toMatchObject({ color: "white", left: 500, alpha: 1 });
});

test("when the sound ends, the line goes away and every bar is bright", async () => {
  const end = await show(() => 1);
  expect(bars).toHaveLength(11);

  act(end);

  expect(bars).toHaveLength(10);
  expect(bars.every(({ alpha, color }) => alpha === 1 && color === "red")).toBe(true);
});

test("nothing swells when Windows is set to show less motion", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  await show(() => 0.5);

  expect(bars[5]?.height).toBeCloseTo(100);
  expect(bars[9]?.alpha).toBe(0.35);
});

test("a waveform is drawn again in its new size", async () => {
  await show();
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(500);

  resize();

  expect(bars.at(-1)?.left).toBe(450);
});
