"""Sorts sounds by what their names say, long before the tagger has listened to them."""

import logging
import sqlite3
import threading
from collections.abc import Callable
from contextlib import closing
from itertools import batched
from pathlib import Path

from app.analysis.clues import read_clues
from app.analysis.results import NAME_CONFIDENCE
from app.db.analysis import imported_folder, source_tags
from app.db.database import connect
from app.db.samples import find_file

# The sound still counts as waiting, so the tagger replaces this when it gets there.
BY_NAME_VERSION = "names"
BATCH_SIZE = 200

logger = logging.getLogger(__name__)


class NameSorter:
    """Sorts new sounds in the background. A large folder must not hold up the next import."""

    def __init__(self, database_path: Path) -> None:
        self._database_path = database_path
        self._wake = threading.Event()
        self._closing = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def sounds_added(self) -> None:
        self._wake.set()

    def close(self) -> None:
        self._closing.set()
        self._wake.set()
        self._thread.join()

    def _run(self) -> None:
        while self._wake.wait() and not self._closing.is_set():
            self._wake.clear()
            try:
                with closing(connect(self._database_path)) as connection:
                    sort_by_name(connection, self._closing.is_set)
            except sqlite3.Error:
                # The next time takes the ones that are left.
                logger.exception("The sounds could not be sorted by their names")


def sort_by_name(
    connection: sqlite3.Connection, should_stop: Callable[[], bool] = lambda: False
) -> None:
    ids = [
        row["id"]
        for row in connection.execute(
            "SELECT id FROM samples WHERE status = 'pending'"
            " AND NOT EXISTS (SELECT 1 FROM analysis WHERE sample_id = samples.id) ORDER BY id"
        )
    ]
    for batch in batched(ids, BATCH_SIZE, strict=False):
        if should_stop():
            return
        rows = [row for sample_id in batch if (row := _read(connection, sample_id))]
        with connection:
            # The tagger may have been faster.
            connection.executemany(
                """
                INSERT OR IGNORE INTO analysis (sample_id, category, sub_category,
                    category_confidence, sample_type, bpm, bpm_confidence, key_root, key_mode,
                    key_confidence, analysis_version)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )


def _read(
    connection: sqlite3.Connection, sample_id: int
) -> tuple[int | float | str | None, ...] | None:
    found = find_file(connection, sample_id)
    if found is None:
        return None
    path, _ = found
    try:
        clues = read_clues(
            path, imported_folder(connection, path), source_tags(connection, sample_id)
        )
    except OSError:
        return None  # Its drive was unplugged just now.
    bpm = None if clues.sample_type == "one_shot" else clues.bpm
    root, mode = clues.key or (None, None)
    return (
        sample_id,
        clues.category,
        clues.sub_category,
        clues.category and NAME_CONFIDENCE,
        clues.sample_type or "unknown",
        bpm,
        bpm and NAME_CONFIDENCE,
        root,
        mode,
        root and NAME_CONFIDENCE,
        BY_NAME_VERSION,
    )
