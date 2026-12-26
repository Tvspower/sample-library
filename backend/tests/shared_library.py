"""Makes a small shared library, with the tables of tools/collect_sounds/shared_list.py."""

import hashlib
import io
import sqlite3
from contextlib import closing
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import soundfile

from app.analysis.model_files import MODEL_ID
from app.analysis.results import ANALYSIS_VERSION

TABLES = """
CREATE TABLE packs (number INTEGER PRIMARY KEY, originals TEXT, previews TEXT);
CREATE TABLE sounds (
    id INTEGER PRIMARY KEY, sha256 TEXT, filename TEXT, duration_ms INTEGER, sample_rate INTEGER,
    channels INTEGER, pack INTEGER, original_start INTEGER, original_size INTEGER,
    preview_start INTEGER, preview_size INTEGER, peaks BLOB, sample_type TEXT, bpm REAL,
    bpm_confidence REAL, key_root TEXT, key_mode TEXT, key_confidence REAL, category TEXT,
    sub_category TEXT, category_confidence REAL, peak_db REAL, loudness REAL,
    leading_silence_ms INTEGER, trailing_silence_ms INTEGER, analysis_version TEXT, model_id TEXT,
    vector BLOB
);
CREATE TABLE sources (
    id INTEGER PRIMARY KEY, kind TEXT, source_url TEXT, title TEXT, author TEXT, license_id TEXT,
    license_url TEXT, license_evidence TEXT, retrieved_at TEXT
);
CREATE TABLE sound_sources (sound_id INTEGER, source_id INTEGER);
CREATE TABLE sound_tags (sound_id INTEGER, name TEXT);
"""


@dataclass
class SharedSound:
    name: str
    category: str = "Drums"
    author: str = "Ann"
    tags: tuple[str, ...] = ("dusty",)
    vector: tuple[int, int] = (127, 0)
    version: str = ANALYSIS_VERSION
    sub_category: str | None = None
    audio: bytes = field(init=False)
    preview: bytes = field(init=False)

    def __post_init__(self) -> None:
        # Each name gives another sound.
        level = int(hashlib.sha256(self.name.encode()).hexdigest()[:4], 16) / 0x10000
        audio = np.full(4410, level)
        self.audio, self.preview = (_encode(audio, kind) for kind in ("WAV", "OGG"))

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.audio).hexdigest()


def _encode(audio: np.ndarray, kind: str) -> bytes:
    file = io.BytesIO()
    soundfile.write(file, audio, 44_100, format=kind)
    return file.getvalue()


def write_list(path: Path, sounds: list[SharedSound]) -> Path:
    """Also write the pack with the originals and the one with the previews next to it."""
    path.unlink(missing_ok=True)
    originals = previews = b""
    with closing(sqlite3.connect(path)) as connection, connection:
        connection.executescript(TABLES)
        connection.execute("INSERT INTO packs VALUES (1, 'originals.pack', 'previews.pack')")
        for id, sound in enumerate(sounds, start=1):
            vector = np.zeros(512, np.int8)
            vector[:2] = sound.vector
            values: tuple[object, ...] = (id, sound.sha256, f"{sound.name}.wav", 100, 44_100, 1, 1)
            values += (len(originals), len(sound.audio), len(previews), len(sound.preview))
            analysis: tuple[object, ...] = (
                bytes([9, 200]),
                "one_shot",
                None,
                None,
                "C",
                "minor",
                0.9,
            )
            analysis += (sound.category, sound.sub_category, 0.9, -1.0, -9.0, 0, 0)
            analysis += (sound.version, MODEL_ID)
            values = (*values, *analysis, vector.tobytes())
            connection.execute(f"INSERT INTO sounds VALUES ({', '.join('?' * 28)})", values)  # noqa: S608
            connection.execute(
                "INSERT INTO sources VALUES (?, 'freesound', ?, ?, ?, 'CC-BY-4.0', '', '', '')",
                (id, f"https://example.org/{sound.name}", sound.name, sound.author),
            )
            connection.execute("INSERT INTO sound_sources VALUES (?, ?)", (id, id))
            for tag in sound.tags:
                connection.execute("INSERT INTO sound_tags VALUES (?, ?)", (id, tag))
            originals += sound.audio
            previews += sound.preview
    path.with_name("originals.pack").write_bytes(originals)
    path.with_name("previews.pack").write_bytes(previews)
    return path
