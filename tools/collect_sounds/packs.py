"""Puts sounds together in large files, because GitHub allows only 1,000 files per release.

Each sound lies in its pack unchanged, so Klank can fetch just that part of the file.
"""

import hashlib
import sqlite3
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from itertools import batched
from pathlib import Path

import soundfile

from app.db.samples import find_file
from app.ingest.audio_file import UnreadableAudioError
from app.waveform import compute_peaks
from licenses import allowed_license
from previews import make_preview

# GitHub takes files of up to 2 GiB.
PACK_BYTES = 1_900_000_000
SOUNDS_AT_ONCE = 50

STATE = """
CREATE TABLE IF NOT EXISTS packs (
    number INTEGER PRIMARY KEY,
    release TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS packed (
    sha256 TEXT PRIMARY KEY,
    pack INTEGER NOT NULL REFERENCES packs (number),
    original_start INTEGER NOT NULL,
    original_size INTEGER NOT NULL,
    preview_start INTEGER NOT NULL,
    preview_size INTEGER NOT NULL,
    peaks BLOB NOT NULL
) STRICT;
"""


@dataclass(frozen=True)
class PackedSound:
    sha256: str
    original_start: int
    original_size: int
    preview_start: int
    preview_size: int
    peaks: bytes


@dataclass(frozen=True)
class Pack:
    number: int
    originals: Path
    previews: Path
    sounds: list[PackedSound]


def open_state(path: Path) -> sqlite3.Connection:
    """Remembers which sounds are online already, so another run only adds the new ones."""
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    connection.executescript(STATE)
    return connection


def shareable_sounds(library: sqlite3.Connection) -> dict[int, str]:
    """The id and hash of each tagged sound that every one of its sources lets us share.

    Someone may have put their own files in the folder. Those have no source.
    """
    refused: set[int] = set()
    sounds: dict[int, str] = {}
    for row in library.execute(
        """
        SELECT samples.id, sha256, license_id, license_url FROM samples
        JOIN sample_sources ON sample_id = samples.id JOIN sources ON sources.id = source_id
        WHERE status = 'analyzed' ORDER BY samples.id
        """
    ):
        license = allowed_license(row["license_url"])
        if license is None or license.id != row["license_id"]:
            refused.add(row["id"])
        sounds[row["id"]] = row["sha256"]
    return {id: sha256 for id, sha256 in sounds.items() if id not in refused}


def make_packs(
    library: sqlite3.Connection, state: sqlite3.Connection, folder: Path, pack_bytes: int
) -> Iterator[Pack]:
    """Make one pack at a time. The caller uploads and saves it before asking for the next.

    The same sounds always give the same packs, so an interrupted upload can continue.
    """
    done = {row["sha256"] for row in state.execute("SELECT sha256 FROM packed")}
    waiting = [
        (id, sha256) for id, sha256 in shareable_sounds(library).items() if sha256 not in done
    ]
    folder.mkdir(parents=True, exist_ok=True)
    files = _read(library, waiting)
    first = next(files, None)
    while first:
        number = state.execute("SELECT coalesce(max(number), 0) + 1 FROM packs").fetchone()[0]
        originals = folder / f"originals-{number:04}.pack"
        previews = folder / f"previews-{number:04}.pack"
        sounds: list[PackedSound] = []
        with originals.open("wb") as original_file, previews.open("wb") as preview_file:
            while first and (
                not sounds or original_file.tell() + len(first.original) <= pack_bytes
            ):
                sounds.append(
                    PackedSound(
                        first.sha256,
                        original_file.tell(),
                        len(first.original),
                        preview_file.tell(),
                        len(first.preview),
                        first.peaks,
                    )
                )
                original_file.write(first.original)
                preview_file.write(first.preview)
                first = next(files, None)
        yield Pack(number, originals, previews, sounds)
        originals.unlink()
        previews.unlink()


def save_pack(state: sqlite3.Connection, pack: Pack, release: str) -> None:
    with state:
        state.execute("INSERT INTO packs VALUES (?, ?)", (pack.number, release))
        state.executemany(
            "INSERT INTO packed VALUES (?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    sound.sha256,
                    pack.number,
                    sound.original_start,
                    sound.original_size,
                    sound.preview_start,
                    sound.preview_size,
                    sound.peaks,
                )
                for sound in pack.sounds
            ],
        )


@dataclass(frozen=True)
class _File:
    sha256: str
    original: bytes
    preview: bytes
    peaks: bytes


def _read(library: sqlite3.Connection, sounds: list[tuple[int, str]]) -> Iterator[_File]:
    with ThreadPoolExecutor() as pool:
        for batch in batched(sounds, SOUNDS_AT_ONCE, strict=False):
            # The database is only used here, because a connection cannot serve several threads.
            found = [(find_file(library, id), sha256) for id, sha256 in batch]
            for file in pool.map(_read_one, [(f[0], sha256) for f, sha256 in found if f]):
                if file:
                    yield file


def _read_one(sound: tuple[Path, str]) -> _File | None:
    path, sha256 = sound
    try:
        original = path.read_bytes()
        # Its license belongs to the file as it was collected, not to whatever is there now.
        if hashlib.sha256(original).hexdigest() != sha256:
            raise UnreadableAudioError("the file has changed since it was tagged")
        return _File(sha256, original, make_preview(path), compute_peaks(path))
    except (OSError, UnreadableAudioError, soundfile.LibsndfileError) as error:
        print(f"\n  Left out {path.name}: {error}")
        return None
