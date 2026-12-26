import { useState } from "react";
import { errorMessage } from "../api/client";

interface Props {
  label: string;
  name?: string;
  button: string;
  /** Whether typing can start at once. */
  focused?: boolean;
  /** Throws when the name cannot be used. */
  onSave: (name: string) => Promise<void>;
  /** Left out where the form is always there. */
  onCancel?: () => void;
}

/** Asks for the name of a collection. */
export function NameForm({ label, name: first = "", button, focused, onSave, onCancel }: Props) {
  const [name, setName] = useState(first);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    try {
      await onSave(name.trim());
      setError(null);
      setName("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
    setSaving(false);
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className="flex flex-col gap-1"
    >
      <div className="flex gap-2">
        <input
          aria-label={label}
          placeholder={label}
          maxLength={100}
          autoFocus={focused}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
          className="h-9 min-w-0 flex-1 rounded-lg bg-field px-3 text-white placeholder:text-soft"
        />
        <button
          disabled={saving || !name.trim()}
          className={`h-9 rounded-lg px-3 font-semibold disabled:opacity-50 ${
            onCancel ? "bg-ink text-window" : "bg-raised text-ink hover:bg-selected"
          }`}
        >
          {button}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-lg bg-raised px-3 hover:bg-selected"
          >
            Cancel
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
