import os
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel

from app.api.dependencies import Database
from app.search.filters import path_range

router = APIRouter(prefix="/folders")


class Folder(BaseModel):
    path: str
    name: str


class FolderCount(Folder):
    count: int
    """The sounds in it and in its own folders."""


class FolderPage(BaseModel):
    parents: list[Folder]
    """The folders around this one, from the outside in, and this one last."""
    folders: list[FolderCount]
    """What is in it. For a folder without folders, those beside it."""


@router.get("")
def read_folder(database: Database, path: str | None = None) -> FolderPage:
    """List the folders to choose from, by what the library knows. Does not read the disk."""
    roots = _imported_folders(database)
    # With one imported folder, choosing it would only be an extra step.
    only_root = roots[0] if len(roots) == 1 else None
    if path is None or path == only_root:
        return FolderPage(parents=[], folders=_choices(database, only_root, roots))

    root = next((root for root in roots if Path(path).is_relative_to(root)), None)
    if root is None:
        # Its import was removed.
        return FolderPage(parents=[], folders=_choices(database, only_root, roots))
    chain = [Path(path), *Path(path).parents]
    chain = chain[: chain.index(Path(root)) + 1]
    around = str(chain[1]) if len(chain) > 1 else None
    folders = _inside(database, path) or _choices(database, around, roots)
    return FolderPage(
        parents=[
            Folder(path=str(folder), name=_name(str(folder)))
            for folder in reversed(chain)
            if str(folder) != only_root
        ],
        folders=folders,
    )


def _imported_folders(database: Database) -> list[str]:
    folders = [row["folder"] for row in database.execute("SELECT folder FROM imports")]
    return [
        folder
        for folder in folders
        if not any(Path(folder).is_relative_to(other) for other in folders if other != folder)
    ]


def _choices(database: Database, folder: str | None, roots: list[str]) -> list[FolderCount]:
    if folder is not None:
        return _inside(database, folder)
    choices = []
    for root in roots:
        [count] = database.execute(
            "SELECT count(DISTINCT sample_id) FROM sample_locations"
            " WHERE filepath >= ? AND filepath < ?",
            path_range(root),
        ).fetchone()
        choices.append(FolderCount(path=root, name=_name(root), count=count))
    return sorted(choices, key=_by_name)


def _inside(database: Database, folder: str) -> list[FolderCount]:
    start, end = path_range(folder)
    rows = database.execute(
        """
        SELECT substr(rest, 1, instr(rest, ?) - 1) AS name, count(DISTINCT sample_id) AS count
        FROM (
            SELECT sample_id, substr(filepath, ?) AS rest FROM sample_locations
            WHERE filepath >= ? AND filepath < ?
        )
        WHERE instr(rest, ?) > 0 GROUP BY 1
        """,
        (os.sep, len(start) + 1, start, end, os.sep),
    )
    return sorted((FolderCount(path=start + row["name"], **row) for row in rows), key=_by_name)


def _name(folder: str) -> str:
    # A whole drive, such as "D:\", has no name.
    return Path(folder).name or folder


def _by_name(folder: Folder) -> str:
    return folder.name.casefold()
