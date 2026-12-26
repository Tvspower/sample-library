"""Says who made the sounds of the shared library, and lets people report one that is wrong."""

import sqlite3
from dataclasses import dataclass
from urllib.parse import urlencode

REPORT_ADDRESS = "https://github.com/klank-sounds/sounds/issues/new"


@dataclass(frozen=True)
class Maker:
    author: str | None
    license_id: str | None
    license_url: str | None
    sounds: int


def list_makers(connection: sqlite3.Connection) -> list[Maker]:
    """Everyone who made something in the shared library, by name."""
    rows = connection.execute(
        """
        SELECT author, license_id, min(license_url) AS license_url,
            count(DISTINCT sample_id) AS sounds
        FROM shared_sounds JOIN sample_sources USING (sample_id)
        JOIN sources ON sources.id = source_id
        GROUP BY author, license_id
        ORDER BY author IS NULL, author COLLATE NOCASE, license_id
        """
    )
    return [Maker(**dict(row)) for row in rows]


def report_address(connection: sqlite3.Connection, sample_id: int) -> str | None:
    """A web form about this sound, or None for a sound that is not in the shared library.

    Only what the shared library itself says about the sound is filled in.
    """
    row = connection.execute(
        """
        SELECT filename, sha256 FROM shared_sounds JOIN samples ON samples.id = sample_id
        WHERE sample_id = ?
        """,
        (sample_id,),
    ).fetchone()
    if row is None:
        return None
    body = f"What is wrong with this sound?\n\n\n\nSound: {row['filename']}\nID: {row['sha256']}\n"
    return f"{REPORT_ADDRESS}?{urlencode({'title': f'Report: {row["filename"]}', 'body': body})}"
