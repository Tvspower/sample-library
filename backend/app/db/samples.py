import sqlite3
from pathlib import Path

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


def search_samples(
    connection: sqlite3.Connection, filters: Filters, limit: int, offset: int
) -> tuple[int, list[sqlite3.Row]]:
    """Return how many sounds match and one page of them.

    They are sorted by name, or by when they were last dragged if only those are shown.
    """
    condition, values = matching(filters)
    # Walking the name index saves sorting, but looking up each sound's analysis in that order is
    # slower than sorting the matches.
    source = SOUNDS if needs_analysis(filters) or filters.recently_used else SOUNDS_BY_NAME
    order = "filename COLLATE NOCASE, samples.id"
    if filters.recently_used:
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
    page = [sample_id for (sample_id,) in matches[offset : offset + limit]]
    return len(matches), read_samples(connection, page)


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
