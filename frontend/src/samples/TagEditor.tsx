import { useEffect, useState } from "react";
import {
  type Correction,
  correctSample,
  errorMessage,
  fetchDetails,
  type OptionCount,
  type SampleDetails,
} from "../api/client";
import { KEYS } from "./keys";
import { KindOptions } from "./KindOptions";

interface Props {
  sampleId: number;
  /** The most common tags, offered as suggestions. */
  tags: OptionCount[];
  onSaved: (sample: SampleDetails) => void;
  onClose: () => void;
}

/** Loads the sound's tags, then shows the form. */
export function TagEditor({ sampleId, tags, onSaved, onClose }: Props) {
  const [details, setDetails] = useState<SampleDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const request = new AbortController();
    fetchDetails(sampleId, request.signal)
      .then(setDetails)
      .catch((reason: unknown) => {
        if (!request.signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      request.abort();
    };
  }, [sampleId]);

  const save = async (correction: Correction) => {
    try {
      onSaved(await correctSample(sampleId, correction));
      onClose();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  };

  return (
    <section
      aria-label="Edit tags"
      className="motion-safe:animate-unfold flex shrink-0 flex-col gap-3 border-b border-line bg-bar px-5 py-4"
    >
      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
      {details && <Form details={details} suggestions={tags} onSave={save} onClose={onClose} />}
    </section>
  );
}

const FIELD = "h-9 rounded-lg bg-sidebar px-2.5 text-white";
const BUTTON = "h-9 rounded-lg px-3 hover:bg-selected";
const ON_OR_OFF = (on: boolean) => (on ? "bg-ink text-window hover:bg-ink" : "bg-raised");

interface FormProps {
  details: SampleDetails;
  suggestions: OptionCount[];
  onSave: (correction: Correction) => Promise<void>;
  onClose: () => void;
}

function Form({ details, suggestions, onSave, onClose }: FormProps) {
  const [kind, setKind] = useState(kindValue(details.category, details.sub_category));
  const [type, setType] = useState(details.sample_type);
  const [bpm, setBpm] = useState(details.bpm === null ? "" : String(details.bpm));
  const [key, setKey] = useState(details.key ?? "");
  const [tags, setTags] = useState(details.tags);
  const [newTag, setNewTag] = useState("");
  const [saving, setSaving] = useState(false);

  const tempo = bpm.trim() === "" ? null : Number(bpm);
  const isTempo = tempo === null || (tempo > 0 && tempo < 1000);
  const has = (tag: string) => tags.some((other) => other.toLowerCase() === tag.toLowerCase());
  const typed = newTag.trim();
  const allTags = typed && !has(typed) ? [...tags, typed] : tags;

  const save = async (correction: Correction) => {
    setSaving(true);
    await onSave(correction);
    setSaving(false);
  };

  const changes = (): Correction => {
    const [category = "", part = ""] = kind.split("|");
    return {
      // Saving an unsure guess as it is confirms it.
      ...((kind !== kindValue(details.category, details.sub_category) ||
        details.category_unsure) && {
        category: category || null,
        sub_category: part || null,
      }),
      ...(type !== details.sample_type && { sample_type: type }),
      ...((tempo !== details.bpm || details.bpm_unsure) && { bpm: tempo }),
      ...((key !== (details.key ?? "") || details.key_unsure) && { key: key || null }),
      add_tags: allTags.filter((tag) => !details.tags.includes(tag)),
      remove_tags: details.tags.filter((tag) => !allTags.includes(tag)),
    };
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (isTempo) void save(changes());
      }}
      className="flex flex-col gap-3 text-sm"
    >
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <label className="flex flex-col gap-1 font-semibold">
          Kind
          <select
            autoFocus
            value={kind}
            onChange={(event) => {
              setKind(event.target.value);
            }}
            className={FIELD}
          >
            <option value="|">Unknown</option>
            <KindOptions />
          </select>
        </label>
        <div role="group" aria-label="Length" className="flex flex-col gap-1">
          <span className="font-semibold">Length</span>
          <div className="flex gap-1.5">
            {(["one_shot", "loop"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={type === value}
                onClick={() => {
                  setType(value);
                }}
                className={`${BUTTON} ${ON_OR_OFF(type === value)}`}
              >
                {value === "loop" ? "Loop" : "One-shot"}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-end gap-1.5">
          <label className="flex flex-col gap-1 font-semibold">
            BPM
            <input
              inputMode="decimal"
              placeholder="none"
              value={bpm}
              onChange={(event) => {
                setBpm(event.target.value);
              }}
              aria-invalid={!isTempo}
              className={`${FIELD} w-20 placeholder:text-dim aria-invalid:outline-2 aria-invalid:outline-red-400`}
            />
          </label>
          {[
            { label: "Half", factor: 0.5 },
            { label: "Double", factor: 2 },
          ].map(({ label, factor }) => (
            <button
              key={label}
              type="button"
              disabled={tempo === null || !isTempo}
              onClick={() => {
                setBpm(String(Number(bpm) * factor));
              }}
              className={`${BUTTON} bg-raised disabled:opacity-50`}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-1 font-semibold">
          Key
          <select
            value={key}
            onChange={(event) => {
              setKey(event.target.value);
            }}
            className={FIELD}
          >
            <option value="">Unknown</option>
            {KEYS.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
      </div>
      <div role="group" aria-label="Tags" className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 font-semibold">Tags</span>
        {tags.map((tag) => (
          <button
            key={tag}
            type="button"
            aria-label={`Remove tag ${tag}`}
            onClick={() => {
              setTags(tags.filter((other) => other !== tag));
            }}
            className="h-8 rounded-lg bg-ink px-2.5 font-semibold text-window"
          >
            {tag} ×
          </button>
        ))}
        {suggestions
          .filter(({ value }) => !has(value))
          .slice(0, 8)
          .map(({ value }) => (
            <button
              key={value}
              type="button"
              aria-label={`Add tag ${value}`}
              onClick={() => {
                setTags([...tags, value]);
              }}
              className="h-8 rounded-lg border border-dashed border-[#a195b5] px-2.5"
            >
              + {value}
            </button>
          ))}
        <input
          aria-label="New tag"
          placeholder="Type a new tag"
          maxLength={100}
          value={newTag}
          onChange={(event) => {
            setNewTag(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !typed) return;
            // Enter adds the tag. A second one saves.
            event.preventDefault();
            setTags(allTags);
            setNewTag("");
          }}
          className="h-8 w-36 rounded-lg bg-sidebar px-2.5 placeholder:text-dim"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          disabled={saving || !isTempo}
          className="h-9 rounded-lg bg-ink px-4 font-bold text-window disabled:opacity-50"
        >
          Save
        </button>
        <button type="button" onClick={onClose} className={`${BUTTON} bg-raised`}>
          Cancel
        </button>
        {details.corrected.length > 0 && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void save({ automatic: details.corrected as Correction["automatic"] })}
            className="h-9 px-2 underline"
          >
            Undo my corrections
          </button>
        )}
        <span className="text-soft">
          What you set here always wins. The app never overwrites it.
        </span>
      </div>
    </form>
  );
}

function kindValue(category: string | null, part: string | null): string {
  return `${category ?? ""}|${part ?? ""}`;
}
