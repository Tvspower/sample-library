"""Imports a folder from this computer. The audio stays where it is and is only read."""

import logging
import os
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from itertools import batched
from pathlib import Path
from typing import NamedTuple

from app.ingest.audio_file import (
    AUDIO_SUFFIXES,
    AudioFile,
    UnreadableAudioError,
    read_audio_file,
)
from app.ingest.credits import CREDITS_FILE, import_credits
from app.search.words import index_outdated

BATCH_SIZE = 50
# Holds the app's own copies of loops, which would show up as new sounds.
# It is named here because the sound collector imports too, without the package that makes copies.
MATCHED_FOLDER = "Matched by Klank"
# Windows and most of its programs cannot open longer paths, unless a setting allows it.
LONGEST_WINDOWS_PATH = 259

# A file's size and time of its last change.
type Stamp = tuple[int, int]


class Changes(NamedTuple):
    has_new_sounds: bool
    # Some files could not be read yet, such as one that is still being copied.
    is_unfinished: bool


logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Failure:
    filepath: str
    error: str


@dataclass(frozen=True)
class KnownFile:
    file_size: int
    modified_ns: int | None
    is_missing: bool


def start_import(connection: sqlite3.Connection, folder: Path) -> int:
    """Create the folder's import, or start its earlier one again."""
    with connection:
        row = connection.execute(
            """
            INSERT INTO imports (folder) VALUES (?)
            ON CONFLICT (folder) DO UPDATE SET
                status = 'running', error = NULL,
                files_total = NULL, files_done = 0, files_added = 0
            RETURNING id
            """,
            # resolve() would turn a mapped drive letter into a network path.
            (os.path.abspath(folder),),  # noqa: PTH100
        ).fetchone()
        import_id: int = row["id"]
        connection.execute("DELETE FROM import_failures WHERE import_id = ?", (import_id,))
    return import_id


def run_import(
    connection: sqlite3.Connection, import_id: int, should_stop: Callable[[], bool]
) -> None:
    """Import every new or changed file. Files that are already in the library are skipped."""
    row = connection.execute("SELECT folder FROM imports WHERE id = ?", (import_id,)).fetchone()
    folder = Path(row["folder"])
    if not folder.is_dir():
        _finish(connection, import_id, "failed", "The folder could not be found.")
        return

    paths, scan_failures = find_audio_files(folder)
    known = _known_files(connection, folder)
    with connection:
        connection.execute(
            "UPDATE imports SET files_total = ? WHERE id = ?", (len(paths), import_id)
        )
        _save_failures(connection, import_id, scan_failures)

    for batch in batched(paths, BATCH_SIZE, strict=False):
        # Files are read before the write starts, so a slow disk never locks the database.
        done = 0
        files: list[AudioFile] = []
        failures: list[Failure] = []
        for path in batch:
            if should_stop():
                break
            result = _read_if_changed(path, known.get(str(path)))
            if isinstance(result, AudioFile):
                files.append(result)
            elif isinstance(result, Failure):
                failures.append(result)
            done += 1
        with connection:
            added = sum(_save_file(connection, file) for file in files)
            _save_failures(connection, import_id, failures)
            connection.execute(
                """
                UPDATE imports SET files_done = files_done + ?, files_added = files_added + ?
                WHERE id = ?
                """,
                (done, added, import_id),
            )
        if done < len(batch):
            _finish(connection, import_id, "stopped")
            return

    # A subfolder that could not be opened hides its files, which does not mean they are gone.
    if not scan_failures:
        _mark_missing(connection, known.keys() - {str(path) for path in paths})
    _import_credits(connection, import_id, folder)
    # The next search would do this too, but then the user would wait for it.
    index_outdated(connection)
    _finish(connection, import_id, "finished")


def import_changes(
    connection: sqlite3.Connection,
    import_id: int,
    tried: dict[Path, Stamp],
    settle: Callable[[], object],
    should_stop: Callable[[], bool],
) -> Changes:
    """Bring a finished import up to date, without starting it again.

    Files that cannot be read are kept in `tried`, so that they are only read again after a change.
    """
    row = connection.execute("SELECT folder FROM imports WHERE id = ?", (import_id,)).fetchone()
    if row is None:
        return Changes(has_new_sounds=False, is_unfinished=False)
    folder = Path(row["folder"])
    # The folder may be on a drive that is not plugged in.
    if not folder.is_dir():
        return Changes(has_new_sounds=False, is_unfinished=False)
    paths, scan_failures = find_audio_files(folder)
    known = _known_files(connection, folder)
    changed: dict[Path, Stamp] = {}
    for path in paths:
        if should_stop():
            return Changes(has_new_sounds=False, is_unfinished=True)
        stamp = _stamp(path)
        if stamp and stamp != tried.get(path) and not _is_unchanged(known.get(str(path)), stamp):
            changed[path] = stamp
    # An empty folder is more likely a drive or network problem than a deleted library.
    if paths and not scan_failures:
        gone = known.keys() - {str(path) for path in paths}
        _mark_missing(connection, {path for path in gone if not known[path].is_missing})
    if changed:
        # A file that is still being copied has other values after this, and waits for next time.
        settle()

    added = 0
    is_unfinished = False
    for batch in batched(changed, BATCH_SIZE, strict=False):
        files: list[AudioFile] = []
        failures: list[Failure] = []
        read: list[Path] = []
        for path in batch:
            if should_stop():
                break
            if _stamp(path) != changed[path]:
                is_unfinished = True
                continue
            try:
                file = read_audio_file(path)
            except OSError:
                # Such as a file that another program is still writing.
                is_unfinished = True
                continue
            except UnreadableAudioError as error:
                failures.append(_failure(path, error))
                tried[path] = changed[path]
            else:
                files.append(file)
            read.append(path)
        with connection:
            connection.execute("BEGIN IMMEDIATE")
            # The user may have removed the folder while its files were read.
            if not connection.execute(
                "SELECT 1 FROM imports WHERE id = ?", (import_id,)
            ).fetchone():
                return Changes(added > 0, is_unfinished=False)
            added += sum(_save_file(connection, file) for file in files)
            connection.executemany(
                "DELETE FROM import_failures WHERE import_id = ? AND filepath = ?",
                [(import_id, str(path)) for path in read],
            )
            _save_failures(connection, import_id, failures)
        if should_stop():
            return Changes(added > 0, is_unfinished=True)

    with connection:
        connection.execute(
            """
            UPDATE imports SET files_total = ?1, files_done = ?1, files_added = files_added + ?2
            WHERE id = ?3 AND status = 'finished' AND (files_total IS NOT ?1 OR ?2 > 0)
            """,
            (len(paths), added, import_id),
        )
    if changed:
        _import_credits(connection, import_id, folder)
        index_outdated(connection)
    return Changes(added > 0, is_unfinished)


def _stamp(path: Path) -> Stamp | None:
    try:
        # SQLite cannot store the few Windows file names that are not valid text.
        str(path).encode()
        stat = path.stat()
    except (OSError, UnicodeEncodeError):
        return None
    return stat.st_size, stat.st_mtime_ns


def _is_unchanged(known: KnownFile | None, stamp: Stamp) -> bool:
    return (
        known is not None and not known.is_missing and stamp == (known.file_size, known.modified_ns)
    )


def find_audio_files(folder: Path) -> tuple[list[Path], list[Failure]]:
    failures: list[Failure] = []

    def record(error: OSError) -> None:
        failures.append(_failure(Path(error.filename), error))

    paths = [
        Path(directory, name)
        for directory, _, names in os.walk(folder, onerror=record)
        if MATCHED_FOLDER not in Path(directory).parts
        for name in names
        # Zips made on a Mac hold a "._" companion for each file, which is not audio.
        if Path(name).suffix.lower() in AUDIO_SUFFIXES and not name.startswith("._")
    ]
    return sorted(paths), failures


def _import_credits(connection: sqlite3.Connection, import_id: int, folder: Path) -> None:
    for credits_file in folder.rglob(CREDITS_FILE):
        try:
            unreadable = import_credits(connection, credits_file)
        except OSError as error:
            failure = _failure(credits_file, error)
        else:
            if not unreadable:
                continue
            failure = Failure(str(credits_file), f"Unreadable lines: {unreadable}")
        with connection:
            _save_failures(connection, import_id, [failure])


def _known_files(connection: sqlite3.Connection, folder: Path) -> dict[str, KnownFile]:
    prefix = os.path.join(folder, "")  # noqa: PTH118 - Path drops the trailing separator
    rows = connection.execute(
        """
        SELECT filepath, file_size, modified_ns, is_missing
        FROM sample_locations JOIN samples ON samples.id = sample_id
        WHERE substr(filepath, 1, length(?1)) = ?1
        """,
        (prefix,),
    )
    return {
        row["filepath"]: KnownFile(row["file_size"], row["modified_ns"], bool(row["is_missing"]))
        for row in rows
    }


def _read_if_changed(path: Path, known: KnownFile | None) -> AudioFile | Failure | None:
    try:
        # SQLite stores text as UTF-8, and Windows allows a few file names that UTF-8 does not.
        str(path).encode()
        if known and not known.is_missing:
            stat = path.stat()
            if (stat.st_size, stat.st_mtime_ns) == (known.file_size, known.modified_ns):
                return None
        return read_audio_file(path)
    except (OSError, UnicodeEncodeError, UnreadableAudioError) as error:
        return _failure(path, error)


def _failure(path: Path, error: Exception) -> Failure:
    filepath = str(path).encode(errors="replace").decode()
    message = error.strerror if isinstance(error, OSError) and error.strerror else str(error)
    if isinstance(error, FileNotFoundError) and len(filepath) > LONGEST_WINDOWS_PATH:
        # Windows only says that the file does not exist.
        message = (
            f"The path is longer than {LONGEST_WINDOWS_PATH} characters. Move it to a shorter one."
        )
    logger.warning("Could not import %s: %s", filepath, message)
    return Failure(filepath, message)


def _save_file(connection: sqlite3.Connection, file: AudioFile) -> bool:
    """Save where the sound is. Return False when the library already had the same audio."""
    inserted = connection.execute(
        """
        INSERT INTO samples (sha256, filename, duration_ms, sample_rate, channels, file_size)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (sha256) DO NOTHING
        """,
        (
            file.sha256,
            file.path.name,
            file.duration_ms,
            file.sample_rate,
            file.channels,
            file.file_size,
        ),
    )
    connection.execute(
        """
        INSERT INTO sample_locations (sample_id, filepath, modified_ns)
        SELECT id, ?, ? FROM samples WHERE sha256 = ?
        ON CONFLICT (filepath) DO UPDATE SET
            sample_id = excluded.sample_id, modified_ns = excluded.modified_ns, is_missing = 0
        """,
        (str(file.path), file.modified_ns, file.sha256),
    )
    if inserted.rowcount == 0:
        _mark_moved(connection, file)
    return inserted.rowcount == 1


def _mark_moved(connection: sqlite3.Connection, file: AudioFile) -> None:
    """Mark the sound's other files that are gone, so that this one is used instead.

    A whole folder that moved is not marked missing, because it could be on an unplugged drive.
    """
    rows = connection.execute(
        """
        SELECT filepath FROM sample_locations JOIN samples ON samples.id = sample_id
        WHERE sha256 = ? AND NOT is_missing
        """,
        (file.sha256,),
    ).fetchall()
    connection.executemany(
        "UPDATE sample_locations SET is_missing = 1 WHERE filepath = ?",
        [(row["filepath"],) for row in rows if not Path(row["filepath"]).is_file()],
    )


def _save_failures(connection: sqlite3.Connection, import_id: int, failures: list[Failure]) -> None:
    connection.executemany(
        "INSERT OR REPLACE INTO import_failures VALUES (?, ?, ?)",
        [(import_id, failure.filepath, failure.error) for failure in failures],
    )


def _mark_missing(connection: sqlite3.Connection, filepaths: set[str]) -> None:
    with connection:
        connection.executemany(
            "UPDATE sample_locations SET is_missing = 1 WHERE filepath = ?",
            [(filepath,) for filepath in filepaths],
        )


def _finish(
    connection: sqlite3.Connection, import_id: int, status: str, error: str | None = None
) -> None:
    with connection:
        connection.execute(
            "UPDATE imports SET status = ?, error = ? WHERE id = ?", (status, error, import_id)
        )
