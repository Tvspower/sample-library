"""Writes the list of the shared library: one database with everything but the audio.

Klank reads this file, so changing the tables means raising FORMAT and teaching Klank both.
"""

import gzip
import hashlib
import json
import shutil
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from app.search.filters import BPM, CATEGORY, KEY_MODE, KEY_ROOT, SAMPLE_TYPE, SUB_CATEGORY

FORMAT = 1
LIST_NAME = "list.db.gz"
MANIFEST_NAME = "library.json"

TABLES = """
CREATE TABLE packs (
    number INTEGER PRIMARY KEY,
    originals TEXT NOT NULL,
    previews TEXT NOT NULL
) STRICT;
CREATE TABLE sounds (
    id INTEGER PRIMARY KEY,
    sha256 TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    sample_rate INTEGER NOT NULL,
    channels INTEGER NOT NULL,
    pack INTEGER NOT NULL REFERENCES packs (number),
    original_start INTEGER NOT NULL,
    original_size INTEGER NOT NULL,
    preview_start INTEGER NOT NULL,
    preview_size INTEGER NOT NULL,
    peaks BLOB NOT NULL,
    sample_type TEXT NOT NULL,
    bpm REAL,
    bpm_confidence REAL,
    key_root TEXT,
    key_mode TEXT,
    key_confidence REAL,
    category TEXT,
    sub_category TEXT,
    category_confidence REAL,
    peak_db REAL,
    loudness REAL,
    leading_silence_ms INTEGER,
    trailing_silence_ms INTEGER,
    analysis_version TEXT NOT NULL,
    model_id TEXT NOT NULL,
    vector BLOB NOT NULL -- one signed byte per number; divide by its length to compare sounds
) STRICT;
CREATE TABLE sources (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    source_url TEXT,
    title TEXT,
    author TEXT,
    license_id TEXT NOT NULL,
    license_url TEXT,
    license_evidence TEXT,
    retrieved_at TEXT
) STRICT;
CREATE TABLE sound_sources (
    sound_id INTEGER NOT NULL REFERENCES sounds (id),
    source_id INTEGER NOT NULL REFERENCES sources (id),
    PRIMARY KEY (sound_id, source_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE sound_tags (
    sound_id INTEGER NOT NULL REFERENCES sounds (id),
    name TEXT NOT NULL,
    PRIMARY KEY (sound_id, name)
) STRICT, WITHOUT ROWID;
"""


def _corrected(field: str, confidence: str) -> str:
    """A value that someone set by hand wins, as it does in Klank, and is certain."""
    corrected = f"samples.id IN (SELECT sample_id FROM user_overrides WHERE field = '{field}')"  # noqa: S608
    return f"iif({corrected}, 1, analysis.{confidence})"


CORRECTED = f"""
    {SAMPLE_TYPE}, {BPM}, {_corrected("bpm", "bpm_confidence")},
    {KEY_ROOT}, {KEY_MODE}, {_corrected("key_root", "key_confidence")},
    {CATEGORY}, {SUB_CATEGORY}, {_corrected("category", "category_confidence")}
"""
COPIED = f"""
    samples.id, sha256, filename, duration_ms, sample_rate, channels, pack, original_start,
    original_size, preview_start, preview_size, peaks, {CORRECTED},
    peak_db, loudness, leading_silence_ms, trailing_silence_ms, analysis_version, model_id
"""


def write_list(library: Path, state: Path, shareable: set[int], folder: Path) -> Path:
    """Write the compressed list of every sound that is in a pack and may still be shared."""
    plain = folder / "list.db"
    plain.unlink(missing_ok=True)
    with closing(sqlite3.connect(plain)) as connection:
        connection.create_function("small_vector", 1, small_vector, deterministic=True)
        connection.executescript(TABLES)
        connection.execute("ATTACH ? AS library", (str(library),))
        connection.execute("ATTACH ? AS state", (str(state),))
        with connection:
            connection.execute("CREATE TEMP TABLE shareable (id INTEGER PRIMARY KEY)")
            connection.executemany("INSERT INTO shareable VALUES (?)", [(id,) for id in shareable])
            connection.execute(
                """
                INSERT INTO packs SELECT number,
                    release || '/' || printf('originals-%04d.pack', number),
                    release || '/' || printf('previews-%04d.pack', number)
                FROM state.packs
                """
            )
            connection.execute(
                f"""
                INSERT INTO sounds SELECT {COPIED}, small_vector(vector)
                FROM library.samples JOIN shareable USING (id) JOIN state.packed USING (sha256)
                JOIN library.analysis ON analysis.sample_id = samples.id
                JOIN library.embeddings ON embeddings.sample_id = samples.id
                """  # noqa: S608 - fixed column names
            )
            connection.execute(
                """
                INSERT INTO sound_sources SELECT sample_id, source_id
                FROM library.sample_sources JOIN sounds ON sounds.id = sample_id
                """
            )
            connection.execute(
                """
                INSERT INTO sources SELECT id, kind, source_url, title, author, license_id,
                    license_url, license_evidence, retrieved_at
                FROM library.sources WHERE id IN (SELECT source_id FROM sound_sources)
                """
            )
            connection.execute(
                """
                INSERT INTO sound_tags SELECT DISTINCT sample_id, name
                FROM library.sample_tags JOIN library.tags ON tags.id = tag_id
                JOIN sounds ON sounds.id = sample_id
                WHERE origin <> 'user' -- words of their own, which may be private
                """
            )
    compressed = folder / LIST_NAME
    with plain.open("rb") as source, gzip.open(compressed, "wb") as target:
        shutil.copyfileobj(source, target)
    plain.unlink()
    return compressed


def write_manifest(list_file: Path, repository: str, release: str) -> Path:
    """The small file that Klank reads first. If the library ever moves, only this changes."""
    with list_file.open("rb") as file:
        sha256 = hashlib.file_digest(file, "sha256").hexdigest()
    manifest = list_file.with_name(MANIFEST_NAME)
    manifest.write_text(
        json.dumps(
            {
                "format": FORMAT,
                "created_at": datetime.now(UTC).isoformat(timespec="seconds"),
                "downloads": f"https://github.com/{repository}/releases/download/",
                "list": f"{release}/{LIST_NAME}",
                "list_size": list_file.stat().st_size,
                "list_sha256": sha256,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    return manifest


def small_vector(vector: bytes) -> bytes:
    """A quarter of the size. The rounding is far smaller than the differences between sounds."""
    numbers = np.frombuffer(vector, dtype="<f4")
    small: bytes = (numbers / np.abs(numbers).max() * 127).round().astype(np.int8).tobytes()
    return small
