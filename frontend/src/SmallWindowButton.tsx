import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { errorMessage } from "./api/client";
import { useHotkey } from "./settings/useHotkey";

/** Opens the small window, and shows the keys that open it from any program. */
export function SmallWindowButton() {
  const hotkey = useHotkey();
  const [problem, setProblem] = useState<string | null>(null);
  const error = problem ?? hotkey.error;

  return (
    <div className="text-sm">
      <button
        title="A small window that stays on top of other programs"
        onClick={() => {
          setProblem(null);
          invoke("show_small_window").catch((reason: unknown) => {
            setProblem(errorMessage(reason));
          });
        }}
        className="flex min-h-13 w-full flex-col items-center justify-center rounded-lg bg-raised hover:bg-selected"
      >
        <span className="text-base leading-5">Small window</span>{" "}
        {hotkey.works && <span className="text-soft">{hotkey.keys}</span>}
      </button>
      {!hotkey.works && (
        <p className="px-3 pt-1 text-red-400">
          Another program uses {hotkey.keys}. Choose other keys in Settings.
        </p>
      )}
      {error && (
        <p role="alert" className="px-3 pt-1 text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
