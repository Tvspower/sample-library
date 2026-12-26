"""Copies collections into a normal folder that FL Studio's browser can show."""

import re
import shutil
import sqlite3
from dataclasses import dataclass, field
from itertools import count
from pathlib import Path

from app.analysis.clues import read_clues
from app.db.samples import read_samples
from app.shared.files import SharedFiles
from app.shared.web import OnlineError

NOT_IN_FILE_NAMES = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
RESERVED_NAMES = re.compile(r"(CON|PRN|AUX|NUL|COM\d|LPT\d)(\..*)?", re.IGNORECASE)
# Windows and most of its programs cannot open longer paths.
LONGEST_PATH = 259


@dataclass(frozen=True)
class FailedCopy:
    filename: str
    error: str


@dataclass
class CopyResult:
    path: Path
    copied: int = 0
    already_there: int = 0
    failed: list[FailedCopy] = field(default_factory=list)


def last_folder(connection: sqlite3.Connection) -> str | None:
    """Return the folder that was copied to last."""
    row = connection.execute(
        "SELECT folder FROM fl_studio_copies ORDER BY id DESC LIMIT 1"
    ).fetchone()
    return row["folder"] if row else None


def copy_collection(
    connection: sqlite3.Connection, collection_id: int, folder: Path, files: SharedFiles
) -> CopyResult:
    """Copy the sounds that are not in the collection's subfolder yet. Existing files stay as is."""
    subfolder = _subfolder(connection, collection_id, folder)
    result = CopyResult(folder / subfolder)
    result.path.mkdir(parents=True, exist_ok=True)
    sample_ids = [
        row["sample_id"]
        for row in connection.execute(
            "SELECT sample_id FROM collection_samples WHERE collection_id = ?", (collection_id,)
        )
    ]
    for sample_id in sample_ids:
        [sample] = read_samples(connection, [sample_id])
        if sample["filepath"] is None and not sample["is_online"]:
            continue  # An edited version replaced it, and it is not shown in the collection.
        try:
            if _copy_sound(connection, sample, collection_id, folder, subfolder, files):
                result.copied += 1
            else:
                result.already_there += 1
        except OnlineError as error:
            result.failed.append(FailedCopy(sample["filename"], str(error)))
        except OSError as error:
            result.failed.append(FailedCopy(sample["filename"], error.strerror or str(error)))
    return result


def _copy_sound(
    connection: sqlite3.Connection,
    sample: sqlite3.Row,
    collection_id: int,
    folder: Path,
    subfolder: str,
    files: SharedFiles,
) -> bool:
    """Return False when the sound was copied before."""
    earlier = connection.execute(
        """
        SELECT id, filename FROM fl_studio_copies
        WHERE sample_id = ? AND folder = ? AND subfolder = ?
        """,
        (sample["id"], str(folder), subfolder),
    ).fetchone()
    if earlier and (folder / subfolder / earlier["filename"]).exists():
        return False

    source = files.original(connection, sample["id"])
    if source is None:
        raise FileNotFoundError(None, "The sound's file could not be found.")
    # A copy that was deleted comes back under its old name, which saved projects look for.
    target = (
        folder / subfolder / earlier["filename"]
        if earlier
        else _free_path(folder / subfolder, sample)
    )
    partial = target.with_name("unfinished copy.part")
    try:
        shutil.copyfile(source, partial)
    except OSError:
        partial.unlink(missing_ok=True)
        raise
    if not earlier:
        with connection:
            connection.execute(
                """
                INSERT INTO fl_studio_copies
                    (sample_id, collection_id, folder, subfolder, filename)
                VALUES (?, ?, ?, ?, ?)
                """,
                (sample["id"], collection_id, str(folder), subfolder, target.name),
            )
    partial.rename(target)
    return True


def _subfolder(connection: sqlite3.Connection, collection_id: int, folder: Path) -> str:
    """Keep the subfolder of an earlier copy, even if the collection has a new name since."""
    earlier = connection.execute(
        "SELECT subfolder FROM fl_studio_copies WHERE collection_id = ? AND folder = ?",
        (collection_id, str(folder)),
    ).fetchone()
    if earlier:
        return str(earlier["subfolder"])
    collection = connection.execute(
        "SELECT name FROM collections WHERE id = ?", (collection_id,)
    ).fetchone()
    name = _folder_name(collection["name"])
    for number in count(2):
        # Another collection had this name when it was copied.
        taken = connection.execute(
            """
            SELECT 1 FROM fl_studio_copies
            WHERE folder = ? AND subfolder = ? AND collection_id IS NOT NULL
            """,
            (str(folder), name),
        ).fetchone()
        if not taken:
            break
        name = f"{_folder_name(collection['name'])} ({number})"
    return name


def _folder_name(name: str) -> str:
    # Windows drops dots and spaces at the end. Without them, ".." is not a way out either.
    cleaned = NOT_IN_FILE_NAMES.sub("_", name).rstrip(". ")
    return f"_{cleaned}" if not cleaned or RESERVED_NAMES.fullmatch(cleaned) else cleaned


def _free_path(directory: Path, sample: sqlite3.Row) -> Path:
    original = Path(sample["filename"])
    known = _tempo_and_key(sample)
    for number in count(1):
        ending = known + (f" ({number})" if number > 1 else "") + original.suffix
        room = LONGEST_PATH - len(str(directory)) - 1 - len(ending)
        if room < 1:
            raise OSError(None, "The path of the folder is too long.")
        path = directory / (original.stem[:room] + ending)
        if not path.exists():
            return path
    raise AssertionError  # count() never ends


def _tempo_and_key(sample: sqlite3.Row) -> str:
    """Return what the name does not say yet. The name is final, so guesses are left out."""
    name = read_clues(Path(Path(sample["filename"]).stem), Path())
    known = ""
    if sample["bpm"] and not sample["bpm_unsure"] and sample["bpm"] != name.bpm:
        known += f" - {sample['bpm']:g} BPM"
    if sample["key"] and not sample["key_unsure"]:
        root, mode = sample["key"].split(" ")
        if (root, mode) != name.key:
            known += f" - {root}{'m' if mode == 'minor' else 'maj'}"
    return known
