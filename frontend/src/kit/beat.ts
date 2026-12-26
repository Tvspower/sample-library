import type { Slot } from "./slots";

/** What a piece adds to the beat. */
export interface Part {
  slot: Slot;
  audio: AudioBuffer;
  /** From 0 to 1. */
  volume: number;
}

const BEATS_IN_BAR = 4;

/** When each piece is hit, in beats. The bass goes with the kick, so that they can be judged together. */
const HITS: Record<Slot, number[]> = {
  Kick: [0, 2.5],
  Snare: [1, 3],
  "Hi-Hat": [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
  Bass: [0, 2.5],
};

// A hi-hat on every half beat would drown the rest at the same loudness.
const LEVEL: Record<Slot, number> = { Kick: 1, Snare: 0.9, "Hi-Hat": 0.5, Bass: 0.8 };

// A sound starts where it reaches this part of its loudest point. Silence before it would be late.
const START_LEVEL = 0.02;
// Cutting a sound off at once would click.
const FADE_SECONDS = 0.005;

export interface Beat {
  audio: AudioBuffer;
  /** The part to repeat, in seconds. */
  start: number;
  end: number;
}

export async function renderBeat(parts: Part[], bpm: number, sampleRate: number): Promise<Beat> {
  const beat = 60 / bpm;
  const bar = BEATS_IN_BAR * beat;
  // Two bars, of which the second repeats, because sounds from the end of a bar go on in the next.
  const context = new OfflineAudioContext(2, Math.ceil(2 * bar * sampleRate), sampleRate);
  for (const { slot, audio, volume } of parts) {
    const offset = startOf(audio);
    const hits = HITS[slot];
    hits.forEach((hit, index) => {
      // Each hit cuts off the one before, as in a sampler.
      const length = ((hits[index + 1] ?? BEATS_IN_BAR + (hits[0] ?? 0)) - hit) * beat;
      for (const start of [hit * beat, bar + hit * beat]) {
        const source = new AudioBufferSourceNode(context, { buffer: audio });
        const gain = new GainNode(context, { gain: volume * LEVEL[slot] });
        gain.gain.setValueAtTime(volume * LEVEL[slot], start + length - FADE_SECONDS);
        gain.gain.linearRampToValueAtTime(0, start + length);
        source.connect(gain).connect(context.destination);
        source.start(start, offset, length);
      }
    });
  }
  const audio = await context.startRendering();
  avoidClipping(audio);
  return { audio, start: bar, end: 2 * bar };
}

function channels(audio: AudioBuffer): Float32Array[] {
  return Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
}

function loudestPoint(audio: AudioBuffer): number {
  let loudest = 0;
  for (const channel of channels(audio)) {
    for (const value of channel) loudest = Math.max(loudest, Math.abs(value));
  }
  return loudest;
}

/** How many beats ago a piece was hit, or null before its first hit. */
export function beatsSinceHit(slot: Slot, beats: number): number | null {
  if (beats < Math.min(...HITS[slot])) return null;
  const inBar = beats % BEATS_IN_BAR;
  return Math.min(...HITS[slot].map((hit) => (inBar - hit + BEATS_IN_BAR) % BEATS_IN_BAR));
}

/** Where the sound begins, in seconds. */
function startOf(audio: AudioBuffer): number {
  const limit = loudestPoint(audio) * START_LEVEL;
  const starts = channels(audio)
    .map((channel) => channel.findIndex((value) => Math.abs(value) > limit))
    .filter((start) => start >= 0);
  return starts.length > 0 ? Math.min(...starts) / audio.sampleRate : 0;
}

function avoidClipping(audio: AudioBuffer) {
  const loudest = loudestPoint(audio);
  if (loudest <= 1) return;
  for (const channel of channels(audio)) {
    channel.forEach((value, index) => {
      channel[index] = value / loudest;
    });
  }
}
