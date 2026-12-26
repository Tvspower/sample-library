"""Finds the sounds and tags that Klank already has on this computer, so nothing is done twice."""

import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from app.db.database import DatabaseTooNewError, connect, migrate

COLLECTED = "Collected Sounds"


def klank_library() -> Path | None:
    """The library of the installed app, whose installer remembers its folder in the registry."""
    if sys.platform != "win32":
        return None
    import winreg

    for name in ("Klank", "Sample Library"):
        try:
            folder = winreg.QueryValue(winreg.HKEY_CURRENT_USER, rf"Software\{name}\{name}")
        except OSError:
            continue
        library = Path(folder) / "data" / "library.db"
        if library.is_file():
            return library
    return None


def find_collection(folder: Path, klank: Path | None) -> Path:
    """This folder, or the collection that was added to Klank if there is none here yet."""
    if klank is None or (folder / "sounds.jsonl").is_file():
        return folder
    with closing(_open_read_only(klank)) as library:
        imported = [Path(row[0]) for row in library.execute("SELECT folder FROM imports")]
    for candidate in imported:
        for collection in (candidate, candidate / COLLECTED):
            if (collection / "sounds.jsonl").is_file():
                return collection
    return folder


def copy_tags(klank: Path, root: Path, target: Path) -> bool:
    """Start with a copy of Klank's library that only has the collected sounds.

    Klank's own library is only read. False means that a newer Klank made it.
    """
    credits_file = root / "sounds.jsonl"
    if not credits_file.is_file():
        return False
    with credits_file.open(encoding="utf-8") as lines:
        collected = {json.loads(line)["sha256"] for line in lines}
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(f"{target.name}.part")
    partial.unlink(missing_ok=True)
    with closing(_open_read_only(klank)) as source, closing(sqlite3.connect(partial)) as copy:
        source.backup(copy)
    try:
        with closing(connect(partial)) as copy:
            migrate(copy)
            _keep_only(copy, collected, f"{root}{os.sep}")
    except DatabaseTooNewError:
        partial.unlink()
        return False
    partial.replace(target)
    return True


def _keep_only(library: sqlite3.Connection, collected: set[str], folder: str) -> None:
    with library:
        library.execute("CREATE TEMP TABLE collected (sha256 TEXT PRIMARY KEY)")
        library.executemany("INSERT INTO collected VALUES (?)", [(sha,) for sha in collected])
        library.execute(
            "DELETE FROM samples WHERE sha256 NOT IN (SELECT sha256 FROM temp.collected)"
        )
        # Copies elsewhere on the computer are the user's own business.
        library.execute(
            "DELETE FROM sample_locations"
            " WHERE substr(filepath, 1, length(:folder)) <> :folder COLLATE NOCASE",
            {"folder": folder},
        )
        library.execute("DELETE FROM imports")
        library.execute("DELETE FROM collections")


def _open_read_only(library: Path) -> sqlite3.Connection:
    return sqlite3.connect(f"{library.as_uri()}?mode=ro", uri=True)
