import { useCallback, useEffect, useRef } from "react";

/** Lets only one sound play at a time, also when the other one is in another window of the app. */
export function useOneSound(stop: () => void): () => void {
  const channel = useRef<BroadcastChannel>(null);

  useEffect(() => {
    const opened = new BroadcastChannel("a sound starts");
    // A message does not come back to the player that sent it.
    opened.onmessage = stop;
    channel.current = opened;
    return () => {
      opened.close();
    };
  }, [stop]);

  return useCallback(() => {
    channel.current?.postMessage(null);
  }, []);
}
