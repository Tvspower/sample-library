import { useState } from "react";
import {
  type Correction,
  correctSamples,
  errorMessage,
  type OptionCount,
  type Sample,
} from "../api/client";
import { KindOptions } from "./KindOptions";

interface Props {
  sampleIds: number[];
  /** The most common tags, offered as suggestions. */
  tags: OptionCount[];
  onSaved: (samples: Sample[]) => void;
  onClose: () => void;
}

const FIELD = "h-9 rounded-lg bg-sidebar px-2.5 text-white";
const TAG = "h-8 rounded-lg px-2.5";

/** Gives all selected sounds the same kind, length or tags. The rest stays as it is. */
export function PickedTags({ sampleIds, tags: suggestions, onSaved, onClose }: Props) {
  const [kind, setKind] = useState("");
  const [type, setType] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const has = (tag: string) => tags.some((other) => other.toLowerCase() === tag.toLowerCase());
  const typed = newTag.trim();
  const allTags = typed && !has(typed) ? [...tags, typed] : tags;

  const save = async () => {
    const [category = "", part = ""] = kind.split("|");
    const correction: Correction = {
      ...(kind && { category: category || null, sub_category: part || null }),
      ...(type && { sample_type: type as Sample["sample_type"] }),
      add_tags: allTags,
    };
    setSaving(true);
    try {
      onSaved(await correctSamples(sampleIds, correction));
    } catch (reason) {
      setError(errorMessage(reason));
      setSaving(false);
    }
  };

  return (
    <section
      aria-label="Edit tags"
      className="motion-safe:animate-unfold flex flex-col gap-3 border-b border-line bg-bar px-5 py-4 text-sm"
    >
      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="flex flex-col gap-3"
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
              <option value="">Leave as it is</option>
              <option value="|">Unknown</option>
              <KindOptions />
            </select>
          </label>
          <label className="flex flex-col gap-1 font-semibold">
            Length
            <select
              value={type}
              onChange={(event) => {
                setType(event.target.value);
              }}
              className={FIELD}
            >
              <option value="">Leave as it is</option>
              <option value="one_shot">One-shot</option>
              <option value="loop">Loop</option>
            </select>
          </label>
        </div>
        <div role="group" aria-label="Tags" className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 font-semibold">Add tags</span>
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-label={`Remove tag ${tag}`}
              onClick={() => {
                setTags(tags.filter((other) => other !== tag));
              }}
              className={`${TAG} bg-ink font-semibold text-window`}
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
                className={`${TAG} border border-dashed border-[#a195b5]`}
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
        <div className="flex items-center gap-2">
          <button
            disabled={saving || (!kind && !type && allTags.length === 0)}
            className="h-9 rounded-lg bg-ink px-4 font-bold text-window disabled:opacity-50"
          >
            Save for all
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg bg-raised px-3 hover:bg-selected"
          >
            Cancel
          </button>
          <span className="text-soft">Their other tags stay as they are.</span>
        </div>
      </form>
    </section>
  );
}
