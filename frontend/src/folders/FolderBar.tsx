import { useEffect, useState } from "react";
import { errorMessage, fetchFolders, type FolderPage } from "../api/client";

interface Props {
  /** The picked folder, or null for all of them. */
  path: string | null;
  onPick: (path: string | null) => void;
  /** Counts the sounds again when this changes. */
  version: string;
}

const BUTTON = "h-9 rounded-lg px-3 whitespace-nowrap";
// With fewer, all of them are in view.
const MANY_FOLDERS = 15;

/** Picks a pack, or a folder in it, to see only its sounds. */
export function FolderBar({ path, onPick, version }: Props) {
  const [page, setPage] = useState<FolderPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");

  useEffect(() => {
    const request = new AbortController();
    fetchFolders(path, request.signal)
      .then((found) => {
        setPage(found);
        setError(null);
      })
      .catch((reason: unknown) => {
        if (!request.signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      request.abort();
    };
  }, [path, version]);

  const pick = (folder: string | null) => {
    setName("");
    onPick(folder);
  };

  const folders = page?.folders ?? [];
  const wanted = name.trim().toLowerCase();
  const shown = folders.filter((folder) => folder.name.toLowerCase().includes(wanted));
  return (
    <section aria-label="Your folders" className="flex flex-col gap-2.5">
      <div className="flex min-h-9 flex-wrap items-center gap-1.5">
        <nav aria-label="Open folder" className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Crumb
            name="All folders"
            current={path === null}
            onClick={() => {
              pick(null);
            }}
          />
          {page?.parents.map((folder) => (
            <span key={folder.path} className="flex min-w-0 items-center gap-1.5">
              <span aria-hidden className="text-dim">
                ›
              </span>
              <Crumb
                name={folder.name}
                current={folder.path === path}
                onClick={() => {
                  pick(folder.path);
                }}
              />
            </span>
          ))}
        </nav>
        {(folders.length > MANY_FOLDERS || name) && (
          <input
            aria-label="Find a folder"
            placeholder="Find a folder"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            className="ml-auto h-9 w-48 rounded-lg bg-field px-3 placeholder:text-dim"
          />
        )}
      </div>
      {shown.length > 0 && (
        <div className="flex max-h-29 [@media(max-height:700px)]:max-h-19 flex-wrap gap-1.5 overflow-y-auto">
          {shown.map((folder) => (
            <button
              key={folder.path}
              aria-pressed={folder.path === path}
              title={folder.path}
              onClick={() => {
                pick(folder.path);
              }}
              className={`${BUTTON} max-w-60 truncate font-semibold ${
                folder.path === path ? "bg-ink text-window" : "bg-raised hover:bg-selected"
              }`}
            >
              {folder.name} <span className="font-normal">{folder.count.toLocaleString("en")}</span>
            </button>
          ))}
        </div>
      )}
      {wanted && shown.length === 0 && <p className="text-soft">No folder here has that name.</p>}
      {error && (
        <p role="alert" className="text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}

interface CrumbProps {
  name: string;
  current: boolean;
  onClick: () => void;
}

function Crumb({ name, current, onClick }: CrumbProps) {
  if (current) {
    return (
      <span aria-current="page" className="max-w-72 truncate text-xl font-bold">
        {name}
      </span>
    );
  }
  return (
    <button onClick={onClick} className="max-w-60 truncate text-soft underline hover:text-ink">
      {name}
    </button>
  );
}
