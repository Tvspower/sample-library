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
  fetchOriginal,
  fetchSamples,
  loadAhead,
  type OptionCount,
  recordDrag,
  type Sample,
  setFavorite,
} from "../api/client";
import { CollectMenu } from "../collections/CollectMenu";
import { MissingSound } from "../missing/MissingSound";
import { dragFile, watchMouseButton } from "./dragFile";
import { KindMenu, type KindOfSample } from "./KindMenu";
import { ListHeader } from "./ListHeader";
import { PlayerBar } from "./PlayerBar";
import { SampleRow } from "./SampleRow";
import { SmallPlayerBar } from "./SmallPlayerBar";
import { SmallRow } from "./SmallRow";
import { TagEditor } from "./TagEditor";
import { usePlayer } from "./usePlayer";
import { useRowDrag } from "./useRowDrag";
import { useSamplePages } from "./useSamplePages";

const ROW_HEIGHT = 42;
const SMALL_ROW_HEIGHT = 54;
// Enough rows that holding an arrow key does not outrun the loading.
const LOAD_AHEAD = 50;
// Holding an arrow key passes many sounds, which should not all be downloaded.
const REST_MS = 150;

interface Props {
  filters: string;
  /** Loops are played at this BPM. */
  projectBpm: number | null;
  /** The list loads its sounds again when this changes, and keeps its place. */
  version: number | string;
  /** Shown when no sound passes the filters. */
  children: ReactNode;
  /** A sound may now count for other filters. */
  onChanged?: () => void;
  onFindSimilar: (sample: Sample) => void;
  /** Without this, the list is drawn for the small window. */
  editing?: Editing;
}

interface Editing {
  /** The most common tags, for the tag editor. */
  tags: OptionCount[];
  collections: Collection[];
  /** Loads the collections again. */
  onCollect: () => Promise<void>;
  /** A missing sound was removed from the library. */
  onRemoved: () => void;
}

export function SampleList({
  filters,
  projectBpm,
  version,
  children,
  onChanged,
  onFindSimilar,
  editing,
}: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  // By how many rows the visible sounds moved. A new object for each time.
  const [shift, setShift] = useState({ rows: 0 });
  const [problem, setProblem] = useState<string | null>(null);
  /** About a drag of an online sound. */
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<"tags" | "collect" | null>(null);
  const player = usePlayer(projectBpm);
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
    {
      keep: () => [firstVisible(), selected].filter((index) => index !== null),
      onMoved: (moved) => {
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
  // eslint-disable-next-line react-hooks/incompatible-library -- the app does not use React Compiler
  const virtualizer = useVirtualizer({
    count: total ?? 0,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 10,
  });
  const rows = virtualizer.getVirtualItems();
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
        if (id != null) loadAhead(id).catch(() => undefined);
      }
    }, REST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [before, after]);

  const select = (index: number, position = 0) => {
    const sample = sampleAt(index);
    // Still loading. The next key press tries again.
    if (!sample) return;
    if (index !== selected) setPanel(null);
    setNotice(null);
    setSelected(index);
    virtualizer.scrollToIndex(index);
    if (sample.is_missing) player.stop();
    else player.play(sample, position);
  };

  const dragOriginal = async (sample: Sample, onDropped: () => void) => {
    if (!sample.is_online) {
      await dragFile(sample, onDropped);
      return;
    }
    setNotice(`Downloading ${sample.filename}…`);
    const button = watchMouseButton();
    try {
      const downloaded = await fetchOriginal(sample.id);
      replace(downloaded);
      // Windows would drop the file at once if the button is up already.
      if (button.isDown()) {
        setNotice(null);
        await dragFile(downloaded, onDropped);
      } else {
        setNotice(`${sample.filename} is ready. Drag it again.`);
      }
    } finally {
      button.stop();
    }
  };

  const drag = (sample: Sample) => {
    setProblem(null);
    // The press that starts a drag also plays the sound.
    player.stop();
    const remember = () => {
      recordDrag(sample.id).catch((reason: unknown) => {
        setProblem(`The sound could not be added to recently used: ${errorMessage(reason)}`);
      });
    };
    dragOriginal(sample, remember).catch((reason: unknown) => {
      setNotice(null);
      setProblem(`The sound could not be dragged: ${errorMessage(reason)}`);
    });
  };

  const press = useRowDrag(drag);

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
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      player.stop();
      setPanel(null);
      scroller.current?.focus();
      return;
    }
    // The arrow keys choose in a menu, and must not leave a half-finished edit.
    if (!total || panel || event.target instanceof HTMLSelectElement) return;
    if (event.key === "ArrowDown") {
      select(selected === null ? 0 : Math.min(selected + 1, total - 1));
    } else if (event.key === "ArrowUp") {
      select(Math.max((selected ?? 0) - 1, 0));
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
  const selectedSample = selected === null ? undefined : sampleAt(selected);
  return (
    <>
      <p role="status" className="px-5 py-3 text-sm text-soft">
        {error ?? problem ?? notice ?? summary(total, notCompared, filters)}
      </p>
      {total !== 0 && editing && <ListHeader />}
      <div
        ref={scroller}
        role="listbox"
        aria-label="Sounds"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto outline-none [scrollbar-gutter:stable]"
      >
        {total === 0 && filters && children}
        <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
          {rows.map((row) => (
            <div
              key={row.key}
              className="absolute inset-x-0"
              style={{ height: row.size, transform: `translateY(${String(row.start)}px)` }}
            >
              <Row
                sample={sampleAt(row.index)}
                selected={row.index === selected}
                progress={player.progress}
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
      {selectedSample && !editing && (
        <div className="relative shrink-0">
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
          <SmallPlayerBar
            sample={selectedSample}
            projectBpm={projectBpm}
            player={player}
            onDrag={() => {
              drag(selectedSample);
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
      {selectedSample?.is_missing && editing && (
        <MissingSound
          key={selectedSample.id}
          sample={selectedSample}
          onRemoved={editing.onRemoved}
        />
      )}
      {selectedSample && !selectedSample.is_missing && editing && (
        <div className="relative shrink-0">
          {panel === "collect" && (
            <CollectMenu
              key={`collect ${String(selectedSample.id)}`}
              sampleId={selectedSample.id}
              collections={editing.collections}
              onChange={editing.onCollect}
            />
          )}
          <PlayerBar
            key={selectedSample.id}
            sample={selectedSample}
            projectBpm={projectBpm}
            player={player}
            onDrag={() => {
              drag(selectedSample);
            }}
            onFindSimilar={() => {
              findSimilar(selectedSample);
            }}
            onEdit={() => {
              setPanel(panel === "tags" ? null : "tags");
            }}
            onCollect={() => {
              setPanel(panel === "collect" ? null : "collect");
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
