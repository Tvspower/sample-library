"""Gets the audio of shared sounds: a small preview to listen to, or the original to use."""

import hashlib
import re
import sqlite3
import threading
from itertools import count
from pathlib import Path

from app.db.samples import find_file
from app.shared.web import OnlineError, Web

PREVIEW_LIMIT_BYTES = 500_000_000
LONGEST_NAME = 120
_FORBIDDEN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = re.compile(r"(con|prn|aux|nul|com\d|lpt\d)(\..*)?", re.IGNORECASE)


class SharedFiles:
    def __init__(self, web: Web, previews: Path, originals: Path) -> None:
        self._web = web
        self._previews = previews
        self._originals = originals
        # The same sound can be asked for twice at once, for example loaded ahead and then played.
        self._locks = [threading.Lock() for _ in range(64)]

    def preview(self, connection: sqlite3.Connection, sample_id: int) -> Path | None:
        """Return a small version of the sound in Ogg Vorbis, or None if it is not shared."""
        place = _find(connection, sample_id)
        if place is None:
            return None
        path = self._previews / f"{place['sha256']}.ogg"
        with self._locks[sample_id % len(self._locks)]:
            if not path.exists():
                content = self._web.read_part(
                    f"{place['downloads']}{place['previews']}",
                    place["preview_start"],
                    place["preview_size"],
                )
                _save(path, content)
        return path

    def original(self, connection: sqlite3.Connection, sample_id: int) -> Path | None:
        """Return the sound's file. It is downloaded first if it is not on this computer.

        Downloaded files are never deleted by the app, because songs may use them.
        """
        with self._locks[sample_id % len(self._locks)]:
            if found := find_file(connection, sample_id):
                return found[0]
            place = _find(connection, sample_id)
            if place is None:
                return None
            content = self._web.read_part(
                f"{place['downloads']}{place['originals']}",
                place["original_start"],
                place["original_size"],
            )
            if hashlib.sha256(content).hexdigest() != place["sha256"]:
                raise OnlineError("The sound did not arrive intact. Try again.")
            path = self._save_original(content, place["filename"])
            stat = path.stat()
            with connection:
                connection.execute(
                    """
                    INSERT INTO sample_locations (sample_id, filepath, modified_ns)
                    VALUES (?, ?, ?) ON CONFLICT (filepath) DO UPDATE SET
                        sample_id = excluded.sample_id, modified_ns = excluded.modified_ns,
                        is_missing = 0
                    """,
                    (sample_id, str(path), stat.st_mtime_ns),
                )
            return path

    def _save_original(self, content: bytes, filename: str) -> Path:
        name = Path(safe_name(filename))
        for number in count(1):
            ending = f" ({number})" if number > 1 else ""
            path = self._originals / f"{name.stem}{ending}{name.suffix}"
            if not path.exists():
                _save(path, content)
                return path
            if path.stat().st_size == len(content) and path.read_bytes() == content:
                return path
        raise AssertionError  # count() never ends

    def remove_oldest_previews(self) -> None:
        """Keep the most recent ones. Those that are removed can be downloaded again."""
        files = [(path, path.stat()) for path in self._previews.glob("*.ogg")]
        total = sum(stat.st_size for _, stat in files)
        for path, stat in sorted(files, key=lambda file: file[1].st_mtime_ns):
            if total <= PREVIEW_LIMIT_BYTES:
                return
            path.unlink(missing_ok=True)
            total -= stat.st_size


def _find(connection: sqlite3.Connection, sample_id: int) -> sqlite3.Row | None:
    row: sqlite3.Row | None = connection.execute(
        """
        SELECT shared_sounds.*, sha256, filename, originals, previews, downloads
        FROM shared_sounds JOIN samples ON samples.id = sample_id
        JOIN shared_packs ON number = pack JOIN shared_library
        WHERE sample_id = ?
        """,
        (sample_id,),
    ).fetchone()
    return row


def _save(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f"{path.name}.part")
    partial.write_bytes(content)
    partial.replace(path)


def safe_name(filename: str) -> str:
    """The names come from the internet, so none may lead out of the folder."""
    name = Path(_FORBIDDEN.sub("_", filename).strip(" ."))
    stem = name.stem[:LONGEST_NAME].rstrip(" .") or "sound"
    if _RESERVED.fullmatch(stem):
        stem = f"_{stem}"
    return f"{stem}{name.suffix}"
