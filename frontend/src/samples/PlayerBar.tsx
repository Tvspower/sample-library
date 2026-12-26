import { useEffect, useState } from "react";
import { type Credit, errorMessage, fetchCredits, reportSample, type Sample } from "../api/client";
import { goesInKit } from "../kit/slots";
import { describeMatch, isLoop, type Match } from "../project/match";
import { ClickableWaveform } from "./ClickableWaveform";
import { DragButton } from "./DragButton";
import { kindColor } from "./kinds";
import { nameOf } from "../folders/paths";
import { PlayButton } from "./PlayButton";
import { shownName } from "./shownName";
import { formatDuration } from "./timeScale";
import type { Player } from "./usePlayer";

interface Props {
  sample: Sample;
  projectBpm: number | null;
  player: Player;
  /** What changes when the loop is dragged. Null drags the original. */
  match: Match | null;
  onSetBpm: () => void;
  onDrag: (original: boolean) => void;
  onFindSimilar: () => void;
  /** Null for a sound that is only online. */
  folder: string | null;
  onShowFolder: () => void;
  onEdit: () => void;
  onCollect: () => void;
  onMakeKit: () => void;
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
  match,
  onSetBpm,
  onDrag,
  onFindSimilar,
  folder,
  onShowFolder,
  onEdit,
  onCollect,
  onMakeKit,
  onConfirmKind,
}: Props) {
  const license = useLicense(sample.id);
  const color = kindColor(sample.category);
  const change = match && describeMatch(match);

  return (
    <footer
      aria-label="Selected sound"
      className="flex shrink-0 items-center gap-4 bg-bar px-5 py-3.5"
    >
      <PlayButton sample={sample} player={player} className="size-14" />
      <div className="min-w-0 flex-2 text-sm text-soft">
        <h2
          className="truncate text-xl font-bold text-ink"
          title={sample.filepath ?? sample.filename}
        >
          {shownName(sample.filename)}
        </h2>
        {/* Always two lines that never wrap. If the bar grew when a sound is pressed, it would cover
            the last rows, and one of those could not be dragged. */}
        <p className="truncate">
          {TYPE_NAMES[sample.sample_type]}
          {formatDuration(sample.duration_ms)}
          {previewSpeed(sample, change, projectBpm)}
          {match && projectBpm === null && (
            <>
              {" · "}
              <button onClick={onSetBpm} className="underline hover:text-ink">
                Set your project's BPM to match loops
              </button>
            </>
          )}
          {sample.sample_type === "loop" && sample.bpm === null && (
            <>
              {" · BPM unknown. "}
              <button onClick={onEdit} className="underline hover:text-ink">
                Set it, so the loop fits your project
              </button>
            </>
          )}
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
        <div className="flex gap-1">
          <p className="min-w-0 truncate">
            {folder !== null && (
              <>
                in{" "}
                <button
                  onClick={onShowFolder}
                  aria-label={`Show the folder ${nameOf(folder)}`}
                  title="Show this folder"
                  className="underline hover:text-ink"
                >
                  {nameOf(folder)}
                </button>
                {" · "}
              </>
            )}
            <span>{license || "\u00a0"}</span>
          </p>
          {sample.is_online && <ReportButton key={sample.id} sampleId={sample.id} />}
        </div>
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
          {goesInKit(sample) && (
            <button onClick={onMakeKit} className={`${ACTION} max-[800px]:hidden`}>
              Make a kit
            </button>
          )}
        </div>
        {player.failed && (
          <p className="text-red-400">
            {sample.is_online
              ? "This sound could not be downloaded. Are you online?"
              : "This sound could not be played."}
          </p>
        )}
      </div>
      <div className="relative h-14 min-w-0 flex-1 max-[990px]:hidden">
        <ClickableWaveform
          sampleId={sample.id}
          color={color}
          progress={player.playing ? player.progress : undefined}
          onPlayFrom={(position) => {
            player.play(sample, position);
          }}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <DragButton
          onDrag={() => {
            onDrag(false);
          }}
          className="h-14 flex-col rounded-xl px-5 font-bold text-window"
          color={color}
        >
          {/* In the usual window, the buttons need the room of the last words. */}
          <span>
            Drag<span className="max-[1120px]:hidden"> into your project</span>
          </span>
          {change && <span className="text-xs font-semibold">at {change}</span>}
        </DragButton>
        {/* In a narrower window it would cover the buttons for editing. */}
        {match && (
          <DragButton
            title="Your own file, without any change"
            onDrag={() => {
              onDrag(true);
            }}
            className="h-7 rounded-lg bg-raised text-sm hover:bg-selected max-[840px]:hidden"
          >
            Original
          </DragButton>
        )}
      </div>
    </footer>
  );
}

/** Opens a web form, for a sound that has the wrong license or should not be in the library. */
function ReportButton({ sampleId }: { sampleId: number }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      ·
      <button
        onClick={() => {
          reportSample(sampleId).catch((error: unknown) => {
            setProblem(errorMessage(error));
          });
        }}
        title="Opens a web page to say what is wrong with this sound"
        className="shrink-0 underline hover:text-ink"
      >
        Report
      </button>
      {problem && (
        <p role="alert" className="truncate text-red-400">
          {problem}
        </p>
      )}
    </>
  );
}

function previewSpeed(sample: Sample, change: string | null, projectBpm: number | null): string {
  if (change) return ` · Previewing at ${change}`;
  if (!isLoop(sample) || !sample.bpm || projectBpm === null) return "";
  return ` · Previewing at ${String(projectBpm)} BPM`;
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
