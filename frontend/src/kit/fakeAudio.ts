import { vi } from "vitest";

interface Start {
  buffer: AudioBuffer;
  at: number;
  offset: number;
}

/** A sound with this many samples per second and these values. */
export function fakeBuffer(values: number[], sampleRate = 100): AudioBuffer {
  const data = Float32Array.from(values);
  return {
    numberOfChannels: 1,
    sampleRate,
    getChannelData: () => data,
  } as unknown as AudioBuffer;
}

/** Stands in for the browser's audio, which jsdom does not have. */
export function fakeAudio(rendered = fakeBuffer([0.5])) {
  const starts: Start[] = [];
  const log = { starts, open: 0, playing: 0, volume: 0, time: 0 };

  class Context {
    outputLatency = 0;
    get currentTime() {
      return log.time;
    }
    sampleRate = 100;
    constructor() {
      log.open++;
    }
    decodeAudioData = () => Promise.resolve(fakeBuffer([1]));
    close = () => {
      log.open--;
      log.playing = 0;
      return Promise.resolve();
    };
  }
  class OfflineContext {
    startRendering = () => Promise.resolve(rendered);
  }
  class Source {
    constructor(
      readonly context: unknown,
      readonly options: { buffer: AudioBuffer },
    ) {}
    connect = (target: unknown) => target;
    start = (at: number, offset: number) => {
      if (this.context instanceof Context) log.playing++;
      else starts.push({ buffer: this.options.buffer, at, offset });
    };
    stop = () => {
      log.playing--;
    };
  }
  class Gain {
    gain = {
      set value(volume: number) {
        log.volume = volume;
      },
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
    };
    connect = (target: unknown) => target;
  }
  vi.stubGlobal("AudioContext", Context);
  vi.stubGlobal("OfflineAudioContext", OfflineContext);
  vi.stubGlobal("AudioBufferSourceNode", Source);
  vi.stubGlobal("GainNode", Gain);
  return log;
}
