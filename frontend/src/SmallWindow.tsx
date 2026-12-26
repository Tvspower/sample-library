import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Glide } from "./Glide";
import { useFolderDrop } from "./imports/useFolderDrop";
import { ProjectSentence } from "./project/ProjectSentence";
import { focusProjectBpm, projectBpm } from "./project/useProject";
import { FilterLabels } from "./samples/FilterLabels";
import { FiltersButton } from "./samples/FiltersButton";
import { toQuery } from "./samples/filters";
import { KindPicker } from "./samples/KindPicker";
import { NoMatches } from "./samples/NoMatches";
import { SampleList } from "./samples/SampleList";
import { SearchBox } from "./samples/SearchBox";
import { SimilarTo } from "./samples/SimilarTo";
import { SmallFilters } from "./samples/SmallFilters";
import { useFilters } from "./samples/useFilters";
import { useNextList } from "./samples/useNextList";

/** Stays on top of FL Studio, for finding, playing and dragging a sound. */
export function SmallWindow() {
  const { filters, settled, change, findSimilar, setFilters, changeProject } = useFilters();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const timesShown = useTimesShown();
  const query = toQuery(settled);
  const { list, isLoading } = useNextList(query, settled, timesShown, true);
  useFolderDrop(() => {
    // Folders are added in the full window. This only notices sounds that are dropped back here.
  });

  return (
    <div className="flex h-screen flex-col overflow-clip">
      <header className="flex flex-col gap-2.5 bg-sidebar p-3.5">
        {/* A new key puts the cursor in the search box each time the window is shown. */}
        <div className="flex gap-2">
          <SearchBox
            key={timesShown}
            filters={filters}
            onChange={change}
            placeholder="Search or describe a sound"
            autoFocus
          />
          <FiltersButton
            open={filtersOpen}
            onClick={() => {
              setFiltersOpen(!filtersOpen);
            }}
          />
        </div>
        <KindPicker
          picked={filters.kind}
          onPick={(kind) => {
            change({ kind });
          }}
        />
        <div hidden={!filtersOpen} className="flex flex-col gap-2.5 folds">
          <SmallFilters filters={filters} onChange={change} />
          <h2 className="-mb-1.5 text-xs text-dim">My project</h2>
          <ProjectSentence
            small
            project={filters.project}
            onChange={changeProject}
            fits={filters.fitsProject}
            onFits={(fitsProject) => {
              change({ fitsProject });
            }}
          />
        </div>
        <Glide as="fold" gap={2.5}>
          {!filtersOpen && (
            <FilterLabels filters={filters} onChange={change} onProject={changeProject} />
          )}
        </Glide>
        <Glide as="fold" gap={2.5}>
          {filters.similar && (
            <SimilarTo
              filename={filters.similar.filename}
              onLeave={() => {
                change({ similar: null });
              }}
            />
          )}
        </Glide>
      </header>
      {/* The full window may have added or changed sounds since the last time. */}
      <div data-part="sounds" data-loading={isLoading || undefined}>
        <SampleList
          key={list.key}
          filters={list.query}
          first={list.first}
          version={timesShown}
          projectBpm={projectBpm(filters.project)}
          projectKey={filters.project.key}
          onFindSimilar={findSimilar}
          onSetBpm={() => {
            // The field can only be used while the filters are open.
            flushSync(() => {
              setFiltersOpen(true);
            });
            focusProjectBpm();
          }}
        >
          <NoMatches filters={list.filters} onChange={setFilters} />
        </SampleList>
      </div>
    </div>
  );
}

function useTimesShown(): number {
  const [times, setTimes] = useState(0);

  useEffect(() => {
    const listening = getCurrentWindow().listen("shown", () => {
      setTimes((count) => count + 1);
    });
    return () => {
      void listening.then((stop) => {
        stop();
      });
    };
  }, []);

  return times;
}
