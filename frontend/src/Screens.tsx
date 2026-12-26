import { type ReactNode, useState } from "react";
import { AppName } from "./AppName";
import { FolderChooser } from "./imports/FolderChooser";
import { MovingLogo } from "./MovingLogo";
import { UpdateNotice } from "./UpdateNotice";

function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-screen">
      <aside className="w-60 shrink-0 bg-sidebar px-2.5">
        <AppName />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col items-start justify-center gap-4 px-14">
        {children}
      </main>
    </div>
  );
}

const TITLE = "text-3xl font-bold";
const TEXT = "max-w-130 text-soft";
const MAIN_BUTTON = "h-12 rounded-xl bg-ink px-6 font-bold text-window disabled:opacity-50";

export function Opening() {
  return (
    <main className="flex h-screen flex-col items-center justify-center">
      <MovingLogo />
      <h1 className="mt-7 text-6xl font-bold tracking-tight">Klank</h1>
      <p role="status" className="mt-5 text-lg text-dim">
        Opening your library…
      </p>
    </main>
  );
}

interface EmptyLibraryProps {
  /** Uses the shared library instead of a folder. */
  onUseShared: () => void;
  problem: string | null;
  onChoose: (folder: Promise<string | null>) => void;
}

export function EmptyLibrary({ problem, onUseShared, onChoose }: EmptyLibraryProps) {
  return (
    <Screen>
      <h2 className={TITLE}>Where should your sounds come from?</h2>
      <p className={TEXT}>
        Klank has its own library of sounds that are free to use in your music, already sorted by
        kind, tempo and key. They stay online until you use one.
      </p>
      <button onClick={onUseShared} className={MAIN_BUTTON}>
        Use Klank’s free library
      </button>
      <p className={`${TEXT} mt-4`}>
        You can also add your own folder, now or later. Klank sorts its sounds by their names, and
        can listen to them too. Your files stay where they are and are never changed.
      </p>
      <FolderChooser
        label="Choose a folder"
        className="h-12 rounded-xl bg-raised px-6 hover:bg-selected disabled:opacity-50"
        disabled={false}
        onChoose={onChoose}
      />
      {problem && (
        <p role="alert" className="text-red-400">
          {problem}
        </p>
      )}
      <p className={TEXT}>
        You can also drop a folder anywhere in this window. WAV, AIFF, FLAC, MP3 and OGG all work.
      </p>
    </Screen>
  );
}

// Also in backend/app/feedback.py. That cannot be asked when the library does not open.
const FEEDBACK_FORM =
  "https://docs.google.com/forms/d/e/1FAIpQLSdZ5r7DrFjfsu8aItyFu71GXpmy-7kGxCLF2KGbSSO34OYdNw/viewform";

interface NotOpenedProps {
  error: string;
  /** Left out when only a restart of the app can help. */
  onRetry?: () => void;
}

export function NotOpened({ error, onRetry }: NotOpenedProps) {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = () => {
    const details = [
      error,
      new Date().toISOString(),
      navigator.userAgent,
      `Tell us about it: ${FEEDBACK_FORM}`,
    ].join("\n");
    navigator.clipboard
      .writeText(details)
      .then(() => {
        setCopied("Copied.");
      })
      .catch(() => {
        setCopied("The details could not be copied. You can select the text above instead.");
      });
  };

  return (
    <Screen>
      <h2 className={TITLE}>Your library did not open</h2>
      <p className={TEXT}>
        The part of the app that reads your sounds stopped working. Your audio files have not been
        touched.
      </p>
      <p role="alert" className="max-w-130 break-words text-red-400 select-text">
        {error}
      </p>
      <div className="flex items-center gap-2">
        {onRetry && (
          <button onClick={onRetry} className={MAIN_BUTTON}>
            Try again
          </button>
        )}
        <button onClick={copy} className="h-12 rounded-xl bg-raised px-6 hover:bg-selected">
          Copy error details
        </button>
      </div>
      <p role="status">{copied}</p>
      <p className={TEXT}>
        {onRetry ? "If it happens again, restart the app." : "Close the app and start it again."}{" "}
        The error details help to find the cause, and have a link to a form where you can send them.
      </p>
      {/* A newer version may have fixed the cause. */}
      <div className="w-56">
        <UpdateNotice />
      </div>
    </Screen>
  );
}
