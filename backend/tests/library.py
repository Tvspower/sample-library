"""Puts sounds straight into the database, for tests that need no audio files."""

import hashlib
import sqlite3


def add_sound(
    library: sqlite3.Connection,
    name: str,
    *,
    tags: tuple[str, ...] = (),
    licenses: tuple[str, ...] = (),
    corrections: dict[str, str | None] | None = None,
    **analysis: str | float,
) -> int:
    with library:
        sample_id = library.execute(
            "INSERT INTO samples (sha256, filename, duration_ms, file_size) VALUES (?, ?, 500, 1)",
            (hashlib.sha256(name.encode()).hexdigest(), name),
        ).lastrowid
        library.execute(
            "INSERT INTO sample_locations (sample_id, filepath) VALUES (?, ?)", (sample_id, name)
        )
        if analysis:
            columns = ", ".join(analysis)
            marks = ", ".join("?" * len(analysis))
            library.execute(
                f"INSERT INTO analysis (sample_id, analysis_version, {columns})"  # noqa: S608
                f" VALUES (?, '1', {marks})",
                (sample_id, *analysis.values()),
            )
        for field, value in (corrections or {}).items():
            library.execute(
                "INSERT INTO user_overrides VALUES (?, ?, ?)", (sample_id, field, value)
            )
        for tag in tags:
            library.execute("INSERT OR IGNORE INTO tags (name) VALUES (?)", (tag,))
            for origin in ("source", "filename"):
                library.execute(
                    "INSERT INTO sample_tags SELECT ?, id, ? FROM tags WHERE name = ?",
                    (sample_id, origin, tag),
                )
        for license_id in licenses:
            source_id = library.execute(
                "INSERT INTO sources (kind, license_id) VALUES ('test', ?)", (license_id,)
            ).lastrowid
            library.execute("INSERT INTO sample_sources VALUES (?, ?)", (sample_id, source_id))
    assert sample_id is not None
    return sample_id
