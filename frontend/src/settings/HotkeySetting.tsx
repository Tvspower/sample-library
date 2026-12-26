import { type KeyboardEvent, useState } from "react";
import { BUTTON, Setting } from "./Setting";
import { useHotkey } from "./useHotkey";

/** Shows and changes the keys that open the small window from FL Studio. */
export function HotkeySetting() {
  const { keys, works, error, choose } = useHotkey();
  const [choosing, setChoosing] = useState(false);

  const listen = (event: KeyboardEvent) => {
    if (!choosing || event.key === "Tab") return;
    // The keys are not meant for the list of sounds.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") setChoosing(false);
    const pressed = combination(event);
    if (!pressed) return;
    setChoosing(false);
    void choose(pressed);
  };

  return (
    <Setting title="Keys for the small window" detail="Show or hide it from any program.">
      <button
        aria-label={choosing ? undefined : `Hotkey ${keys}, change`}
        onClick={() => {
          setChoosing(!choosing);
        }}
        onKeyDown={listen}
        onBlur={() => {
          setChoosing(false);
        }}
        className={BUTTON}
      >
        {choosing ? "Press new keys, such as Ctrl+Alt+L" : keys}
      </button>
      {!works && (
        <p className="text-sm text-red-400">
          Another program uses these keys. Click them to change.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      )}
    </Setting>
  );
}

const MODIFIERS = ["Control", "Alt", "Shift", "Meta", "AltGraph"];

/**
 * The pressed keys as Tauri writes them, such as "Ctrl+Shift+Space", or null while they are
 * not enough. One key with only Ctrl, such as Ctrl+S, would be taken away from every program.
 */
function combination(event: KeyboardEvent): string | null {
  const held = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift"].filter(
    (name) => name !== false,
  );
  if (held.length < 2 || MODIFIERS.includes(event.key)) return null;
  // The place of the key on the keyboard, so that Shift does not turn 1 into an exclamation mark.
  return [...held, event.code.replace(/^(Key|Digit)/, "")].join("+");
}
