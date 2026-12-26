import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { audioUrl, type Sample } from "../api/client";
import { matchingSpeed, matchOf } from "../project/match";
import { useWhenHidden } from "../useWhenHidden";
import { useOneSound } from "./useOneSound";
import { type Playback, usePlayback } from "./usePlayback";

export interface Player {
  /** Play a sound from a position (0 to 1), or its start. Whatever was playing stops at once. */
  play: (sample: Sample, position?: number) => void;
  stop: () => void;
  /** How much has been played, from 0 to 1. */
  progress: () => number;
  playing: boolean;
  failed: boolean;
}

// Loud enough to judge a sound, and most samples are louder. A player can only turn sounds down.
const TARGET_LOUDNESS = -18;
// About that of a usual sample, so that a sound without a measurement does not stand out.
const UNKNOWN_LOUDNESS = -12;

/** The volume, from 0 to 1, that makes loud sounds about as loud as the others. */
export function evenVolume(loudness: number | null): number {
  const tooLoud = (loudness ?? UNKNOWN_LOUDNESS) - TARGET_LOUDNESS;
  return Math.min(1, 10 ** (-tooLoud / 20));
}

function setSpeed(audio: HTMLAudioElement, speed: number) {
  // Loading a sound goes back to the default speed. The pitch stays the same at any speed.
  audio.defaultPlaybackRate = speed;
  audio.playbackRate = speed;
}

function applyPlayback(audio: HTMLAudioElement, sample: Sample, playback: Playback) {
  // Squared, because ears hear small differences better in quiet sounds than in loud ones.
  audio.volume = evenVolume(sample.loudness) * (playback.volume / 100) ** 2;
  audio.loop = playback.repeatLoops && sample.sample_type === "loop";
}

// Holding an arrow key passes many loops, and only the last one is worth shifting.
const BEFORE_SHIFTING_MS = 80;

export function usePlayer(projectBpm: number | null, projectKey: string): Player {
  const element = useRef<HTMLAudioElement>(null);
  const current = useRef<Sample>(null);
  const [playback] = usePlayback();
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  const waiting = useRef<number>(undefined);
  const { matchLoops } = playback;

  const urlOf = useCallback(
    (sample: Sample) => {
      const match = matchLoops ? matchOf(sample, projectBpm, projectKey) : null;
      return audioUrl(sample.id, match?.semitones);
    },
    [matchLoops, projectBpm, projectKey],
  );

  const stop = useCallback(() => {
    clearTimeout(waiting.current);
    element.current?.pause();
  }, []);
  const stopOthers = useOneSound(stop);

  const play = useCallback(
    (sample: Sample, position = 0) => {
      const { duration_ms } = sample;
      clearTimeout(waiting.current);
      stopOthers();
      current.current = sample;
      const audio = (element.current ??= new Audio());
      audio.onplay = () => {
        setPlaying(true);
      };
      // Also fires when the sound ends.
      audio.onpause = () => {
        setPlaying(false);
      };
      const url = urlOf(sample);
      setFailed(false);
      applyPlayback(audio, sample, playback);
      const isLoaded = audio.getAttribute("src") === url && !audio.error;
      const start = () => {
        if (!isLoaded) audio.src = url;
        // Also for 0: a sound that is still loading keeps the place that was set for the one before.
        audio.currentTime = (position * duration_ms) / 1000;
        setSpeed(audio, matchingSpeed(sample, projectBpm));
        audio.play().catch((reason: unknown) => {
          // Moving to the next sound interrupts this one, which is not a failure.
          const interrupted = reason instanceof DOMException && reason.name === "AbortError";
          if (interrupted) return;
          setPlaying(false);
          setFailed(true);
        });
      };
      if (isLoaded || url === audioUrl(sample.id)) {
        start();
      } else {
        audio.pause();
        waiting.current = window.setTimeout(start, BEFORE_SHIFTING_MS);
      }
    },
    [projectBpm, playback, urlOf, stopOthers],
  );

  const progress = useCallback(() => {
    const audio = element.current;
    return audio && audio.duration > 0 ? audio.currentTime / audio.duration : 0;
  }, []);

  // A loop that is playing follows the BPM as it is typed or tapped, and a new key.
  const follow = useEffectEvent(() => {
    const audio = element.current;
    const sample = current.current;
    if (!audio || !sample) return;
    setSpeed(audio, matchingSpeed(sample, projectBpm));
    if (!audio.paused && audio.getAttribute("src") !== urlOf(sample)) play(sample, progress());
  });
  useEffect(() => {
    follow();
  }, [projectBpm, projectKey, matchLoops]);

  // The settings may be changed in the full window while the small one plays.
  useEffect(() => {
    if (element.current && current.current) {
      applyPlayback(element.current, current.current, playback);
    }
  }, [playback]);

  useEffect(() => stop, [stop]);

  useWhenHidden(stop);

  return { play, stop, progress, playing, failed };
}
