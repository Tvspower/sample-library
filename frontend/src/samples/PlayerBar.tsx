import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { type Credit, errorMessage, fetchCredits, reportSample, type Sample } from "../api/client";
import { ClickableWaveform } from "./ClickableWaveform";
import { kindColor } from "./kinds";
import { PlayButton } from "./PlayButton";
import { formatDuration } from "./timeScale";
import type { Player } from "./usePlayer";

interface Props {
  sample: Sample;
  projectBpm: number | null;
  player: Player;
  onDrag: () => void;
  onFindSimilar: () => void;
  onEdit: () => void;
  onCollect: () => void;
  /** The user says that the unsure kind is right. */
  onConfirmKind: () => void;
}

const ACTION = "h-8 rounded-lg bg-raised px-3 whitespace-nowrap text-ink hover:bg-selected";
const TYPE_NAMES = { one_shot: "One-shot · ", loop: "Loop · ", unknown: "" };

const UNTAGGED_REASONS = {
  pending: "This sound is still waiting to be tagged.",
  analyzed: "The tagger was not sure what this is. Edit tags to say it yourself.",
  failed: "The tagger could not read this sound.",
};

/** The selected sound, at the bottom of the window. */
export function PlayerBar({
  sample,
  projectBpm,
  player,
  onDrag,
  onFindSimilar,
  onEdit,
  onCollect,
  onConfirmKind,
}: Props) {
  const license = useLicense(sample.id);
  const color = kindColor(sample.category);

  return (
    <footer
      aria-label="Selected sound"
      className="flex shrink-0 items-center gap-4 bg-bar px-5 py-3.5"
    >
      <PlayButton sample={sample} player={player} className="size-14" />
      <div className="min-w-0 flex-2 text-sm text-soft">
        <h2 className="truncate text-xl font-bold text-ink" title={sample.filepath ?? undefined}>
          {sample.filename}
        </h2>
        {/* Always two lines that never wrap. If the bar grew when a sound is pressed, it would cover
            the last rows, and one of those could not be dragged. */}
        <p className="truncate">
          {TYPE_NAMES[sample.sample_type]}
          {formatDuration(sample.duration_ms)}
          {previewSpeed(sample, projectBpm)}
          {sample.category === null && (
            <>
              {" · "}
              <span>{UNTAGGED_REASONS[sample.analysis_status]}</span>
            </>
          )}
          {sample.category_unsure && (
            <span>
              {" · "}Not sure this is {sample.sub_category ?? sample.category}.{" "}
              <button onClick={onConfirmKind} className="underline">
                Yes, it is
              </button>
            </span>
          )}
        </p>
        <p className="truncate">{license || "\u00a0"}</p>
        <div className="mt-1.5 flex gap-1.5">
          <button onClick={onFindSimilar} className={ACTION}>
            Find similar
          </button>
          <button onClick={onEdit} className={ACTION}>
            Edit tags
          </button>
          <button onClick={onCollect} className={ACTION}>
            Collect
          </button>
          {sample.is_online && <ReportButton key={sample.id} sampleId={sample.id} />}
        </div>
        {player.failed && (
          <p className="text-red-400">
            {sample.is_online
              ? "This sound could not be downloaded. Are you online?"
              : "This sound could not be played."}
          </p>
        )}
      </div>
      <div className="relative h-14 min-w-0 flex-1 max-[900px]:hidden">
        <ClickableWaveform
          sampleId={sample.id}
          color={color}
          progress={player.progress}
          onPlayFrom={(position) => {
            player.play(sample, position);
          }}
        />
      </div>
      {isTauri() && (
        <div
          draggable
          onDragStart={(event) => {
            event.preventDefault();
            onDrag();
          }}
          className="flex h-14 shrink-0 cursor-grab items-center rounded-xl px-5 font-bold text-window"
          style={{ backgroundColor: color }}
        >
          Drag into your project
        </div>
      )}
    </footer>
  );
}

/** Opens a web form, for a sound that has the wrong license or should not be in the library. */
function ReportButton({ sampleId }: { sampleId: number }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <button
        onClick={() => {
          reportSample(sampleId).catch((error: unknown) => {
            setProblem(errorMessage(error));
          });
        }}
        title="Opens a web page to say what is wrong with this sound"
        className={ACTION}
      >
        Report
      </button>
      {problem && (
        <p role="alert" className="self-center text-red-400">
          {problem}
        </p>
      )}
    </>
  );
}

function previewSpeed({ sample_type, bpm }: Sample, projectBpm: number | null): string {
  if (sample_type !== "loop" || projectBpm === null) return "";
  return bpm
    ? ` · Previewing at ${String(projectBpm)} BPM`
    : " · BPM unknown, plays at its own speed";
}

function useLicense(sampleId: number): string {
  const [license, setLicense] = useState("");

  useEffect(() => {
    const request = new AbortController();
    fetchCredits(sampleId, request.signal)
      .then((credits) => {
        setLicense(credits.length > 0 ? credits.map(describe).join(" · ") : "License unknown");
      })
      .catch(() => {
        if (!request.signal.aborted) setLicense("The license could not be loaded");
      });
    return () => {
      request.abort();
    };
  }, [sampleId]);

  return license;
}

function describe(credit: Credit): string {
  return `“${credit.title ?? "Untitled"}” by ${credit.author ?? "unknown"}, ${credit.license_id}`;
}
