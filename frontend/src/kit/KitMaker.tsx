import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useEffectEvent, useState } from "react";
import { Glide } from "../Glide";
import { errorMessage, fetchAudio, fetchOriginal, recordDrag, type Sample } from "../api/client";
import { type Project, projectBpm } from "../project/useProject";
import { dragFiles, watchMouseButton } from "../samples/dragFiles";
import { Choice, Tempo } from "../samples/FilterSentence";
import { KEYS } from "../samples/keys";
import { PlayIcon } from "../samples/PlayButton";
import { usePlayer } from "../samples/usePlayer";
import { KitRow } from "./KitRow";
import { SaveKit } from "./SaveKit";
import { filled } from "./slots";
import { useBeat } from "./useBeat";
import type { KitState } from "./useKit";

const USUAL_BPM = 120;
const BETWEEN_SLIDES_MS = 50;
const BUTTON =
  "h-9 rounded-lg bg-raised px-3 whitespace-nowrap hover:bg-selected disabled:opacity-50";

/** About downloading or saving some sounds of a kit. */
interface Notice {
  about: Sample[];
  text: string;
}

interface Props {
  kit: KitState;
  project: Project;
  onProject: (changes: Partial<Project>) => void;
  /** The kit is in a new collection. */
  onSaved: () => void;
  onClose: () => void;
}

/** Takes the place of the list of sounds in the full window. */
export function KitMaker({ kit, project, onProject, onSaved, onClose }: Props) {
  const { pieces, kept } = kit;
  const parts = filled(pieces ?? []);
  const samples = parts.map(({ sample }) => sample);
  const beat = useBeat(parts, projectBpm(project) ?? USUAL_BPM);
  const player = usePlayer(null, "");
  const [lastPlayed, setLastPlayed] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Whether the whole kit was new, and not one swapped sound. */
  const [allNew, setAllNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const playOne = (sample: Sample, position = 0) => {
    setProblem(null);
    beat.stop();
    setLastPlayed(sample.id);
    player.play(sample, position);
  };
  const toggleBeat = () => {
    player.stop();
    if (beat.playing) beat.stop();
    else if (parts.length > 0) beat.start();
  };
  /** Downloads what is only online first. If that fails for one sound, none are dragged. */
  const dragSounds = async (samples: Sample[], onDropped: () => void) => {
    if (!samples.some((sample) => sample.is_online)) {
      await dragFiles(samples, onDropped);
      return;
    }
    const [first, another] = samples;
    const name = first && !another ? first.filename : null;
    setNotice({ about: samples, text: `Downloading ${name ?? "your kit"}…` });
    const button = watchMouseButton();
    try {
      const originals = await Promise.all(
        samples.map(async (sample) => {
          if (!sample.is_online) return sample;
          const downloaded = await fetchOriginal(sample.id);
          kit.update(downloaded);
          return downloaded;
        }),
      );
      // Windows would drop the files at once if the button is up already.
      if (button.isDown()) {
        setNotice(null);
        await dragFiles(originals, onDropped);
      } else {
        setNotice({ about: samples, text: `${name ?? "Your kit"} is ready. Drag it again.` });
      }
    } finally {
      button.stop();
    }
  };
  const drag = (samples: Sample[]) => {
    setProblem(null);
    setNotice(null);
    beat.stop();
    player.stop();
    const remember = () => {
      Promise.all(samples.map(({ id }) => recordDrag(id))).catch((reason: unknown) => {
        setProblem(`The kit could not be added to recently used: ${errorMessage(reason)}`);
      });
    };
    dragSounds(samples, remember).catch((reason: unknown) => {
      setNotice(null);
      setProblem(`The kit could not be dragged: ${errorMessage(reason)}`);
    });
  };

  const start = useEffectEvent(() => {
    if (!pieces) void kit.renew();
  });
  useEffect(() => {
    start();
  }, []);

  const online = parts.filter(({ sample }) => sample.is_online).map(({ sample }) => sample.id);
  const onlineIds = online.join();
  const loadAhead = useEffectEvent(() => {
    // Playing the sound tries again, and says so if that fails too.
    for (const id of online) fetchAudio(id).catch(() => undefined);
  });
  useEffect(() => {
    loadAhead();
  }, [onlineIds]);

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (saving) setSaving(false);
      else onClose();
    }
    if (event.key !== " " || event.target instanceof HTMLButtonElement) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
      return;
    }
    event.preventDefault();
    toggleBeat();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      handleKey(event);
    };
    window.addEventListener("keydown", listener);
    return () => {
      window.removeEventListener("keydown", listener);
    };
  }, []);

  const failed =
    player.failed && !beat.playing && parts.find(({ sample }) => sample.id === lastPlayed);
  const failure = failed
    ? `This sound could not be ${failed.sample.is_online ? "downloaded. Are you online?" : "played."}`
    : null;
  const shownProblem = problem ?? kit.error ?? beat.error ?? failure;
  // Another kit may have taken its place during the download.
  const isShown = ({ id }: Sample) => parts.some(({ sample }) => sample.id === id);
  const shownNotice = notice?.about.every(isShown) ? notice.text : null;
  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-7 py-5.5">
        <div className="flex items-center justify-between">
          <h2 className="text-2xl font-bold">Kit maker</h2>
          <button onClick={onClose} className={BUTTON}>
            Close
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-1.5 text-soft">
          Four sounds that go together, played at
          <Tempo
            label="Project BPM"
            value={project.bpm}
            placeholder={String(USUAL_BPM)}
            onType={(bpm) => {
              onProject({ bpm });
            }}
          />
          BPM, with a bass in
          <Choice
            label="Project key"
            value={project.key}
            onPick={(key) => {
              onProject({ key });
            }}
          >
            <option value="">any key</option>
            {KEYS.map((key) => (
              <option key={key}>{key}</option>
            ))}
          </Choice>
        </div>
        {shownProblem && (
          <p role="alert" className="text-red-400">
            {shownProblem}
          </p>
        )}
        {shownNotice && (
          <p role="status" className="text-soft">
            {shownNotice}
          </p>
        )}
        <ul className="flex flex-col gap-2">
          {pieces?.map(({ slot, sample }, index) => (
            <KitRow
              key={slot}
              slot={slot}
              sample={sample}
              kept={sample !== null && kept.includes(sample.id)}
              progress={player.playing && sample?.id === lastPlayed ? player.progress : undefined}
              sinceHit={beat.playing ? () => beat.sinceHit(slot) : undefined}
              slideDelay={allNew ? index * BETWEEN_SLIDES_MS : 0}
              onPlay={(position) => {
                if (sample) playOne(sample, position);
              }}
              onDrag={() => {
                if (sample) drag([sample]);
              }}
              onKeep={() => {
                if (sample) kit.toggleKept(sample.id);
              }}
              onSwap={() => {
                setAllNew(false);
                void kit.swap(slot).then((swapped) => {
                  // During the beat, the new sound joins in.
                  if (swapped && !beat.playing) playOne(swapped);
                });
              }}
            />
          ))}
        </ul>
        {pieces && parts.length === 0 && (
          <p className="text-soft">
            Kits are made from sounds that are tagged. If Klank is still tagging your library, try
            again in a moment.
          </p>
        )}
      </div>
      <footer
        aria-label="Kit"
        className="relative flex shrink-0 items-center gap-2 bg-bar px-5 py-3.5"
      >
        <button
          aria-label={beat.playing ? "Stop the kit" : "Play the kit"}
          disabled={parts.length === 0}
          onClick={toggleBeat}
          className="mr-2 grid size-14 shrink-0 place-items-center rounded-full bg-ink text-window disabled:opacity-50"
        >
          <PlayIcon playing={beat.playing} />
        </button>
        <button
          disabled={parts.length > 0 && parts.every(({ sample }) => kept.includes(sample.id))}
          onClick={() => {
            player.stop();
            setAllNew(true);
            void kit.renew();
          }}
          className={`${BUTTON} h-11 px-5 font-semibold`}
        >
          New kit
        </button>
        <button disabled={!kit.canGoBack} onClick={kit.goBack} className={`${BUTTON} h-11`}>
          Back
        </button>
        <button
          aria-expanded={saving}
          disabled={parts.length === 0}
          onClick={() => {
            setSaving(!saving);
          }}
          className={`${BUTTON} h-11`}
        >
          Save kit
        </button>
        <Glide as="rise" className="absolute inset-x-0 top-0 z-10">
          {saving && (
            <SaveKit
              samples={samples}
              onSaved={(name) => {
                setSaving(false);
                setProblem(null);
                setNotice({ about: samples, text: `Saved as “${name}”, under Collections.` });
                onSaved();
              }}
            />
          )}
        </Glide>
        {isTauri() && parts.length > 0 && (
          <div
            draggable
            onDragStart={(event) => {
              event.preventDefault();
              drag(samples);
            }}
            className="ml-auto flex h-14 shrink-0 cursor-grab items-center rounded-xl bg-ink px-5 font-bold text-window"
          >
            Drag the whole kit
          </div>
        )}
      </footer>
    </main>
  );
}
