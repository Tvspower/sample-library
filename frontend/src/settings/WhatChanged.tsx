import { invoke } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import changelog from "../../../CHANGELOG.md?raw";
import { BUTTON } from "./Setting";
import { TextDialog } from "./TextDialog";

interface Offer {
  version: string;
  notes: string | null;
}

/** A button that opens the patch notes of every version, and of an update that is waiting. */
export function WhatChanged() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [offer, setOffer] = useState<Offer | null>(null);

  const open = () => {
    dialog.current?.showModal();
    invoke<Offer | null>("find_update")
      .then(setOffer)
      .catch((reason: unknown) => {
        // The notes of the installed versions are part of the app, so they need no internet.
        console.warn("Could not look for an update's notes:", reason);
      });
  };

  return (
    <>
      <button onClick={open} className={BUTTON}>
        What changed
      </button>
      <TextDialog title="What changed" dialog={dialog}>
        {offer?.notes && (
          <Version version={offer.version} notes={offer.notes} label="Ready to install" />
        )}
        {versions(changelog).map(([version, notes]) => (
          <Version key={version} version={version} notes={notes} />
        ))}
      </TextDialog>
    </>
  );
}

function Version({ version, notes, label }: { version: string; notes: string; label?: string }) {
  return (
    <section aria-label={`Version ${version}`}>
      <h3 className="flex items-center gap-2.5 text-lg font-semibold">
        Version {version}
        {label && (
          <span className="rounded-full bg-ink px-2.5 py-0.5 text-sm text-window">{label}</span>
        )}
      </h3>
      <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-soft marker:text-dim">
        {notes
          .split("\n")
          .filter((line) => line.startsWith("- "))
          .map((line) => (
            <li key={line}>{line.slice(2)}</li>
          ))}
      </ul>
    </section>
  );
}

/** Each version in CHANGELOG.md with its notes. The text before the first one is for developers. */
function versions(text: string): [version: string, notes: string][] {
  return text
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const end = section.indexOf("\n");
      return [section.slice(0, end).trim(), section.slice(end)];
    });
}
