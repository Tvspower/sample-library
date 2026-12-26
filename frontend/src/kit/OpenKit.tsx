import { useEffect, useState } from "react";
import { type Collection, fetchSamples, type KitPiece } from "../api/client";
import { kitOf, SLOTS } from "./slots";

interface Props {
  collection: Collection;
  /** The button looks again whether this is a kit when this changes. */
  version: string;
  onOpen: (kit: KitPiece[]) => void;
}

/** Opens a collection in the kit maker, if its sounds make a kit. */
export function OpenKit({ collection: { id, count }, version, onOpen }: Props) {
  const [kit, setKit] = useState<KitPiece[] | null>(null);

  useEffect(() => {
    if (count > SLOTS.length) return;
    const request = new AbortController();
    fetchSamples(`collection=${String(id)}`, SLOTS.length, 0, request.signal)
      .then(({ items }) => {
        setKit(kitOf(items));
      })
      // The list below shows the same sounds, and says what is wrong.
      .catch(() => undefined);
    return () => {
      request.abort();
    };
  }, [id, count, version]);

  if (!kit || count > SLOTS.length) return null;
  return (
    <button
      onClick={() => {
        onOpen(kit);
      }}
      className="motion-safe:animate-appear h-9 rounded-lg bg-ink px-3 font-semibold whitespace-nowrap text-window"
    >
      Open in kit maker
    </button>
  );
}
