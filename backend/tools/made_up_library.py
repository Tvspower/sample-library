"""Fills an empty database with made-up sounds, to measure speed without a real library."""

import os
import random
import sqlite3
from itertools import accumulate, batched
from pathlib import Path

import numpy as np

from app.analysis.model_files import MODEL_ID
from app.search.similar import VECTOR_LENGTH, small_vector

CATEGORIES: dict[str, tuple[str | None, ...]] = {
    "Drums": ("Kick", "Snare", "Clap", "Hi-Hat", "Cymbal", "Tom", "Percussion", "Full Loop"),
    "Bass": ("808/Sub", "Synth Bass", "Bass Guitar"),
    "Synth": ("Lead", "Pad", "Pluck", "Stab/Chord"),
    "Keys": (None,),
    "Guitar": (None,),
    "Strings": (None,),
    "Brass/Wind": (None,),
    "Vocals": ("Phrase", "Chop", "Spoken"),
    "FX": ("Riser", "Impact", "Sweep", "Texture", "Foley"),
}
CATEGORY_WEIGHTS = (40, 8, 12, 6, 6, 5, 5, 6, 12)
KEY_ROOTS = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
LICENSES = ("CC0-1.0", "CC-BY-3.0", "CC-BY-4.0")
SYLLABLES = ("ba", "cor", "dus", "el", "fi", "gran", "hol", "ka", "lo", "mi", "nor", "pu", "ty")
TAG_COUNT = 5000
BATCH_SIZE = 5000
FOLDER = f"D:{os.sep}Sounds"


def fill(connection: sqlite3.Connection, sample_count: int, online_count: int = 0) -> None:
    """Add sounds with locations, credits, tags, analysis and some corrections.

    The last `online_count` of them are only online, as in Klank's shared library.
    """
    rng = random.Random(4)  # noqa: S311
    tags = _tag_names(rng)
    # As in real collections, a few tags are on many sounds and most are on almost none.
    tag_weights = list(accumulate(1 / rank for rank in range(1, len(tags) + 1)))
    with connection:
        connection.execute("INSERT INTO imports (folder, status) VALUES (?, 'finished')", (FOLDER,))
        connection.executemany(
            "INSERT INTO tags (id, name) VALUES (?, ?)", enumerate(tags, start=1)
        )
        for sample_ids in batched(range(1, sample_count + 1), BATCH_SIZE, strict=False):
            _add_batch(connection, rng, sample_ids, tags, tag_weights)
        _move_online(connection, sample_count - online_count)


def _move_online(connection: sqlite3.Connection, last_here: int) -> None:
    connection.execute("INSERT INTO shared_packs VALUES (1, 'originals', 'previews')")
    connection.execute(
        "INSERT INTO shared_sounds SELECT id, 1, 0, 1, 0, 1 FROM samples WHERE id > ?", (last_here,)
    )
    connection.execute("DELETE FROM sample_locations WHERE sample_id > ?", (last_here,))
    rows = connection.execute(
        "SELECT sample_id, vector FROM embeddings WHERE sample_id > ?", (last_here,)
    ).fetchall()
    connection.executemany(
        "UPDATE embeddings SET vector = ? WHERE sample_id = ?",
        ((small_vector(row["vector"]), row["sample_id"]) for row in rows),
    )


def _tag_names(rng: random.Random) -> list[str]:
    names: dict[str, None] = {}
    while len(names) < TAG_COUNT:
        names["".join(rng.choices(SYLLABLES, k=rng.randint(2, 5)))] = None
    return list(names)


def _made_up_vector(sample_id: int) -> bytes:
    vector = np.random.default_rng(sample_id).standard_normal(VECTOR_LENGTH, dtype=np.float32)
    return (vector / np.linalg.norm(vector)).astype("<f4").tobytes()


def _add_batch(
    connection: sqlite3.Connection,
    rng: random.Random,
    sample_ids: tuple[int, ...],
    tags: list[str],
    tag_weights: list[float],
) -> None:
    samples, locations, sources, analysis, overrides, sample_tags = [], [], [], [], [], []
    for sample_id in sample_ids:
        [category] = rng.choices(list(CATEGORIES), CATEGORY_WEIGHTS)
        sub_category = rng.choice(CATEGORIES[category])
        is_loop = rng.random() < 0.35
        has_key = rng.random() < 0.5
        tag_ids = set(rng.choices(range(1, len(tags) + 1), cum_weights=tag_weights, k=8))
        words = [tags[tag_id - 1] for tag_id in list(tag_ids)[:2]]
        filename = f"{'_'.join([(sub_category or category).replace('/', ' '), *words])}.wav"

        samples.append(
            (sample_id, f"{sample_id:064x}", filename, rng.randint(100, 20_000), 44_100, 2, 1000)
        )
        locations.append(
            (sample_id, str(Path(FOLDER, f"Pack {sample_id % 300}", str(sample_id), filename)))
        )
        sources.append(
            (sample_id, " ".join(rng.choices(tags, k=2)), filename, rng.choice(LICENSES))
        )
        analysis.append(
            (
                sample_id,
                "loop" if is_loop else "one_shot",
                rng.randint(70, 180) if is_loop else None,
                rng.choice(KEY_ROOTS) if has_key else None,
                rng.choice(("major", "minor")) if has_key else None,
                category,
                sub_category,
            )
        )
        if rng.random() < 0.03:
            overrides += [(sample_id, "category", "FX"), (sample_id, "sub_category", "Foley")]
        sample_tags += [(sample_id, tag_id) for tag_id in tag_ids]

    connection.executemany(
        """
        INSERT INTO samples (id, sha256, filename, duration_ms, sample_rate, channels, file_size,
            status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'analyzed')
        """,
        samples,
    )
    connection.executemany(
        "INSERT INTO sample_locations (sample_id, filepath) VALUES (?, ?)", locations
    )
    connection.executemany(
        "INSERT INTO sources (id, kind, author, title, license_id) VALUES (?, 'made-up', ?, ?, ?)",
        sources,
    )
    connection.executemany(
        "INSERT INTO sample_sources VALUES (?, ?)", [(row[0], row[0]) for row in sources]
    )
    connection.executemany(
        """
        INSERT INTO analysis (sample_id, sample_type, bpm, key_root, key_mode, category,
            sub_category, analysis_version)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'made-up')
        """,
        analysis,
    )
    connection.executemany("INSERT INTO user_overrides VALUES (?, ?, ?)", overrides)
    connection.executemany(
        "INSERT INTO embeddings VALUES (?, ?, ?)",
        ((sample_id, MODEL_ID, _made_up_vector(sample_id)) for sample_id in sample_ids),
    )
    connection.executemany("INSERT INTO sample_tags VALUES (?, ?, 'source')", sample_tags)
