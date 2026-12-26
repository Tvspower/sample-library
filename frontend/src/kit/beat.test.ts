import { afterEach, expect, test, vi } from "vitest";
import { beatsSinceHit, renderBeat } from "./beat";
import { fakeAudio, fakeBuffer } from "./fakeAudio";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("every piece is hit in time in both bars, without its silence at the start", async () => {
  const { starts } = fakeAudio();
  const kick = fakeBuffer([0, 0, 0.001, 0.8, 1]);
  const snare = fakeBuffer([0.5]);

  const beat = await renderBeat(
    [
      { slot: "Kick", audio: kick, volume: 1 },
      { slot: "Snare", audio: snare, volume: 1 },
    ],
    60,
    100,
  );

  const hitsOf = (audio: AudioBuffer) =>
    starts.filter(({ buffer }) => buffer === audio).map(({ at }) => at);
  expect(hitsOf(kick).sort((a, b) => a - b)).toEqual([0, 2.5, 4, 6.5]);
  expect(hitsOf(snare).sort((a, b) => a - b)).toEqual([1, 3, 5, 7]);
  expect(starts.find(({ buffer }) => buffer === kick)?.offset).toBe(0.03);
  expect([beat.start, beat.end]).toEqual([4, 8]);
});

test("a beat that is too loud is turned down, and a silent sound is no problem", async () => {
  fakeAudio(fakeBuffer([1, -4, 2]));

  const { audio } = await renderBeat(
    [{ slot: "Bass", audio: fakeBuffer([0, 0]), volume: 1 }],
    120,
    100,
  );

  expect([...audio.getChannelData(0)]).toEqual([0.25, -1, 0.5]);
});

test("the last hit of a piece may be from the bar before, but not from before the start", () => {
  expect(beatsSinceHit("Snare", 0.5)).toBeNull();
  expect(beatsSinceHit("Snare", 1.25)).toBe(0.25);
  expect(beatsSinceHit("Snare", 4.5)).toBe(1.5);
  expect(beatsSinceHit("Kick", 2.75)).toBe(0.25);
});
