"""Picks a kick, a snare, a hi-hat and a bass that go together.

Two sounds go together when they have the same character to the AI model, come from the same pack or
share words in their names and tags. Without the AI model, only the last two count.
"""

import re
import sqlite3
from collections.abc import Sequence
from typing import Any, Literal, NamedTuple, get_args

import numpy as np
from numpy.typing import NDArray

from app.analysis.clues import VOCABULARY
from app.analysis.model_files import MODEL_ID
from app.search.filters import (
    CATEGORY,
    CATEGORY_UNSURE,
    IS_HERE,
    IS_SHARED,
    KEY,
    SAMPLE_TYPE,
    SOUNDS,
    SUB_CATEGORY,
    related_keys,
)
from app.search.similar import VECTOR_LENGTH, unit_vector
from app.search.words import JOINED
from app.settings import shared_originals_dir

Slot = Literal["Kick", "Snare", "Hi-Hat", "Bass"]
SLOTS: tuple[Slot, ...] = get_args(Slot)

# The rules. Raise a number to make its rule count for more.
# For each pair of sounds:
SAME_CHARACTER = 1.0
SAME_PACK = 0.4
SAME_WORDS = 0.4
# For each sound by itself:
FITS_KEY = 0.4  # Counts against a sound in a key that does not go with the project.
UNSURE_KIND = -0.3
TOO_LONG = -0.5
LONGEST_MS: dict[Slot, int] = {"Kick": 1500, "Snare": 1500, "Hi-Hat": 1000, "Bass": 5000}
# Chance. With more of it, kits differ more but fit less well.
SURPRISE = 0.3

# Comparing a random part of a large library is enough, and keeps it fast.
MOST_COMPARED = 200
MOST_FROM_SAME_PACK = 50
# With fewer sounds of one kind, what they have in common cannot be told from their character.
FEWEST_FOR_CHARACTER = 10

WORD = re.compile(r"[^\W\d_]{3,}|\d{3}")
# These say what a sound is, not what it is like. The numbers of drum machines do both.
KIND_WORDS = {word for word in VOCABULARY if not word.isdigit()} | {"one", "shot", "loop", "sample"}

Scores = NDArray[np.float32]


class NotForKitsError(Exception):
    """A sound that should stay in the kit has no place in it."""


class Candidate(NamedTuple):
    id: int
    folders: list[str]
    """The folders below the imported one, from the outside in."""
    words: set[str]
    own_score: float


def pick_kit(
    connection: sqlite3.Connection,
    keep: Sequence[int],
    skip: Sequence[int],
    project_key: str | None,
    rng: np.random.Generator,
) -> dict[Slot, int]:
    """Return the ids of the sounds. A slot is left out if the library has no sound for it.

    `keep` stay in the kit. `skip` are only picked if there is nothing else.
    """
    kept = _slots_of(connection, keep)
    candidates: dict[Slot, list[Candidate]] = {}
    characters: dict[Slot, Scores] = {}
    roots = [row["folder"] for row in connection.execute("SELECT folder FROM imports")]
    # Downloaded sounds share one folder, which says nothing about them.
    roots.append(str(shared_originals_dir()))
    pack_mates = _pack_mates(connection, keep, roots)
    for slot, ids in _sounds_by_slot(connection, set(skip)).items():
        pool = _part_of(ids, pack_mates, rng)
        if slot in kept:
            # The others are only read to know what sounds of this kind have in common.
            pool = [kept[slot], *(sample_id for sample_id in pool if sample_id != kept[slot])]
        if not pool:
            continue
        character = _characters(connection, pool)
        if slot in kept:
            pool, character = pool[:1], character[:1]
        candidates[slot] = _read_candidates(connection, slot, pool, roots, project_key)
        characters[slot] = character
    return _best_kit(candidates, characters, list(kept), rng)


def _best_kit(
    candidates: dict[Slot, list[Candidate]],
    characters: dict[Slot, Scores],
    kept: list[Slot],
    rng: np.random.Generator,
) -> dict[Slot, int]:
    """Build a kit around each candidate of the first slot, and return the best one."""
    order = kept + [slot for slot in SLOTS if slot in candidates and slot not in kept]
    picked: dict[Slot, NDArray[np.intp]] = {}
    totals = np.zeros(1, dtype=np.float32)
    for slot in order:
        own = np.array([candidate.own_score for candidate in candidates[slot]], dtype=np.float32)
        own += rng.uniform(0, SURPRISE, len(own)).astype(np.float32)
        if not picked:
            picked[slot] = np.arange(len(own))
            totals = own
            continue
        scores = np.tile(own, (len(totals), 1))
        for other, choices in picked.items():
            scores += (
                SAME_CHARACTER * characters[other] @ characters[slot].T
                + SAME_PACK * _same_pack(candidates[other], candidates[slot])
                + SAME_WORDS * _same_words(candidates[other], candidates[slot])
            )[choices]
        picked[slot] = scores.argmax(axis=1)
        totals = totals + scores.max(axis=1)
    if not picked:
        return {}
    best = totals.argmax()
    return {slot: candidates[slot][choices[best]].id for slot, choices in picked.items()}


def _slot_of(category: str | None, sub_category: str | None) -> Slot | None:
    if category == "Bass":
        return "Bass"
    if category != "Drums":
        return None
    slots: dict[str | None, Slot] = {
        "Kick": "Kick",
        "Snare": "Snare",
        "Clap": "Snare",
        "Hi-Hat": "Hi-Hat",
    }
    return slots.get(sub_category)


def _slots_of(connection: sqlite3.Connection, sample_ids: Sequence[int]) -> dict[Slot, int]:
    slots: dict[Slot, int] = {}
    for row in connection.execute(
        f"SELECT samples.id, {CATEGORY} AS category, {SUB_CATEGORY} AS sub_category"  # noqa: S608
        f" FROM {SOUNDS} WHERE samples.id IN ({_marks(sample_ids)})",
        sample_ids,
    ):
        slot = _slot_of(row["category"], row["sub_category"])
        if slot is None:
            raise NotForKitsError("A kit is made of a kick, a snare or clap, a hi-hat and a bass.")
        if slot in slots:
            raise NotForKitsError(f"A kit has room for one sound as its {slot.lower()}.")
        slots[slot] = row["id"]
    if len(slots) < len(set(sample_ids)):
        raise NotForKitsError("A sound of this kit is no longer in the library.")
    return slots


def _sounds_by_slot(connection: sqlite3.Connection, skip: set[int]) -> dict[Slot, list[int]]:
    """Every sound that could be used, also if it is only online. Not loops and missing files."""
    found: dict[Slot, list[int]] = {slot: [] for slot in SLOTS}
    cursor = connection.cursor()
    cursor.row_factory = None  # Plain tuples, because named rows add up over a whole library.
    for sample_id, category, sub_category in cursor.execute(
        f"""
        SELECT samples.id, {CATEGORY} AS kind, {SUB_CATEGORY} FROM {SOUNDS}
        WHERE kind IN ('Drums', 'Bass') AND {SAMPLE_TYPE} <> 'loop'
            AND ({IS_HERE} OR {IS_SHARED})
        """  # noqa: S608
    ):
        if slot := _slot_of(category, sub_category):
            found[slot].append(sample_id)
    return {
        slot: [sample_id for sample_id in ids if sample_id not in skip] or ids
        for slot, ids in found.items()
    }


def _part_of(ids: list[int], pack_mates: set[int], rng: np.random.Generator) -> list[int]:
    """A random part of these sounds. In a large one, sounds from a certain pack would be rare."""
    if len(ids) <= MOST_COMPARED:
        return ids
    mates = [sample_id for sample_id in ids if sample_id in pack_mates]
    some_mates = rng.permutation(mates)[:MOST_FROM_SAME_PACK].tolist()
    others = rng.choice(ids, MOST_COMPARED, replace=False).tolist()
    return list(dict.fromkeys([*some_mates, *others]))[:MOST_COMPARED]


def _pack_mates(connection: sqlite3.Connection, keep: Sequence[int], roots: list[str]) -> set[int]:
    """The sounds near the kept ones, such as in "Pack/Snares" for one in "Pack/Kicks"."""
    mates: set[int] = set()
    for row in connection.execute(
        f"SELECT filepath FROM sample_locations WHERE sample_id IN ({_marks(keep)})",  # noqa: S608
        keep,
    ).fetchall():
        folders = _folders(row["filepath"], roots)
        if not folders:
            continue
        pack = _parent(row["filepath"])
        if len(folders) > 1:
            pack = _parent(pack)
        # A range can use the index on the paths, which LIKE cannot.
        mates.update(
            found["sample_id"]
            for found in connection.execute(
                "SELECT sample_id FROM sample_locations WHERE filepath >= ? AND filepath < ?",
                (pack, pack + "\U0010ffff"),
            )
        )
    return mates


def _parent(path: str) -> str:
    """The folder that holds this file or folder, with a slash at its end."""
    return re.sub(r"[^\\/]*[\\/]?$", "", path)


def _folders(filepath: str, roots: list[str]) -> list[str]:
    root = max((root for root in roots if filepath.startswith(root)), key=len, default="")
    return [part for part in re.split(r"[\\/]", filepath[len(root) :]) if part][:-1]


def _read_candidates(
    connection: sqlite3.Connection,
    slot: Slot,
    sample_ids: list[int],
    roots: list[str],
    project_key: str | None,
) -> list[Candidate]:
    rows = connection.execute(
        f"""
        SELECT samples.id, filename, duration_ms, {KEY} AS key, {CATEGORY_UNSURE} AS unsure,
            (SELECT filepath FROM sample_locations WHERE sample_id = samples.id
             ORDER BY is_missing, id LIMIT 1) AS filepath,
            (SELECT group_concat(name, ' ') FROM tags WHERE id IN (
                SELECT tag_id FROM sample_tags WHERE sample_id = samples.id
            )) AS tags
        FROM {SOUNDS} WHERE samples.id IN ({_marks(sample_ids)})
        """,  # noqa: S608
        sample_ids,
    )
    fitting_keys = related_keys(project_key) if project_key else []
    found = {}
    for row in rows:
        own_score = UNSURE_KIND * row["unsure"] + TOO_LONG * (
            (row["duration_ms"] or 0) > LONGEST_MS[slot]
        )
        if project_key and row["key"]:
            own_score += FITS_KEY if row["key"] in fitting_keys else -FITS_KEY
        text = f"{row['filename'].rpartition('.')[0]} {row['tags'] or ''}"
        words = set(WORD.findall(JOINED.sub(" ", text).lower())) - KIND_WORDS
        # A sound that is only online has no path.
        folders = _folders(row["filepath"] or "", roots)
        found[row["id"]] = Candidate(row["id"], folders, words, own_score)
    return [found[sample_id] for sample_id in sample_ids]


def _characters(connection: sqlite3.Connection, sample_ids: list[int]) -> Scores:
    """One vector per sound, for what sets it apart from others of its kind.

    A kick is always more like another kick than like a snare. Without what all kicks share, a dusty
    kick is close to a dusty snare. A sound that was not analyzed gets zeros, close to nothing.
    """
    characters = np.zeros((len(sample_ids), VECTOR_LENGTH), dtype=np.float32)
    rows = connection.execute(
        f"""
        SELECT sample_id, vector FROM embeddings
        WHERE model_id = ? AND sample_id IN ({_marks(sample_ids)})
        """,  # noqa: S608
        [MODEL_ID, *sample_ids],
    ).fetchall()
    if len(rows) < FEWEST_FOR_CHARACTER:
        return characters
    vectors = np.stack([unit_vector(row["vector"]) for row in rows])
    apart = vectors - vectors.mean(axis=0)
    lengths = np.linalg.norm(apart, axis=1, keepdims=True)
    position = {sample_id: index for index, sample_id in enumerate(sample_ids)}
    characters[[position[row["sample_id"]] for row in rows]] = apart / np.maximum(lengths, 1e-6)
    return characters


def _same_pack(first: list[Candidate], second: list[Candidate]) -> Scores:
    """For each pair, how much of their folders is the same: 1 for one folder, 0 for none."""
    longest = np.array(
        [[max(len(a.folders), len(b.folders), 1) for b in second] for a in first], dtype=np.float32
    )
    # With the folders around it, "Kicks" in one pack is not "Kicks" in another.
    inside = [
        [
            {tuple(sound.folders[:depth]) for depth in range(1, len(sound.folders) + 1)}
            for sound in sounds
        ]
        for sounds in (first, second)
    ]
    return _count_shared(*inside) / longest


def _same_words(first: list[Candidate], second: list[Candidate]) -> Scores:
    """For each pair, 0 without a shared word, 0.5 with one, 0.75 with two and so on."""
    shared = _count_shared([sound.words for sound in first], [sound.words for sound in second])
    scores: Scores = 1 - np.exp2(-shared)
    return scores


def _count_shared(first: list[set[Any]], second: list[set[Any]]) -> Scores:
    """How many items each set in `first` shares with each set in `second`."""
    # One matrix product is many times faster than comparing every pair of sets.
    positions = {item: index for index, item in enumerate(set().union(*first))}
    tables = []
    for sets in (first, second):
        table = np.zeros((len(sets), len(positions)), dtype=np.float32)
        for row, items in enumerate(sets):
            table[row, [positions[item] for item in items if item in positions]] = 1
        tables.append(table)
    shared: Scores = tables[0] @ tables[1].T
    return shared


def _marks(values: Sequence[Any]) -> str:
    return ", ".join("?" * len(values))
