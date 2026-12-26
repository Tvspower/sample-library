"""Saves what the user knows better than the analysis. The analysis itself is never changed."""

import sqlite3
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.analysis.taxonomy import TAXONOMY
from app.search.filters import KEY_PATTERN, SampleType

TagName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Resettable = Literal["category", "sample_type", "bpm", "key"]

STORED_FIELDS: dict[str, tuple[str, ...]] = {
    # A category and its sub-category only make sense together.
    "category": ("category", "sub_category"),
    "sample_type": ("sample_type",),
    "bpm": ("bpm",),
    "key": ("key_root", "key_mode"),
}


class InvalidCorrectionError(Exception):
    """The new value does not fit the sound's other values."""


class Correction(BaseModel):
    """Only the fields that are sent change. null means that the sound has no such value."""

    model_config = ConfigDict(extra="forbid")

    category: str | None = None
    sub_category: str | None = None
    sample_type: SampleType = "unknown"
    bpm: float | None = Field(default=None, gt=0, lt=1000)
    key: str | None = Field(default=None, pattern=KEY_PATTERN, description='Such as "C# minor".')
    automatic: set[Resettable] = Field(
        default=set(),
        description='Fields to return to the automatic value. "category" includes sub_category.',
    )
    add_tags: list[TagName] = []
    remove_tags: list[TagName] = []

    @model_validator(mode="after")
    def _is_not_contradictory(self) -> Self:
        changed = self.model_fields_set
        if self.automatic & changed or ("category" in self.automatic and "sub_category" in changed):
            raise ValueError("A field cannot be corrected and automatic at once.")
        if {tag.casefold() for tag in self.add_tags} & {tag.casefold() for tag in self.remove_tags}:
            raise ValueError("A tag cannot be added and removed at once.")
        return self


def save_correction(
    connection: sqlite3.Connection,
    sample_id: int,
    correction: Correction,
    category: str | None,
    sub_category: str | None,
) -> None:
    """Save a correction to a sound that now has this category and sub-category.

    The caller commits, because several sounds can be corrected together.
    """
    changed = correction.model_fields_set
    values: dict[str, str | None] = {}
    if changed & {"category", "sub_category"}:
        values["category"], values["sub_category"] = _corrected_category(
            correction, category, sub_category
        )
    if "sample_type" in changed:
        values["sample_type"] = correction.sample_type
    if "bpm" in changed:
        values["bpm"] = None if correction.bpm is None else str(correction.bpm)
    if "key" in changed:
        root, mode = correction.key.split() if correction.key else (None, None)
        values["key_root"], values["key_mode"] = root, mode

    for field in correction.automatic:
        for stored in STORED_FIELDS[field]:
            connection.execute(
                "DELETE FROM user_overrides WHERE sample_id = ? AND field = ?",
                (sample_id, stored),
            )
    connection.executemany(
        "INSERT OR REPLACE INTO user_overrides (sample_id, field, value) VALUES (?, ?, ?)",
        [(sample_id, field, value) for field, value in values.items()],
    )
    for tag in correction.add_tags:
        _add_tag(connection, sample_id, tag)
    for tag in correction.remove_tags:
        _remove_tag(connection, sample_id, tag)


def _corrected_category(
    correction: Correction, category: str | None, sub_category: str | None
) -> tuple[str | None, str | None]:
    changed = correction.model_fields_set
    if "category" in changed:
        category = correction.category
        if category is not None and category not in TAXONOMY:
            raise InvalidCorrectionError(f"There is no category called {category}.")
    fitting = TAXONOMY.get(category, ()) if category else ()
    if "sub_category" in changed:
        sub_category = correction.sub_category
        if sub_category is not None and sub_category not in fitting:
            raise InvalidCorrectionError(f"{sub_category} is not part of {category}.")
    elif sub_category not in fitting:
        sub_category = None
    return category, sub_category


def _add_tag(connection: sqlite3.Connection, sample_id: int, name: str) -> None:
    connection.execute("INSERT OR IGNORE INTO tags (name) VALUES (?)", (name,))
    connection.execute(
        """
        DELETE FROM removed_tags
        WHERE sample_id = ? AND tag_id = (SELECT id FROM tags WHERE name = ?)
        """,
        (sample_id, name),
    )
    connection.execute(
        """
        INSERT OR IGNORE INTO sample_tags (sample_id, tag_id, origin)
        SELECT ?, id, 'user' FROM tags WHERE name = ?
        """,
        (sample_id, name),
    )


def _remove_tag(connection: sqlite3.Connection, sample_id: int, name: str) -> None:
    tag = connection.execute("SELECT id FROM tags WHERE name = ?", (name,)).fetchone()
    if tag is None:
        return
    connection.execute(
        "INSERT OR IGNORE INTO removed_tags (sample_id, tag_id) VALUES (?, ?)",
        (sample_id, tag["id"]),
    )
    connection.execute(
        "DELETE FROM sample_tags WHERE sample_id = ? AND tag_id = ?", (sample_id, tag["id"])
    )
