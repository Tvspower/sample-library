import { type AnalysisStatus, resumeAnalysis } from "../api/client";
import { BUTTON, Setting } from "../settings/Setting";
import { megabytes } from "./AnalysisBar";

interface Props {
  analysis: AnalysisStatus | null;
  error: string | null;
  onChange: (request: Promise<AnalysisStatus>) => Promise<void>;
}

/** The part that listens to sounds, which not everyone needs. */
export function TaggerSetting({ analysis, error, onChange }: Props) {
  if (!analysis) return null;
  const { has_tagger, state, downloaded_bytes, download_size, tagger_size } = analysis;
  const downloading = downloaded_bytes !== null && download_size !== null;
  let detail =
    "Finds the kind, tempo and key of your own sounds, and lets you search with any description. Klank’s free library does not need it.";
  if (downloading) {
    detail = `Downloading: ${megabytes(downloaded_bytes)} of ${megabytes(download_size)} MB`;
  }
  const problem = error ?? (state === "failed" ? analysis.error : null);
  return (
    <Setting title="Let Klank listen to your sounds" detail={detail}>
      {has_tagger ? (
        <span className="text-soft">Downloaded</span>
      ) : (
        !downloading && (
          <button className={BUTTON} onClick={() => void onChange(resumeAnalysis())}>
            Download {megabytes(tagger_size)} MB
          </button>
        )
      )}
      {problem && (
        <p role="alert" className="text-sm text-red-400">
          {problem}
        </p>
      )}
    </Setting>
  );
}
