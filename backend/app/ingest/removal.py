"""Takes an imported folder out of the library. Never touches a file."""

import sqlite3
import time
from itertools import batched
from typing import NamedTuple

from app.search.filters import IS_SHARED, path_range
from app.search.words import index_outdated

BATCH_SIZE = 2000
# Another write that waits looks again at least this often.
PAUSE_SECONDS = 0.1

# What the user did with a sound. The sound is then kept, out of sight, until its file is added
# again. Recently used sounds may be in a song that still needs their credits.
HAS_OWN_WORK = """(
    id IN (SELECT sample_id FROM user_overrides)
    OR id IN (SELECT sample_id FROM sample_tags WHERE origin = 'user')
    OR id IN (SELECT sample_id FROM removed_tags)
    OR id IN (SELECT sample_id FROM favorites)
    OR id IN (SELECT sample_id FROM collection_samples)
    OR id IN (SELECT sample_id FROM drags)
    OR id IN (SELECT sample_id FROM fl_studio_copies)
)"""


class Removal(NamedTuple):
    sounds: int
    """Those that leave the list. A sound that is also in another folder or
    in the shared library stays."""
    remembered: int
    """Those of them that the user did something with."""


def preview_removal(connection: sqlite3.Connection, import_id: int) -> Removal:
    leaving, values = _leaving(connection, import_id)
    row = connection.execute(
        f"""
        SELECT count(*) AS sounds, coalesce(sum({HAS_OWN_WORK}), 0) AS remembered FROM samples
        WHERE id IN (SELECT sample_id FROM sample_locations WHERE {leaving})
            AND NOT EXISTS (
                SELECT 1 FROM sample_locations WHERE sample_id = samples.id AND NOT ({leaving})
            )
            AND NOT {IS_SHARED}
        """,  # noqa: S608
        [*values, *values],
    ).fetchone()
    return Removal(row["sounds"], row["remembered"])


def remove_folder(connection: sqlite3.Connection, import_id: int) -> None:
    leaving, values = _leaving(connection, import_id)
    with connection:
        rows = connection.execute(
            f"DELETE FROM sample_locations WHERE {leaving} RETURNING sample_id",  # noqa: S608
            values,
        ).fetchall()
        connection.execute("DELETE FROM imports WHERE id = ?", (import_id,))
        remembered = {
            row["id"]
            for row in connection.execute(f"SELECT id FROM samples WHERE {HAS_OWN_WORK}")  # noqa: S608
        }
    # The sounds are out of sight from here. The rest goes in small steps, so that nothing else has
    # to wait long. If the app is closed halfway, some stay in the database unseen.
    leftover = {row["sample_id"] for row in rows} - remembered
    for batch in batched(leftover, BATCH_SIZE, strict=False):
        with connection:
            # The folder may have been added again by now.
            connection.executemany(
                f"""
                DELETE FROM samples WHERE id = ? AND NOT EXISTS (
                    SELECT 1 FROM sample_locations WHERE sample_id = samples.id
                )
                    AND NOT {IS_SHARED}
                """,  # noqa: S608
                [(sample_id,) for sample_id in batch],
            )
        time.sleep(PAUSE_SECONDS)
    index_outdated(connection)


def _leaving(connection: sqlite3.Connection, import_id: int) -> tuple[str, list[str]]:
    """Return a condition on sample_locations for the files that no other import holds."""
    condition = "filepath >= ? AND filepath < ?"
    values: list[str] = []
    others = []
    for row in connection.execute("SELECT id, folder FROM imports"):
        if row["id"] == import_id:
            values = [*path_range(row["folder"]), *values]
        else:
            others.append(f"NOT ({condition})")
            values += path_range(row["folder"])
    return " AND ".join([condition, *others]), values
