"""Adds the list of Klank's shared library to the user's own library, and takes it out again.

The list is a database that `tools/collect_sounds/shared_list.py` makes.
"""

import sqlite3
from collections.abc import Callable
from itertools import batched
from pathlib import Path

from app.analysis.results import ANALYSIS_VERSION
from app.search.words import index_outdated

# Saving everything at once would keep the user's own changes waiting for many seconds.
BATCH_SIZE = 2000

ANALYSIS = """sample_type, bpm, bpm_confidence, key_root, key_mode, key_confidence, category,
    sub_category, category_confidence, peak_db, loudness, leading_silence_ms, trailing_silence_ms,
    analysis_version"""


def is_added(connection: sqlite3.Connection, list_sha256: str) -> bool:
    row = connection.execute("SELECT list_sha256 FROM shared_library").fetchone()
    return row is not None and row["list_sha256"] == list_sha256


def add_list(
    connection: sqlite3.Connection,
    sound_list: Path,
    list_sha256: str,
    downloads: str,
    should_stop: Callable[[], bool] = lambda: False,
    report: Callable[[int, int], None] = lambda done, total: None,
) -> bool:
    """Add every sound, or bring an earlier list up to date. Return False when it was stopped.

    Sounds that the user has too are recognized by their contents. What the user changed about a
    sound stays, because that is kept apart from the analysis.
    """
    connection.execute("ATTACH ? AS list", (str(sound_list),))
    try:
        ids = [row["id"] for row in connection.execute("SELECT id FROM list.sounds ORDER BY id")]
        with connection:
            # Until the end, it counts as not added, so an interruption starts it again.
            connection.execute(
                "INSERT OR REPLACE INTO shared_library VALUES (1, NULL, ?)", (downloads,)
            )
            connection.execute("INSERT OR REPLACE INTO shared_packs SELECT * FROM list.packs")
        for number, batch in enumerate(batched(ids, BATCH_SIZE, strict=False)):
            report(number * BATCH_SIZE, len(ids))
            if should_stop():
                return False
            with connection:
                _add_sounds(connection, batch[0], batch[-1])
        with connection:
            # These were taken out of the shared library.
            connection.execute(
                """
                DELETE FROM shared_sounds WHERE sample_id NOT IN (
                    SELECT samples.id FROM samples JOIN list.sounds USING (sha256)
                )
                """
            )
            _forget_unused(connection)
            connection.execute("UPDATE shared_library SET list_sha256 = ?", (list_sha256,))
    finally:
        connection.execute("DETACH list")
    index_outdated(connection)
    return True


def remove_list(connection: sqlite3.Connection) -> None:
    """Take the shared sounds out again, except those that are on this computer."""
    with connection:
        connection.execute("DELETE FROM shared_library")
        connection.execute("DELETE FROM shared_sounds")
        connection.execute("DELETE FROM shared_packs")
        _forget_unused(connection)
    index_outdated(connection)


def _add_sounds(connection: sqlite3.Connection, first: int, last: int) -> None:
    limits = {"first": first, "last": last, "version": ANALYSIS_VERSION}
    connection.execute(
        """
        INSERT INTO samples (sha256, filename, duration_ms, sample_rate, channels, file_size)
        SELECT sha256, filename, duration_ms, sample_rate, channels, original_size
        FROM list.sounds WHERE id BETWEEN :first AND :last
        ON CONFLICT (sha256) DO NOTHING
        """,
        limits,
    )
    connection.execute("DROP TABLE IF EXISTS temp.added")
    connection.execute(
        """
        CREATE TEMP TABLE added AS
        SELECT sounds.id AS sound_id, samples.id AS sample_id,
            -- The user's own analysis only stays if this one is from another version.
            analysis.sample_id IS NULL OR sounds.analysis_version = :version
                OR analysis.analysis_version <> :version AS is_better
        FROM list.sounds JOIN main.samples USING (sha256)
        LEFT JOIN main.analysis ON analysis.sample_id = samples.id
        WHERE sounds.id BETWEEN :first AND :last
        """,
        limits,
    )
    connection.execute(
        """
        INSERT OR REPLACE INTO shared_sounds
        SELECT sample_id, pack, original_start, original_size, preview_start, preview_size
        FROM temp.added JOIN list.sounds ON sounds.id = sound_id
        """
    )
    connection.execute(
        f"""
        INSERT OR REPLACE INTO analysis (sample_id, {ANALYSIS})
        SELECT sample_id, {ANALYSIS} FROM temp.added JOIN list.sounds ON sounds.id = sound_id
        WHERE is_better
        """  # noqa: S608
    )
    connection.execute(
        """
        INSERT OR REPLACE INTO embeddings SELECT sample_id, model_id, vector
        FROM temp.added JOIN list.sounds ON sounds.id = sound_id WHERE is_better
        """
    )
    connection.execute(
        """
        INSERT OR REPLACE INTO waveforms SELECT sample_id, peaks
        FROM temp.added JOIN list.sounds ON sounds.id = sound_id
        """
    )
    connection.execute(
        """
        UPDATE samples SET status = 'analyzed', error = NULL
        WHERE status <> 'analyzed' AND id IN (SELECT sample_id FROM temp.added)
        """
    )
    _add_credits(connection)
    connection.execute(
        """
        INSERT OR IGNORE INTO tags (name)
        SELECT name FROM list.sound_tags JOIN temp.added USING (sound_id)
        """
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO sample_tags (sample_id, tag_id, origin)
        SELECT sample_id, tags.id, 'source' FROM list.sound_tags JOIN temp.added USING (sound_id)
        JOIN main.tags ON tags.name = sound_tags.name
        """
    )


def _add_credits(connection: sqlite3.Connection) -> None:
    # The user may have collected the same sound, with the same credit.
    known: dict[tuple[str | None, ...], int] = {}
    rows = connection.execute(
        """
        SELECT kind, source_url, title, author, license_id, id FROM sources WHERE id IN (
            SELECT source_id FROM sample_sources JOIN temp.added USING (sample_id)
        )
        """
    )
    for row in rows:
        known[tuple(row)[:5]] = row["id"]
    credits = connection.execute(
        """
        SELECT kind, source_url, title, author, license_id, license_url, license_evidence,
            retrieved_at, sample_id
        FROM temp.added JOIN list.sound_sources USING (sound_id)
        JOIN list.sources ON sources.id = source_id
        """
    ).fetchall()
    for credit in credits:
        *values, sample_id = tuple(credit)
        key = tuple(values[:5])
        if key not in known:
            known[key] = connection.execute(
                """
                INSERT INTO sources (kind, source_url, title, author, license_id, license_url,
                    license_evidence, retrieved_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id
                """,
                values,
            ).fetchone()["id"]
        connection.execute(
            "INSERT OR IGNORE INTO sample_sources VALUES (?, ?)", (sample_id, known[key])
        )


def _forget_unused(connection: sqlite3.Connection) -> None:
    """Delete sounds that are neither here nor shared, unless the user did something with them."""
    used = " UNION ALL ".join(
        f"SELECT sample_id FROM {table}"  # noqa: S608 - fixed names
        for table in (
            "sample_locations",
            "shared_sounds",
            "favorites",
            "collection_samples",
            "drags",
            "user_overrides",
            "removed_tags",
            "fl_studio_copies",
        )
    )
    connection.execute(f"DELETE FROM samples WHERE id NOT IN ({used})")  # noqa: S608
    connection.execute("DELETE FROM sources WHERE id NOT IN (SELECT source_id FROM sample_sources)")
