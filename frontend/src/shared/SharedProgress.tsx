import type { SharedLibraryStatus } from "../api/client";
import { describeProgress } from "./useSharedLibrary";

/** Takes no space when there is nothing to say. */
export function SharedProgress({ status }: { status: SharedLibraryStatus | null }) {
  const text = describeProgress(status);
  if (!status || !text) return null;
  return (
    <section
      aria-label="Klank’s free library"
      className="flex items-center gap-3 px-5 pt-3 text-sm"
    >
      <span className="min-w-0 flex-1 truncate text-soft">{text}</span>
      {status.total > 0 && (
        <progress
          aria-label="Klank’s free library"
          value={status.done}
          max={status.total}
          className="h-1.5 w-40"
        />
      )}
    </section>
  );
}
