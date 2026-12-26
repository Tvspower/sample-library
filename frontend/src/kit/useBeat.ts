import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { errorMessage } from "../api/client";
import { useOneSound } from "../samples/useOneSound";
import { usePlayback } from "../samples/usePlayback";
import { useWhenHidden } from "../useWhenHidden";
import { BeatPlayer } from "./BeatPlayer";
import type { FilledPiece, Slot } from "./slots";

/** Plays a kit as a beat, which goes on while pieces or the tempo change. */
export function useBeat(pieces: FilledPiece[], bpm: number) {
  // Null while nothing plays.
  const [player, setPlayer] = useState<BeatPlayer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [{ volume }] = usePlayback();

  const stop = useCallback(() => {
    setError(null);
    setPlayer(null);
  }, []);
  const stopOthers = useOneSound(stop);
  useWhenHidden(stop);
  const start = () => {
    setError(null);
    stopOthers();
    setPlayer(new BeatPlayer());
  };

  useEffect(
    () => () => {
      player?.close();
    },
    [player],
  );

  useEffect(() => {
    player?.setVolume(volume);
  }, [player, volume]);

  const play = useEffectEvent((current: BeatPlayer) => {
    current.play(pieces, bpm).catch((reason: unknown) => {
      setError(`The kit could not be played: ${errorMessage(reason)}`);
      setPlayer(null);
    });
  });
  const ids = pieces.map(({ sample }) => sample.id).join();
  useEffect(() => {
    if (player) play(player);
  }, [player, ids, bpm]);

  return {
    playing: player !== null,
    start,
    stop,
    error,
    sinceHit: (slot: Slot) => player?.sinceHit(slot) ?? null,
  };
}
