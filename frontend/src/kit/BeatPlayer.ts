import { errorMessage, fetchAudio, type Sample } from "../api/client";
import { evenVolume } from "../samples/usePlayer";
import { type Beat, beatsSinceHit, type Part, renderBeat } from "./beat";
import type { FilledPiece, Slot } from "./slots";

/** Repeats a kit as a simple beat. Closing it frees its memory. */
export class BeatPlayer {
  private readonly context = new AudioContext();
  private readonly master = new GainNode(this.context);
  /** The decoded pieces of this kit, by the id of their sound. */
  private decoded = new Map<number, AudioBuffer>();
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private bpm = 0;
  private requests = 0;

  constructor() {
    this.master.connect(this.context.destination);
  }

  /** From 0 to 100. */
  setVolume(volume: number) {
    // The same curve as for single sounds.
    this.master.gain.value = (volume / 100) ** 2;
  }

  /** Takes over from the kit or tempo that was playing, at the same place in the bar. */
  async play(pieces: FilledPiece[], bpm: number) {
    const request = ++this.requests;
    try {
      const parts = await this.decode(pieces);
      const beat = await renderBeat(parts, bpm, this.context.sampleRate);
      if (request === this.requests) {
        this.repeat(beat);
        this.bpm = bpm;
      }
    } catch (error: unknown) {
      // Something else was asked for in the meantime, or the player was closed.
      if (request === this.requests) throw error;
    }
  }

  /** How long ago a piece was heard, in seconds, or null if it was not yet. */
  sinceHit(slot: Slot): number | null {
    if (!this.source) return null;
    // Bluetooth headphones are heard much later than the sound is sent.
    const heard = this.context.currentTime - this.context.outputLatency - this.startedAt;
    const beats = beatsSinceHit(slot, (heard * this.bpm) / 60);
    return beats === null ? null : (beats * 60) / this.bpm;
  }

  close() {
    this.requests++;
    void this.context.close();
  }

  private repeat({ audio, start, end }: Beat) {
    const source = new AudioBufferSourceNode(this.context, {
      buffer: audio,
      loop: true,
      loopStart: start,
      loopEnd: end,
    });
    source.connect(this.master);
    const position = this.source ? (this.context.currentTime - this.startedAt) % (end - start) : 0;
    this.source?.stop();
    source.start(0, start + position);
    this.source = source;
    this.startedAt = this.context.currentTime - position;
  }

  /** Decodes the pieces that are new, and forgets the ones that left the kit. */
  private async decode(pieces: FilledPiece[]): Promise<Part[]> {
    const before = this.decoded;
    this.decoded = new Map();
    return Promise.all(
      pieces.map(async ({ slot, sample }) => {
        const audio = before.get(sample.id) ?? (await this.read(sample));
        this.decoded.set(sample.id, audio);
        return { slot, audio, volume: evenVolume(sample.loudness) };
      }),
    );
  }

  private async read({ id, filename }: Sample): Promise<AudioBuffer> {
    const content = await fetchAudio(id).catch((reason: unknown) => {
      throw new Error(`${filename} could not be read. ${errorMessage(reason)}`);
    });
    return this.context.decodeAudioData(content);
  }
}
