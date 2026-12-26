import type { ReactNode, RefObject } from "react";
import { BUTTON } from "./Setting";

interface Props {
  title: string;
  /** Opened with showModal(). */
  dialog: RefObject<HTMLDialogElement | null>;
  children: ReactNode;
}

/** A window over the settings with something longer to read. */
export function TextDialog({ title, dialog, children }: Props) {
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onClick={(event) => {
        // The dialog itself is only hit beside its content, on the darkened page.
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown={(event) => {
        // Esc closes only this window, not the settings behind it.
        if (event.key === "Escape") event.stopPropagation();
      }}
      className="m-auto w-120 max-w-[90vw] rounded-2xl bg-window text-ink backdrop:bg-black/60"
    >
      <div className="flex max-h-[75vh] flex-col">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={close} className={BUTTON}>
            Close
          </button>
        </div>
        <div className="flex flex-col gap-6 overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </dialog>
  );
}
