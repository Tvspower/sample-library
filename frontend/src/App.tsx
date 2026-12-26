import { isTauri } from "@tauri-apps/api/core";
import { useState } from "react";
import { AppName } from "./AppName";
import { type Import, startImport } from "./api/client";
import { AnalysisBar } from "./analysis/AnalysisBar";
import { useAnalysis } from "./analysis/useAnalysis";
import { CollectionBar } from "./collections/CollectionBar";
import { useCollections } from "./collections/useCollections";
import { FolderBar } from "./folders/FolderBar";
import { Glide } from "./Glide";
import { startChosen } from "./imports/ImportPanel";
import { ImportProgress } from "./imports/ImportProgress";
import { useFolderDrop } from "./imports/useFolderDrop";
import { useImports } from "./imports/useImports";
import { KitMaker } from "./kit/KitMaker";
import { useKit } from "./kit/useKit";
import { KitMakerButton } from "./KitMakerButton";
import { MissingNotice } from "./missing/MissingNotice";
import { useMissingCount } from "./missing/useMissingCount";
import { ProjectSentence } from "./project/ProjectSentence";
import { focusProjectBpm, projectBpm } from "./project/useProject";
import { filtersInUse, isRanked, NO_FILTERS, toQuery } from "./samples/filters";
import { FilterSentence } from "./samples/FilterSentence";
import { KindList } from "./samples/KindList";
import { NoMatches } from "./samples/NoMatches";
import { PlacePicker } from "./samples/PlacePicker";
import { type ListPlace, SampleList } from "./samples/SampleList";
import { SimilarTo } from "./samples/SimilarTo";
import { SearchBox } from "./samples/SearchBox";
import { SortChoice } from "./samples/SortChoice";
import { useCounts } from "./samples/useCounts";
import { useFilters } from "./samples/useFilters";
import { useNextList } from "./samples/useNextList";
import { EmptyLibrary, NotOpened, Opening } from "./Screens";
import { Settings } from "./settings/Settings";
import { SettingsButton } from "./SettingsButton";
import { SharedProgress } from "./shared/SharedProgress";
import { type SharedLibrary, useSharedLibrary } from "./shared/useSharedLibrary";
import { smoothly } from "./smoothly";
import { SmallWindowButton } from "./SmallWindowButton";
import { UpdateNotice } from "./UpdateNotice";

export function App() {
  const folders = useImports();
  const { imports, error, refresh, problem, run } = folders;
  const shared = useSharedLibrary();
  const dropping = useFolderDrop((paths) => {
    void run(() => {
      const [folder, another] = paths;
      if (!folder || another) throw new Error("Drop one folder at a time.");
      return startImport(folder);
    });
  });

  let content;
  if (imports === null || shared.status === null) {
    content = error ? <NotOpened error={error} onRetry={() => void refresh()} /> : <Opening />;
  } else if (imports.length === 0 && ["off", "failed"].includes(shared.status.state)) {
    content = (
      <EmptyLibrary
        problem={problem ?? shared.problem}
        onUseShared={() => void shared.turn(true)}
        onChoose={(choice) => void run(() => startChosen(choice))}
      />
    );
  } else {
    content = <Library {...folders} imports={imports} shared={shared} />;
  }
  return (
    <>
      {content}
      <Glide as="rise" className="pointer-events-none fixed inset-0 z-20">
        {dropping && (
          <div className="absolute inset-3 grid place-items-center rounded-2xl border-2 border-dashed border-ink bg-window/90 text-2xl font-bold">
            Drop the folder to add its sounds
          </div>
        )}
      </Glide>
    </>
  );
}

interface LibraryProps extends Omit<ReturnType<typeof useImports>, "refresh"> {
  imports: Import[];
  shared: SharedLibrary;
}

function Library({ imports, shared, running, error, problem, run, started }: LibraryProps) {
  const { filters, settled, change, findSimilar, setFilters, changeProject } = useFilters();
  const query = toQuery(settled);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [kitOpen, setKitOpen] = useState(false);
  // Only set while the settings or the kit maker are open instead of the list.
  const [listPlace, setListPlace] = useState<(ListPlace & { list: string }) | null>(null);
  const kit = useKit(filters.project.key);
  const [updateChecks, setUpdateChecks] = useState(0);

  // Changes when the backend found sounds by itself, or found that some are gone.
  const found = imports
    .filter(({ status }) => status !== "running")
    .map(({ files_total, files_added }) => `${String(files_total)}+${String(files_added)}`)
    .join();
  const tagging = useAnalysis(running, found);
  const [removed, setRemoved] = useState(0);
  const [changes, setChanges] = useState(0);
  const hasNewSounds = imports.some((item) => item.status === "running" && item.files_added > 0);
  const libraryVersion = [started, running, hasNewSounds, removed].join("/");
  // With this, the list keeps its place. A new libraryVersion starts it again.
  const online = shared.status?.sounds ?? 0;
  const soundsVersion = [
    found,
    tagging.analysis?.analyzed ?? 0,
    // Not each time that some were added, because there are thousands.
    shared.status?.state,
    online > 0,
  ].join("/");
  // The sidebar shows what every kind would give, so the picked kind is left out.
  const { counts, tags } = useCounts(
    toQuery({
      ...settled,
      kind: null,
      description: null,
      similar: null,
      sort: "",
      search: settled.description ? "" : settled.search,
    }),
    `${libraryVersion}/${soundsVersion}/${String(changes)}`,
  );

  const missing = useMissingCount(`${libraryVersion}/${found}`);
  const collected = useCollections(libraryVersion);
  const { place } = filters;
  const collection =
    place.view === "collections"
      ? collected.collections?.find(({ id }) => id === place.id)
      : undefined;
  const pickCollection = (id: number | null) => {
    change({ place: { view: "collections", id } });
  };

  const behindSettings = kitOpen ? "kit" : "sounds";
  const show = (page: "sounds" | "kit" | "settings") => {
    smoothly("page", () => {
      setSettingsOpen(page === "settings");
      if (page !== "settings") setKitOpen(page === "kit");
    });
  };

  const hasList = !(place.view === "collections" && place.id === null);
  const { list, isLoading } = useNextList(
    `${libraryVersion}/${query}`,
    settled,
    soundsVersion,
    hasList && !settingsOpen && !kitOpen,
  );

  const failed = imports.reduce((sum, { files_failed }) => sum + files_failed, 0);
  const sidebar = (
    <aside className="flex w-60 shrink-0 flex-col bg-sidebar px-2.5 pb-3.5">
      <AppName />
      <KindList
        counts={counts}
        type={settled.type}
        // The settings or the kit maker are open instead of a kind.
        picked={settingsOpen || kitOpen ? undefined : filters.kind}
        onPick={(kind) => {
          change({ kind });
          if (settingsOpen || kitOpen) show("sounds");
        }}
      />
      <div className="mt-3 flex flex-col gap-2">
        <UpdateNotice checks={updateChecks} />
        <KitMakerButton
          open={kitOpen && !settingsOpen}
          onClick={() => {
            show(settingsOpen || !kitOpen ? "kit" : "sounds");
          }}
        />
        <div className="flex items-start gap-2">
          <SettingsButton
            open={settingsOpen}
            onClick={() => {
              show(settingsOpen ? behindSettings : "settings");
            }}
          />
          {isTauri() && <SmallWindowButton />}
        </div>
        {failed > 0 && !running && (
          <p className="px-3 text-sm text-amber-400">
            {failed === 1 ? "1 file" : `${failed.toLocaleString("en")} files`} could not be added.
            See Settings.
          </p>
        )}
      </div>
    </aside>
  );

  // The list of sounds goes away, so that its keys do not play sounds behind the settings.
  if (settingsOpen) {
    return (
      <div className="flex h-screen overflow-clip">
        {sidebar}
        <Settings
          imports={imports}
          shared={shared}
          tagging={tagging}
          running={running}
          problem={error ?? problem}
          onRun={run}
          onUpdateFound={() => {
            setUpdateChecks((count) => count + 1);
          }}
          onClose={() => {
            show(behindSettings);
          }}
        />
      </div>
    );
  }
  if (kitOpen) {
    return (
      <div className="flex h-screen overflow-clip">
        {sidebar}
        <KitMaker
          kit={kit}
          project={filters.project}
          onProject={changeProject}
          onSaved={() => void collected.refresh()}
          onClose={() => {
            show("sounds");
          }}
        />
      </div>
    );
  }
  return (
    <div className="flex h-screen overflow-clip">
      {sidebar}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-col gap-3 px-5 pt-3.5">
          <div className="flex flex-wrap gap-2">
            <SearchBox filters={filters} onChange={change} />
            <PlacePicker
              view={place.view}
              hasOnline={online > 0}
              onPick={(view) => {
                if (view === "collections") pickCollection(collected.collections?.[0]?.id ?? null);
                else if (view === "folders") change({ place: { view, path: null } });
                else change({ place: { view } });
              }}
            />
          </div>
          <Glide as="fold" gap={3}>
            {place.view === "folders" && (
              <FolderBar
                path={place.path}
                onPick={(path) => {
                  change({ place: { view: "folders", path } });
                }}
                version={`${libraryVersion}/${found}`}
              />
            )}
          </Glide>
          <Glide as="fold" gap={3}>
            {place.view === "collections" && collected.collections && (
              <CollectionBar
                collections={collected.collections}
                picked={collection}
                onPick={pickCollection}
                onChange={collected.refresh}
                version={`${soundsVersion}/${String(changes)}`}
                onOpenKit={(saved) => {
                  kit.open(saved);
                  show("kit");
                }}
              />
            )}
          </Glide>
          <div className="flex items-center gap-3">
            <FilterSentence filters={filters} counts={counts} tags={tags} onChange={change} />
            {filtersInUse(filters).length > 0 && (
              <button
                onClick={() => {
                  setFilters({ ...NO_FILTERS, place, sort: filters.sort, seed: filters.seed });
                }}
                className="shrink-0 underline"
              >
                Clear all
              </button>
            )}
          </div>
          <ProjectSentence
            project={filters.project}
            onChange={changeProject}
            fits={filters.fitsProject}
            onFits={(fitsProject) => {
              change({ fitsProject });
            }}
          />
          <Glide as="fold" gap={3}>
            {filters.similar && (
              <SimilarTo
                filename={filters.similar.filename}
                onLeave={() => {
                  change({ similar: null });
                }}
              />
            )}
          </Glide>
        </div>
        {(error ?? problem ?? collected.error) && (
          <p role="alert" className="px-5 pt-3 text-red-400">
            {error ?? problem ?? collected.error}
          </p>
        )}
        {imports
          .filter(({ status }) => status === "running")
          .map((item) => (
            <ImportProgress key={item.id} item={item} />
          ))}
        <MissingNotice
          count={missing}
          open={place.view === "missing"}
          importing={running}
          onShow={() => {
            setFilters({ ...NO_FILTERS, place: { view: "missing" } });
          }}
          onClose={() => {
            change({ place: { view: "all" } });
          }}
          onChoose={(choice) => void run(() => startChosen(choice))}
        />
        <SharedProgress status={shared.status} />
        <AnalysisBar analysis={tagging.analysis} error={tagging.error} onChange={tagging.update} />
        {/* On the line that says how many sounds there are. It is not part of the list, which starts
            again when the order changes, so that the keyboard can go on choosing. */}
        {!isRanked(filters) && hasList && (
          <div className="relative z-1 h-0">
            <div className="absolute top-1 right-5 flex items-center gap-1.5 bg-window text-sm">
              <SortChoice filters={filters} onChange={change} />
            </div>
          </div>
        )}
        {/* A new key starts a fresh list: for each search or filter, when an import starts, when it
            has found its first sounds, and when it ends. Old answers are then never shown. */}
        {!hasList ? (
          <p className="px-5 py-10 text-soft">
            Collections keep sounds together, for a track or a mood. Make your first one above.
          </p>
        ) : (
          <div data-part="sounds" data-loading={isLoading || undefined}>
            <SampleList
              key={list.key}
              // Another list, such as after picking a kind in the sidebar, starts at its top.
              start={listPlace?.list === list.key ? listPlace : null}
              onPlace={(place) => {
                setListPlace(place && { ...place, list: list.key });
              }}
              filters={list.query}
              first={list.first}
              projectBpm={projectBpm(filters.project)}
              projectKey={filters.project.key}
              version={soundsVersion}
              onChanged={() => {
                setChanges((count) => count + 1);
              }}
              onFindSimilar={findSimilar}
              onSetBpm={focusProjectBpm}
              editing={{
                tags,
                collections: collected.collections ?? [],
                onCollect: async () => {
                  await collected.refresh();
                  setChanges((count) => count + 1);
                },
                onShowFolder: (path) => {
                  setFilters({ ...NO_FILTERS, place: { view: "folders", path } });
                },
                onMakeKit: (sample) => {
                  void kit.startFrom(sample);
                  show("kit");
                },
                onRemoved: () => {
                  setRemoved((count) => count + 1);
                },
              }}
            >
              <NoMatches filters={list.filters} onChange={setFilters} />
            </SampleList>
          </div>
        )}
      </main>
    </div>
  );
}
