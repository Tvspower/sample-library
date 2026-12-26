import { useState } from "react";
import { type AnalysisStatus, pauseAnalysis, resumeAnalysis } from "../api/client";

interface Props {
  analysis: AnalysisStatus | null;
  error: string | null;
  onChange: (request: Promise<AnalysisStatus>) => Promise<void>;
}

const DECLINED = "tagger declined";
const RESUME_LABEL = { paused: "Resume", failed: "Try again" };

/** Says how far the tagging is. Takes no space when there is nothing to say. */
export function AnalysisBar({ analysis, error, onChange }: Props) {
  const [declined, setDeclined] = useState(localStorage.getItem(DECLINED) !== null);
  if (!analysis) return null;
  if (analysis.state === "needs_download" && !error) {
    if (declined) return null;
    return (
      <section aria-label="Tagging" className="flex items-center gap-3 px-5 pt-3 text-sm">
        <p className="min-w-0 flex-1 text-soft">
          {count(analysis.waiting)} sounds are only sorted by their names. Klank can listen to them
          too, and find the kind, tempo and key itself. This downloads{" "}
          {megabytes(analysis.tagger_size)} MB, only once.
        </p>
        <button className={BUTTON} onClick={() => void onChange(resumeAnalysis())}>
          Download
        </button>
        <button
          className={BUTTON}
          onClick={() => {
            // The settings still have it.
            localStorage.setItem(DECLINED, "yes");
            setDeclined(true);
          }}
        >
          Not now
        </button>
      </section>
    );
  }
  const { state, waiting, failed } = analysis;
  const isActive = state === "running" || state === "failed";
  if (!isActive && waiting === 0 && failed === 0 && !error) return null;
  return (
    <section aria-label="Tagging" className="flex items-center gap-3 px-5 pt-3 text-sm">
      <span
        className={`min-w-0 flex-1 truncate ${
          error || state === "failed" ? "text-red-400" : "text-soft"
        }`}
      >
        {error ?? describe(analysis)}
      </span>
      {state === "running" && analysis.downloaded_bytes === null && waiting > 0 && (
        <progress
          aria-label="Sounds tagged"
          value={analysis.analyzed + failed}
          max={analysis.analyzed + failed + waiting}
          className="h-1.5 w-40"
        />
      )}
      {state === "running" && (
        <button className={BUTTON} onClick={() => void onChange(pauseAnalysis())}>
          Pause
        </button>
      )}
      {(state === "paused" || state === "failed") && (
        <button className={BUTTON} onClick={() => void onChange(resumeAnalysis())}>
          {RESUME_LABEL[state]}
        </button>
      )}
    </section>
  );
}

const BUTTON = "rounded-lg bg-raised px-3 py-1 hover:bg-selected";

function describe(analysis: AnalysisStatus): string {
  const { state, waiting, analyzed, failed, downloaded_bytes, download_size } = analysis;
  if (state === "failed") return `Tagging stopped: ${analysis.error ?? "unknown reason"}`;
  if (downloaded_bytes !== null && download_size !== null) {
    return `Downloading the tagger, only this once: ${megabytes(downloaded_bytes)} of ${megabytes(download_size)} MB`;
  }
  const done = analyzed + failed;
  const unreadable = failed > 0 ? `, ${count(failed)} could not be read` : "";
  const progress = `${count(done)} of ${count(done + waiting)} sounds${unreadable}`;
  if (state === "paused") return `Tagging paused at ${progress}`;
  return waiting > 0 ? `Tagging sounds: ${progress}` : `Tagged ${progress}`;
}

function count(value: number): string {
  return value.toLocaleString("en");
}

export function megabytes(bytes: number): string {
  return count(Math.round(bytes / 1_000_000));
}
