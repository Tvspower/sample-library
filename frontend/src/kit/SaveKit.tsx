import { collectSamples, createCollection, deleteCollection, type Sample } from "../api/client";
import { NameForm } from "../collections/NameForm";

interface Props {
  samples: Sample[];
  /** The kit is in a collection with this name. */
  onSaved: (name: string) => void;
}

/** Saves the kit as a collection. */
export function SaveKit({ samples, onSaved }: Props) {
  const save = async (name: string) => {
    const { id } = await createCollection(name);
    try {
      await collectSamples(
        samples.map((sample) => sample.id),
        id,
      );
    } catch (reason) {
      // Otherwise an empty collection would keep the name.
      await deleteCollection(id).catch(() => undefined);
      throw reason;
    }
    onSaved(name);
  };

  return (
    <section
      aria-label="Save kit"
      className="motion-safe:animate-arrive absolute bottom-full left-5 z-10 mb-2 flex w-80 flex-col gap-2 rounded-xl bg-ink p-4 text-window shadow-2xl"
    >
      <h2 className="text-lg font-bold">Save kit</h2>
      <p>You’ll find it under Collections.</p>
      <NameForm label="Name of the kit" button="Save" focused onSave={save} />
    </section>
  );
}
