import sqlite3
from pathlib import Path
from typing import Literal

import numpy as np

from app.search.filters import (
    BPM,
    BPM_UNSURE,
    CATEGORY,
    CATEGORY_UNSURE,
    IS_HERE,
    IS_SHARED,
    KEY,
    KEY_UNSURE,
    SAMPLE_TYPE,
    SOUNDS,
    SOUNDS_BY_NAME,
    SUB_CATEGORY,
    Filters,
    matching,
    needs_analysis,
)

Sort = Literal["newest", "bpm", "random"]


def search_samples(
    connection: sqlite3.Connection,
    filters: Filters,
    limit: int,
    offset: int,
    sort: Sort | None = None,
    seed: int = 0,
) -> tuple[int, list[sqlite3.Row]]:
    """Return how many sounds match and one page of them.

    Without a sort, they are in order of name, or of when they were last dragged if only those are
    shown. By name, sounds without a category come last, except in a folder, where files that
    belong together stay together. Each seed gives another random order.
    """
    condition, values = matching(filters)
    # Walking the name index saves sorting, but looking up each sound's analysis in that order is
    # slower than sorting the matches.
    # The same goes for looking up each sound's folder.
    by_name = sort is None and not filters.recently_used and filters.folder is None
    source = SOUNDS_BY_NAME if by_name and not needs_analysis(filters) else SOUNDS
    order = "filename COLLATE NOCASE, samples.id"
    if sort == "newest":
        order = "samples.id DESC"
    elif sort == "bpm":
        # Sorting equal tempos by name would take twice as long.
        order = f"{BPM} NULLS LAST, samples.id"
    elif sort == "random":
        order = "samples.id"
    elif filters.recently_used:
        order = "(SELECT max(id) FROM drags WHERE sample_id = samples.id) DESC"
    # Reading every matching id gives the total and any page in one go, however far down it is.
    cursor = connection.cursor()
    cursor.row_factory = None  # Plain tuples, because named rows add up over a whole library.
    matches = cursor.execute(
        f"""
        SELECT samples.id FROM {source} WHERE {condition} ORDER BY {order}
        """,  # noqa: S608
        values,
    ).fetchall()
    if sort == "random":
        matches = _shuffle(matches, seed)
    elif by_name and not (filters.category or filters.sub_category or filters.untagged):
        matches = _untagged_last(connection, matches)
    page = [sample_id for (sample_id,) in matches[offset : offset + limit]]
    return len(matches), read_samples(connection, page)


def _untagged_last(connection: sqlite3.Connection, rows: list[tuple[int]]) -> list[tuple[int]]:
    """Move sounds without a category to the end, and keep the order apart from that."""
    # Sorting by this in SQL would mean that the name index no longer saves the sorting. Looking up
    # the corrections apart from the analysis takes half as long as CATEGORY does.
    cursor = connection.cursor()
    cursor.row_factory = None
    untagged = set(cursor.execute(f"SELECT samples.id FROM {SOUNDS} WHERE category IS NULL"))  # noqa: S608
    for sample_id, category in cursor.execute(
        "SELECT sample_id, value FROM user_overrides WHERE field = 'category'"
    ):
        if category is None:
            untagged.add((sample_id,))
        else:
            untagged.discard((sample_id,))
    return sorted(rows, key=untagged.__contains__)


def _shuffle(rows: list[tuple[int]], seed: int) -> list[tuple[int]]:
    """Give each sound a place that only depends on its id, so new sounds do not move the others."""
    # The steps of SplitMix64, a random number generator that works from a counter.
    mixed = np.array(rows, dtype=np.uint64).reshape(-1) + np.uint64(seed << 32)
    mixed = (mixed ^ (mixed >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
    mixed = (mixed ^ (mixed >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
    mixed ^= mixed >> np.uint64(31)
    return [rows[position] for position in np.argsort(mixed).tolist()]


def read_samples(connection: sqlite3.Connection, sample_ids: list[int]) -> list[sqlite3.Row]:
    """Return what the list shows about these sounds, in this order. Skips unknown ones."""
    rows = connection.execute(
        f"""
        SELECT samples.id, filename, duration_ms, status AS analysis_status, analysis.loudness,
            {CATEGORY} AS category, {SUB_CATEGORY} AS sub_category, {SAMPLE_TYPE} AS sample_type,
            {BPM} AS bpm, {KEY} AS key, {CATEGORY_UNSURE} AS category_unsure,
            {BPM_UNSURE} AS bpm_unsure, {KEY_UNSURE} AS key_unsure,
            (SELECT filepath FROM sample_locations WHERE sample_id = samples.id
             ORDER BY is_missing, id LIMIT 1) AS filepath,
            NOT {IS_HERE} AND NOT {IS_SHARED} AS is_missing,
            NOT {IS_HERE} AND {IS_SHARED} AS is_online,
            EXISTS (SELECT 1 FROM favorites WHERE sample_id = samples.id) AS is_favorite
        FROM {SOUNDS} WHERE samples.id IN ({", ".join("?" * len(sample_ids))})
        """,  # noqa: S608
        sample_ids,
    )
    found = {row["id"]: row for row in rows}
    return [found[sample_id] for sample_id in sample_ids if sample_id in found]


def find_file(connection: sqlite3.Connection, sample_id: int) -> tuple[Path, str] | None:
    """Return a copy of the sound that is on disk right now, and its hash."""
    rows = connection.execute(
        """
        SELECT filepath, sha256 FROM sample_locations JOIN samples ON samples.id = sample_id
        WHERE sample_id = ? ORDER BY is_missing, sample_locations.id
        """,
        (sample_id,),
    )
    for row in rows:
        path = Path(row["filepath"])
        if path.is_file():
            return path, row["sha256"]
    return None
