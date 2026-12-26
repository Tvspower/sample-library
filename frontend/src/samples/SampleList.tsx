import { isTauri } from "@tauri-apps/api/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type Collection,
  correctSample,
  errorMessage,
  fetchAudio,
  fetchOriginal,
  fetchSamples,
  makeMatchedCopy,
  type OptionCount,
  recordDrag,
  recordDrags,
  type Sample,
  setFavorite,
  setFavorites,
} from "../api/client";
import { CollectMenu } from "../collections/CollectMenu";
import { folderOf } from "../folders/paths";
import { Glide } from "../Glide";
import { MissingSound } from "../missing/MissingSound";
import { findFlStudioFolder } from "../collections/flStudioFolderChoice";
import { type Match, matchOf } from "../project/match";
import { dragFiles, watchMouseButton } from "./dragFiles";
import { KindMenu, type KindOfSample } from "./KindMenu";
import { ListHeader } from "./ListHeader";
import { PickedBar } from "./PickedBar";
import { PickedCollect } from "./PickedCollect";
import { PickedTags } from "./PickedTags";
import { PlayerBar } from "./PlayerBar";
import { SampleRow } from "./SampleRow";
import { SmallPlayerBar } from "./SmallPlayerBar";
import { SmallRow } from "./SmallRow";
import { shownName } from "./shownName";
import { TagEditor } from "./TagEditor";
import { usePicked } from "./usePicked";
import { usePlayback } from "./usePlayback";
import { usePlayer } from "./usePlayer";
import { useRowDrag } from "./useRowDrag";
import type { FirstPage } from "./useNextList";
import { useSamplePages } from "./useSamplePages";

const ROW_HEIGHT = 42;
const SMALL_ROW_HEIGHT = 54;
// Enough rows that holding an arrow key does not outrun the loading.
const LOAD_AHEAD = 50;
// Holding an arrow key passes many sounds, which should not all be downloaded.
const REST_MS = 150;

/** Where the user was in the list. */
export interface ListPlace {
  scrollTop: number;
  selected: { index: number; id: number } | null;
}

interface Props {
  filters: string;
  /** The first sounds, if they are loaded already. */
  first: FirstPage | null;
  /** Where the list starts, such as where it was before the settings were opened. */
  start?: ListPlace | null;
  /** Called with the last place when the list goes away, and with null when it is there. */
  onPlace?: (place: ListPlace | null) => void;
  /** Loops are played at this BPM. */
  projectBpm: number | null;
  /** Loops are played and dragged in this key. Empty for any key. */
  projectKey: string;
  /** The list loads its sounds again when this changes, and keeps its place. */
  version: number | string;
  /** Shown when no sound passes the filters. */
  children: ReactNode;
  /** A sound may now count for other filters. */
  onChanged?: () => void;
  onFindSimilar: (sample: Sample) => void;
  /** Takes the user to the field for the project's BPM. */
  onSetBpm: () => void;
  /** Without this, the list is drawn for the small window. */
  editing?: Editing;
}

interface Editing {
  /** The most common tags, for the tag editor. */
  tags: OptionCount[];
  collections: Collection[];
  /** Loads the collections again. */
  onCollect: () => Promise<void>;
  /** Shows the sounds in this folder. */
  onShowFolder: (path: string) => void;
  onMakeKit: (sample: Sample) => void;
  /** A missing sound was removed from the library. */
  onRemoved: () => void;
}

/** The path of a copy that fits the project. */
async function copyOf({ id }: Sample, match: Match): Promise<string> {
  return makeMatchedCopy(id, match, await findFlStudioFolder());
}

export function SampleList({
  filters,
  first: firstPage,
  start,
  onPlace,
  projectBpm,
  projectKey,
  version,
  children,
  onChanged,
  onFindSimilar,
  onSetBpm,
  editing,
}: Props) {
  const [selected, setSelected] = useState(start?.selected?.index ?? null);
  // Until its page is loaded, it is not sure that the same sound is still there.
  const [expected, setExpected] = useState(start?.selected ?? null);
  // By how many rows the visible sounds moved. A new object for each time.
  const [shift, setShift] = useState({ rows: 0 });
  const [problem, setProblem] = useState<string | null>(null);
  /** About a drag of an online sound. */
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<"tags" | "collect" | null>(null);
  const player = usePlayer(projectBpm, projectKey);
  const [{ matchLoops }] = usePlayback();
  const scroller = useRef<HTMLDivElement>(null);
  const rowHeight = editing ? ROW_HEIGHT : SMALL_ROW_HEIGHT;

  /** At the top of the list, new sounds may push the others down. */
  const firstVisible = () => {
    const top = scroller.current?.scrollTop ?? 0;
    return top > 0 ? Math.floor(top / rowHeight) : null;
  };
  const { total, notCompared, error, refreshes, sampleAt, loadRange, replace } = useSamplePages(
    filters,
    version,
    firstPage,
    {
      keep: () => [firstVisible(), selected].filter((index) => index !== null),
      onMoved: (moved) => {
        forgetAnchor();
        const top = firstVisible();
        const newTop = top === null ? null : moved.get(top);
        if (top !== null && newTop != null) setShift({ rows: newTop - top });
        // The user may have picked another sound in the meantime, which stays picked.
        setSelected((current) => {
          const index = current === null ? undefined : moved.get(current);
          return index === undefined ? current : index;
        });
        if (selected !== null && moved.get(selected) === null) {
          setPanel(null);
          player.stop();
        }
      },
    },
  );
  const { picked, toggle, pickRange, pickAll, clearPicked, updatePicked, forgetAnchor } = usePicked(
    {
      filters,
      sampleAt,
      onProblem: setProblem,
    },
  );
  // eslint-disable-next-line react-hooks/incompatible-library -- the app does not use React Compiler
  const virtualizer = useVirtualizer({
    count: total ?? 0,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  });
  const [fadesIn] = useState(!firstPage);
  const rows = virtualizer.getVirtualItems();

  const arrived = expected && sampleAt(expected.index);
  if (arrived) {
    setExpected(null);
    if (selected === expected.index && arrived.id !== expected.id) setSelected(null);
  }
  useEffect(() => {
    // The selected sound may be far from the visible ones, which are loaded below.
    if (expected && total) loadRange(expected.index, expected.index);
  }, [expected, total, loadRange]);

  const isLoaded = total !== null;
  const startTop = useRef(start?.scrollTop ?? 0);
  useLayoutEffect(() => {
    if (isLoaded && scroller.current) scroller.current.scrollTop = startTop.current;
  }, [isLoaded]);

  const lastPlace = useRef<ListPlace>({ scrollTop: 0, selected: null });
  const selectedId = selected === null ? undefined : sampleAt(selected)?.id;
  useEffect(() => {
    lastPlace.current.selected =
      selected === null || selectedId === undefined ? null : { index: selected, id: selectedId };
  }, [selected, selectedId]);
  const reportPlace = useEffectEvent((place: ListPlace | null) => {
    onPlace?.(place);
  });
  useEffect(() => {
    const place = lastPlace.current;
    reportPlace(null);
    return () => {
      reportPlace(place);
    };
  }, []);

  const first = rows.at(0)?.index;
  const last = rows.at(-1)?.index;

  useEffect(() => {
    if (first === undefined || last === undefined || !total) return;
    loadRange(Math.max(first - LOAD_AHEAD, 0), Math.min(last + LOAD_AHEAD, total - 1));
  }, [first, last, total, loadRange, refreshes]);

  // Before the browser draws, so the visible sounds do not jump.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop += shift.rows * rowHeight;
  }, [shift, rowHeight]);

  // The editor takes room from the list, which must not hide the sound being edited.
  const listHeight = virtualizer.scrollRect?.height;
  useEffect(() => {
    if (panel === "tags" && selected !== null) virtualizer.scrollToIndex(selected);
  }, [panel, selected, listHeight, virtualizer]);

  // The neighbors of the selected sound are likely to be played next.
  const [before, after] = [-1, 1].map((step) => {
    const neighbor = selected === null ? undefined : sampleAt(selected + step);
    return neighbor?.is_online ? neighbor.id : null;
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const id of [after, before]) {
        // Playing the sound tries again, and says so if that fails too.
        if (id != null) fetchAudio(id).catch(() => undefined);
      }
    }, REST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [before, after]);

  const select = (index: number, position = 0, extend = false) => {
    const sample = sampleAt(index);
    // Still loading. The next key press tries again.
    if (!sample) return;
    if (index !== selected) setPanel(null);
    setNotice(null);
    if (extend) pickRange(selected ?? index, index);
    else clearPicked();
    setSelected(index);
    virtualizer.scrollToIndex(index);
    if (sample.is_missing) player.stop();
    else player.play(sample, position);
  };

  const matchFor = (sample: Sample) =>
    matchLoops ? matchOf(sample, projectBpm, projectKey) : null;

  /** Downloads what is only online first, and makes a copy that fits the project if there is a match. */
  const dragSounds = async (samples: Sample[], match: Match | null, onDropped: () => void) => {
    const online = samples.filter((sample) => sample.is_online);
    if (online.length === 0 && !match) {
      await dragFiles(samples, onDropped);
      return;
    }
    const [first] = online;
    const name =
      first && online.length === 1 ? shownName(first.filename) : `${String(online.length)} sounds`;
    if (first) setNotice(`Downloading ${name}…`);
    const button = watchMouseButton();
    try {
      const originals = await Promise.all(
        samples.map(async (sample) => {
          if (!sample.is_online) return sample;
          const downloaded = await fetchOriginal(sample.id);
          replace(downloaded);
          updatePicked([downloaded]);
          return downloaded;
        }),
      );
      const [loop] = originals;
      const paths = match && loop ? [await copyOf(loop, match)] : undefined;
      // Windows would drop the files at once if the button is up already.
      if (button.isDown()) {
        setNotice(null);
        await dragFiles(originals, onDropped, paths);
      } else if (match) {
        setNotice("The copy for your project is ready. Drag it again.");
      } else {
        setNotice(
          online.length === 1
            ? `${name} is ready. Drag it again.`
            : `${name} are ready. Drag them again.`,
        );
      }
    } finally {
      button.stop();
    }
  };

  const dragOne = (sample: Sample, original = false) => {
    setProblem(null);
    // The press that starts a drag also plays the sound.
    player.stop();
    const remember = () => {
      recordDrag(sample.id).catch((reason: unknown) => {
        setProblem(`The sound could not be added to recently used: ${errorMessage(reason)}`);
      });
    };
    dragSounds([sample], original ? null : matchFor(sample), remember).catch((reason: unknown) => {
      setNotice(null);
      setProblem(`The sound could not be dragged: ${errorMessage(reason)}`);
    });
  };

  const dragPicked = () => {
    const found = [...picked.values()].filter((sample) => !sample.is_missing);
    setProblem(null);
    player.stop();
    const remember = () => {
      recordDrags(found.map(({ id }) => id)).catch((reason: unknown) => {
        setProblem(`The sounds could not be added to recently used: ${errorMessage(reason)}`);
      });
    };
    dragSounds(found, null, remember).catch((reason: unknown) => {
      setNotice(null);
      setProblem(`The sounds could not be dragged: ${errorMessage(reason)}`);
    });
  };

  const press = useRowDrag((sample) => {
    if (picked.has(sample.id)) dragPicked();
    else dragOne(sample);
  });

  const showPickedChanged = (changed: Sample[]) => {
    replace(...changed);
    updatePicked(changed);
    onChanged?.();
  };

  const favoritePicked = (favorite: boolean) => {
    const changed = [...picked.values()].map((sample) => ({ ...sample, is_favorite: favorite }));
    setProblem(null);
    setFavorites([...picked.keys()], favorite)
      .then(() => {
        showPickedChanged(changed);
      })
      .catch((reason: unknown) => {
        setProblem(`The favorites could not be saved: ${errorMessage(reason)}`);
      });
  };

  const isPicked = (index: number) => {
    const sample = sampleAt(index);
    return sample !== undefined && picked.has(sample.id);
  };

  /** Ctrl and Shift pick several sounds, as in File Explorer. Returns whether that was all. */
  const pickWithMouse = (index: number, event: MouseEvent) => {
    const sample = sampleAt(index);
    if (!sample || event.button !== 0) return false;
    if (event.shiftKey) {
      pickRange(selected ?? index, index);
    } else if (event.ctrlKey) {
      const others = selected === null ? undefined : sampleAt(selected);
      if (!toggle(sample, others)) {
        setSelected(null);
        return true;
      }
    } else {
      // Pressing a picked sound may start a drag of all of them. A click ends the picking.
      return picked.size > 1 && picked.has(sample.id) && !isControl(event.target);
    }
    player.stop();
    setPanel(null);
    setSelected(index);
    return true;
  };

  const showCorrected = (sample: Sample) => {
    replace(sample);
    onChanged?.();
  };

  const saveKind = (id: number, { category, sub_category }: KindOfSample) => {
    setProblem(null);
    correctSample(id, { category, sub_category })
      .then(showCorrected)
      .catch((reason: unknown) => {
        setProblem(`The kind could not be saved: ${errorMessage(reason)}`);
      });
  };

  const toggleFavorite = (sample: Sample) => {
    setProblem(null);
    const changed = { ...sample, is_favorite: !sample.is_favorite };
    setFavorite(sample.id, changed.is_favorite)
      .then(() => {
        // It stays in the list of favorites for now, so a wrong click is easy to undo.
        replace(changed);
        onChanged?.();
      })
      .catch((reason: unknown) => {
        setProblem(`The favorite could not be saved: ${errorMessage(reason)}`);
      });
  };

  const findSimilar = (sample: Sample) => {
    setProblem(null);
    // Asked first, so that the list stays when this sound cannot be compared yet.
    fetchSamples(`similar=${String(sample.id)}`, 1, 0, new AbortController().signal)
      .then(() => {
        onFindSimilar(sample);
      })
      .catch((reason: unknown) => {
        setProblem(`Similar sounds could not be found: ${errorMessage(reason)}`);
      });
  };

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.ctrlKey && event.key === "a" && total && !panel && !isTyping(event.target)) {
      event.preventDefault();
      player.stop();
      pickAll(total);
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      player.stop();
      setPanel(null);
      clearPicked();
      scroller.current?.focus();
      return;
    }
    // The arrow keys choose in a menu, and must not leave a half-finished edit.
    if (!total || panel || event.target instanceof HTMLSelectElement) return;
    const extend = event.shiftKey && !isTyping(event.target);
    if (event.key === "ArrowDown") {
      select(selected === null ? 0 : Math.min(selected + 1, total - 1), 0, extend);
    } else if (event.key === "ArrowUp") {
      select(Math.max((selected ?? 0) - 1, 0), 0, extend);
    } else if (event.key === " " && !isControl(event.target) && selected !== null) {
      select(selected);
    } else {
      return;
    }
    event.preventDefault();
    // Otherwise the next Space would press the button that was clicked last, not replay the sound.
    if (document.activeElement instanceof HTMLButtonElement) scroller.current?.focus();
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

  const Row = editing ? SampleRow : SmallRow;
  const selectedSample = selected === null || picked.size > 0 ? undefined : sampleAt(selected);
  const selectedFolder = selectedSample?.filepath ? folderOf(selectedSample.filepath) : null;
  return (
    <>
      <p role="status" className="px-5 py-3 text-sm text-soft">
        {error ?? problem ?? notice ?? summary(total, notCompared, filters)}
      </p>
      {total !== 0 && editing && <ListHeader />}
      <div
        ref={scroller}
        onScroll={(event) => {
          lastPlace.current.scrollTop = event.currentTarget.scrollTop;
        }}
        role="listbox"
        aria-label="Sounds"
        aria-multiselectable
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto outline-none [scrollbar-gutter:stable]"
      >
        {total === 0 && filters && children}
        <div
          // A new one fades in when the sounds are there.
          key={String(isLoaded)}
          className={`relative ${fadesIn ? "motion-safe:animate-appear" : ""}`}
          style={{ height: virtualizer.getTotalSize() }}
        >
          {rows.map((row) => (
            <div
              key={row.key}
              className="absolute inset-x-0 select-none"
              style={{ height: row.size, transform: `translateY(${String(row.start)}px)` }}
              onMouseDownCapture={(event) => {
                // Otherwise the row would play its sound, which ends the picking.
                if (pickWithMouse(row.index, event.nativeEvent)) event.stopPropagation();
              }}
              onClick={(event) => {
                const plain = !event.ctrlKey && !event.shiftKey && !isControl(event.target);
                if (plain && picked.size > 1 && isPicked(row.index)) select(row.index);
              }}
            >
              <Row
                sample={sampleAt(row.index)}
                selected={picked.size > 0 ? isPicked(row.index) : row.index === selected}
                progress={row.index === selected && player.playing ? player.progress : undefined}
                onSelect={(position) => {
                  select(row.index, position);
                }}
                onPress={(event) => {
                  const sample = sampleAt(row.index);
                  if (sample && !sample.is_missing && isTauri()) press(sample, event);
                }}
                onFavorite={() => {
                  const sample = sampleAt(row.index);
                  if (sample) toggleFavorite(sample);
                }}
              />
            </div>
          ))}
        </div>
      </div>
      {picked.size > 0 && (
        <div className="motion-safe:animate-arrive relative shrink-0">
          <Glide as="fold">
            {editing && panel === "tags" && (
              <PickedTags
                sampleIds={[...picked.keys()]}
                tags={editing.tags}
                onSaved={(changed) => {
                  showPickedChanged(changed);
                  setPanel(null);
                  scroller.current?.focus();
                }}
                onClose={() => {
                  setPanel(null);
                  scroller.current?.focus();
                }}
              />
            )}
          </Glide>
          <Glide as="rise" className="absolute inset-x-0 top-0 z-10">
            {editing && panel === "collect" && (
              <PickedCollect
                sampleIds={[...picked.keys()]}
                collections={editing.collections}
                onChange={editing.onCollect}
              />
            )}
          </Glide>
          <PickedBar
            samples={[...picked.values()]}
            small={!editing}
            ownTempo={[...picked.values()].some((sample) => {
              const match = matchFor(sample);
              return match !== null && (match.speed !== 1 || match.semitones !== 0);
            })}
            onDrag={dragPicked}
            onFavorite={favoritePicked}
            onPanel={(opened) => {
              setPanel(panel === opened ? null : opened);
            }}
            onClear={() => {
              setPanel(null);
              clearPicked();
            }}
          />
        </div>
      )}
      {selectedSample && !editing && (
        <div className="motion-safe:animate-arrive relative shrink-0">
          <Glide as="rise" className="absolute inset-x-0 top-0 z-10">
            {panel === "tags" && (
              <KindMenu
                sample={selectedSample}
                onPick={(kind) => {
                  saveKind(selectedSample.id, kind);
                  setPanel(null);
                  scroller.current?.focus();
                }}
              />
            )}
          </Glide>
          <SmallPlayerBar
            sample={selectedSample}
            projectBpm={projectBpm}
            player={player}
            match={matchFor(selectedSample)}
            onSetBpm={onSetBpm}
            onDrag={(original) => {
              dragOne(selectedSample, original);
            }}
            onFindSimilar={() => {
              findSimilar(selectedSample);
            }}
            pickingKind={panel === "tags"}
            onPickKind={() => {
              setPanel(panel === "tags" ? null : "tags");
            }}
          />
        </div>
      )}
      <Glide as="fold">
        {selectedSample && editing && panel === "tags" && (
          <TagEditor
            key={`editor ${String(selectedSample.id)}`}
            sampleId={selectedSample.id}
            tags={editing.tags}
            onSaved={showCorrected}
            onClose={() => {
              setPanel(null);
              scroller.current?.focus();
            }}
          />
        )}
      </Glide>
      {selectedSample?.is_missing && editing && (
        <MissingSound
          key={selectedSample.id}
          sample={selectedSample}
          onRemoved={editing.onRemoved}
        />
      )}
      {selectedSample && !selectedSample.is_missing && editing && (
        <div className="motion-safe:animate-arrive relative shrink-0">
          <Glide as="rise" className="absolute inset-x-0 top-0 z-10">
            {panel === "collect" && (
              <CollectMenu
                key={`collect ${String(selectedSample.id)}`}
                sampleId={selectedSample.id}
                collections={editing.collections}
                onChange={editing.onCollect}
              />
            )}
          </Glide>
          <PlayerBar
            key={selectedSample.id}
            sample={selectedSample}
            projectBpm={projectBpm}
            player={player}
            match={matchFor(selectedSample)}
            onSetBpm={onSetBpm}
            onDrag={(original) => {
              dragOne(selectedSample, original);
            }}
            onFindSimilar={() => {
              findSimilar(selectedSample);
            }}
            folder={selectedFolder}
            onShowFolder={() => {
              if (selectedFolder !== null) editing.onShowFolder(selectedFolder);
            }}
            onEdit={() => {
              setPanel(panel === "tags" ? null : "tags");
            }}
            onCollect={() => {
              setPanel(panel === "collect" ? null : "collect");
            }}
            onMakeKit={() => {
              editing.onMakeKit(selectedSample);
            }}
            onConfirmKind={() => {
              saveKind(selectedSample.id, selectedSample);
            }}
          />
        </div>
      )}
    </>
  );
}

function isControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, button, summary") !== null;
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement;
}

function summary(total: number | null, notCompared: number, filters: string): string {
  if (total === null) return "Loading…";
  if (total === 0 && !filters) return "No sounds yet.";
  const sounds = total === 1 ? "1 sound" : `${total.toLocaleString("en")} sounds`;
  const params = new URLSearchParams(filters);
  const description = params.get("description");
  let order = "";
  if (params.has("similar")) order = ", the closest first";
  else if (description) order = `, best matches for “${description}” first`;
  const missing =
    notCompared > 0 ? `. ${notCompared.toLocaleString("en")} more could not be compared yet.` : "";
  return sounds + order + missing;
}
