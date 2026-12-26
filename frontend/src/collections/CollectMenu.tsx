import { useEffect, useState } from "react";
import {
  type Collection,
  createCollection,
  errorMessage,
  fetchDetails,
  setInCollection,
} from "../api/client";
import { NameForm } from "./NameForm";

interface Props {
  sampleId: number;
  collections: Collection[];
  /** Loads the collections again. */
  onChange: () => Promise<void>;
}

/** Puts one sound into collections, or takes it out. */
export function CollectMenu({ sampleId, collections, onChange }: Props) {
  const [holding, setHolding] = useState<number[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const request = new AbortController();
    fetchDetails(sampleId, request.signal)
      .then((details) => {
        setHolding(details.collections);
      })
      .catch((reason: unknown) => {
        if (!request.signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      request.abort();
    };
  }, [sampleId]);

  const put = async (id: number, inside: boolean) => {
    await setInCollection(id, sampleId, inside);
    setHolding((ids) => {
      const others = (ids ?? []).filter((other) => other !== id);
      return inside ? [...others, id] : others;
    });
    await onChange();
  };

  return (
    <section
      aria-label="Add to collection"
      className="motion-safe:animate-arrive absolute right-5 bottom-full z-10 mb-2 flex w-80 flex-col gap-2 rounded-xl bg-ink p-4 text-window shadow-2xl"
    >
      <h2 className="text-lg font-bold">Add to collection</h2>
      {holding && (
        <div className="flex max-h-56 flex-col overflow-y-auto">
          {collections.map(({ id, name }) => (
            <label key={id} className="flex min-h-9 items-center gap-3">
              <input
                type="checkbox"
                checked={holding.includes(id)}
                onChange={(event) => {
                  setError(null);
                  put(id, event.target.checked).catch((reason: unknown) => {
                    setError(errorMessage(reason));
                  });
                }}
                className="size-4.5 shrink-0 accent-window [color-scheme:light]"
              />
              <span className="truncate">{name}</span>
            </label>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <NameForm
        label="New collection"
        button="Create"
        onSave={async (name) => {
          const { id } = await createCollection(name);
          await put(id, true);
        }}
      />
    </section>
  );
}
