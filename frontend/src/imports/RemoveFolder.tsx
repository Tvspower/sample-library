import { useEffect, useState } from "react";
import { errorMessage, fetchRemoval, type Import, type RemovalPreview } from "../api/client";
import { nameOf } from "../folders/paths";
import { BUTTON } from "../settings/Setting";

interface Props {
  item: Import;
  removing: boolean;
  onRemove: () => void;
  onKeep: () => void;
}

/** Says what removing a folder does, and asks whether to go on. */
export function RemoveFolder({ item, removing, onRemove, onKeep }: Props) {
  const [preview, setPreview] = useState<RemovalPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const request = new AbortController();
    fetchRemoval(item.id, request.signal)
      .then(setPreview)
      .catch((reason: unknown) => {
        if (!request.signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      request.abort();
    };
  }, [item.id]);

  if (error) {
    return (
      <p role="alert" className="pb-3 text-red-400">
        {error}
      </p>
    );
  }
  if (!preview) return null;
  return (
    <div
      role="group"
      aria-label={`Remove ${nameOf(item.folder)}`}
      className="mb-3 flex flex-col gap-2 rounded-xl bg-bar p-4"
    >
      <p className="font-semibold">Remove “{nameOf(item.folder)}” from Klank?</p>
      <p className="text-soft">
        {leaving(preview.sounds)} Your files stay where they are, and nothing on your disk changes.
      </p>
      {preview.remembered > 0 && (
        <p className="text-soft">
          Klank remembers your own tags, favorites and collections for{" "}
          {preview.remembered.toLocaleString("en")} of them. They come back if you add the folder
          again.
        </p>
      )}
      <div className="mt-1 flex gap-2">
        <button
          disabled={removing}
          onClick={onRemove}
          className="h-9 rounded-lg bg-ink px-3 font-semibold text-window disabled:opacity-50"
        >
          {removing ? "Removing…" : "Remove the folder"}
        </button>
        <button disabled={removing} onClick={onKeep} className={BUTTON}>
          Keep it
        </button>
      </div>
    </div>
  );
}

function leaving(sounds: number): string {
  if (sounds === 0) return "Its sounds stay in your library, because another folder has them too.";
  const what = sounds === 1 ? "1 sound leaves" : `${sounds.toLocaleString("en")} sounds leave`;
  return `${what} your library, also from favorites and collections.`;
}
