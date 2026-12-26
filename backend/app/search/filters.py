"""Turns the filters a user picked into SQL conditions on the samples table."""

import os
from typing import Annotated, Literal, get_args

from pydantic import BaseModel, Field

from app.search.words import search_expression

KeyRoot = Literal["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
KeyMode = Literal["major", "minor"]
SampleType = Literal["one_shot", "loop", "unknown"]

KEY_PATTERN = f"^({'|'.join(get_args(KeyRoot))}) ({'|'.join(get_args(KeyMode))})$"

# How far a loop can be slowed down or sped up before it clearly sounds different.
MOST_STRETCH = 0.1

Condition = tuple[str, list[str | float]]

IS_SHARED = "EXISTS (SELECT 1 FROM shared_sounds WHERE sample_id = samples.id)"
IS_HERE = """EXISTS (SELECT 1 FROM sample_locations
    WHERE sample_id = samples.id AND NOT is_missing)"""
# A sound that has neither was replaced by an edited version of its file.
# EXISTS lets SQLite walk the name index in order. With IN, it sorts every match instead.
IS_LISTED = f"""(EXISTS (SELECT 1 FROM sample_locations WHERE sample_id = samples.id)
    OR {IS_SHARED})"""  # noqa: S608


# Left alone, SQLite may pick the name index even when nothing is sorted by name. Reading the sounds
# as they are stored is then three times faster.
SOUNDS = "samples NOT INDEXED LEFT JOIN analysis ON analysis.sample_id = samples.id"
SOUNDS_BY_NAME = (
    "samples INDEXED BY samples_filename LEFT JOIN analysis ON analysis.sample_id = samples.id"
)


def effective(field: str) -> str:
    """SQL for a sound's value: the user's correction if there is one, else the analysis."""
    # A correction can be NULL ("this sound has no BPM"), so coalesce() would lose it.
    return f"""CASE
        WHEN samples.id IN (SELECT sample_id FROM user_overrides WHERE field = '{field}')
        THEN (SELECT value FROM user_overrides
              WHERE sample_id = samples.id AND field = '{field}')
        ELSE analysis.{field} END"""  # noqa: S608


def unsure(field: str, confidence: str, minimum: float) -> str:
    """SQL for whether a sound's value is a guess of the analysis that may well be wrong."""
    return f"""(analysis.{field} IS NOT NULL AND coalesce(analysis.{confidence} < {minimum}, 0)
        AND NOT EXISTS (SELECT 1 FROM user_overrides
                        WHERE sample_id = samples.id AND field = '{field}'))"""  # noqa: S608


CATEGORY = effective("category")
SUB_CATEGORY = effective("sub_category")
SAMPLE_TYPE = f"coalesce({effective('sample_type')}, 'unknown')"
# Corrections are stored as text.
BPM = f"CAST({effective('bpm')} AS REAL)"
KEY_ROOT = effective("key_root")
KEY_MODE = effective("key_mode")
CATEGORY_UNSURE = unsure("category", "category_confidence", 0.6)
BPM_UNSURE = unsure("bpm", "bpm_confidence", 0.6)
# This one says how well the notes fit the key. Below 0.7, no key is stored at all.
KEY_UNSURE = unsure("key_root", "key_confidence", 0.8)
KEY = f"({KEY_ROOT}) || ' ' || ({KEY_MODE})"


class Filters(BaseModel):
    """Different filters narrow the results. Several values in one filter widen them."""

    q: str = Field(
        default="", description="Words from file names, tags and authors, matched from their start."
    )
    category: list[str] = []
    sub_category: list[str] = []
    untagged: bool = Field(default=False, description="Only show sounds without a category.")
    sample_type: list[SampleType] = []
    bpm_min: float | None = Field(default=None, gt=0)
    bpm_max: float | None = Field(default=None, gt=0)
    key: list[Annotated[str, Field(pattern=KEY_PATTERN)]] = Field(
        default=[], description='Such as "C# minor".'
    )
    tags: list[str] = []
    license: list[str] = Field(default=[], description='A license id, or "unknown".')
    favorite: bool = Field(default=False, description="Only show favorites.")
    missing: bool = Field(
        default=False, description="Only show sounds whose file was gone at the last import."
    )
    on_this_computer: bool = Field(
        default=False, description="Leave out sounds of the shared library that are only online."
    )
    collection: int | None = Field(default=None, description="The id of a collection.")
    folder: str | None = Field(
        default=None, description="Only show sounds in this folder or in its own folders."
    )
    recently_used: bool = Field(
        default=False, description="Only show sounds that were dragged out of the app."
    )
    project_bpm: float | None = Field(
        default=None,
        gt=0,
        description="Leave out loops that need much stretching to play at this BPM, or at half or"
        " double speed, and loops without a BPM.",
    )
    project_key: str | None = Field(
        default=None,
        pattern=KEY_PATTERN,
        description="Leave out sounds in a key that is not closely related to this one.",
    )


def matching(filters: Filters) -> Condition:
    """Return a condition on SOUNDS for those that pass every filter, and its values."""
    conditions: list[Condition] = []
    if filters.folder is None:
        conditions.append((IS_LISTED, []))
    else:
        # EXISTS for the same reason as in IS_LISTED. Sounds that are only online are in no folder.
        in_folder = """EXISTS (SELECT 1 FROM sample_locations
            WHERE sample_id = samples.id AND filepath >= ? AND filepath < ?)"""
        conditions.append((in_folder, list(path_range(filters.folder))))
    if filters.q.strip():
        expression = search_expression(filters.q)
        if expression is None:
            conditions.append(("FALSE", []))
        else:
            conditions.append(
                (
                    "samples.id IN (SELECT rowid FROM search_words WHERE search_words MATCH ?)",
                    [expression],
                )
            )
    if filters.category:
        conditions.append(_one_of(CATEGORY, filters.category))
    if filters.sub_category:
        conditions.append(_one_of(SUB_CATEGORY, filters.sub_category))
    if filters.untagged:
        conditions.append((f"({CATEGORY}) IS NULL", []))
    if filters.sample_type:
        conditions.append(_one_of(SAMPLE_TYPE, filters.sample_type))
    if filters.bpm_min is not None:
        conditions.append((f"{BPM} >= ?", [filters.bpm_min]))
    if filters.bpm_max is not None:
        conditions.append((f"{BPM} <= ?", [filters.bpm_max]))
    if filters.key:
        conditions.append(_one_of(KEY, filters.key))
    if filters.tags:
        tagged, values = _one_of("name", filters.tags)
        conditions.append(
            (
                f"""samples.id IN (SELECT sample_id FROM sample_tags JOIN tags ON tags.id = tag_id
                    WHERE {tagged})""",  # noqa: S608
                values,
            )
        )
    if filters.license:
        conditions.append(_licensed(filters.license))
    if filters.favorite:
        conditions.append(("samples.id IN (SELECT sample_id FROM favorites)", []))
    if filters.missing:
        conditions.append((f"NOT {IS_HERE} AND NOT {IS_SHARED}", []))
    if filters.on_this_computer:
        conditions.append((IS_HERE, []))
    if filters.collection is not None:
        conditions.append(
            (
                "samples.id IN (SELECT sample_id FROM collection_samples WHERE collection_id = ?)",
                [filters.collection],
            )
        )
    if filters.recently_used:
        conditions.append(("samples.id IN (SELECT sample_id FROM drags)", []))
    if filters.project_bpm is not None:
        conditions.append(_fits_tempo(filters.project_bpm))
    if filters.project_key is not None:
        fits, values = _one_of(KEY, related_keys(filters.project_key))
        conditions.append((f"({KEY}) IS NULL OR {fits}", values))
    return (
        " AND ".join(f"({sql})" for sql, _ in conditions),
        [value for _, values in conditions for value in values],
    )


def path_range(folder: str) -> tuple[str, str]:
    """Return where the paths inside a folder start and end in sorted order."""
    start = os.path.join(folder, "")  # noqa: PTH118 - Path drops the trailing separator
    return start, start[:-1] + chr(ord(os.sep) + 1)


def needs_analysis(filters: Filters) -> bool:
    return bool(
        filters.category
        or filters.sub_category
        or filters.untagged
        or filters.sample_type
        or filters.key
        or filters.bpm_min is not None
        or filters.bpm_max is not None
        or filters.project_bpm is not None
        or filters.project_key is not None
    )


def _one_of(expression: str, values: list[str] | list[SampleType]) -> Condition:
    return f"{expression} IN ({', '.join('?' * len(values))})", list(values)


def _fits_tempo(project_bpm: float) -> Condition:
    tempos = (project_bpm, project_bpm / 2, project_bpm * 2)
    in_range = " OR ".join([f"{BPM} BETWEEN ? AND ?"] * len(tempos))
    limits = [bpm * (1 + change) for bpm in tempos for change in (-MOST_STRETCH, MOST_STRETCH)]
    # The tempo of a one-shot does not matter. A sound that is not analyzed yet may still fit.
    condition = f"{SAMPLE_TYPE} = 'one_shot' OR ({SAMPLE_TYPE} = 'unknown' AND {BPM} IS NULL)"
    return f"{condition} OR {in_range}", list(limits)


def related_keys(key: str) -> list[str]:
    """Return the keys that share at least six of their seven notes with this one."""
    pitches = get_args(KeyRoot)
    root, mode = key.split(" ")
    # A minor key has the notes of the major key three semitones up.
    major = pitches.index(root) + (3 if mode == "minor" else 0)
    # Moving seven semitones either way changes a single note.
    majors = (major, major + 7, major - 7)
    return [f"{pitches[pitch % 12]} major" for pitch in majors] + [
        f"{pitches[(pitch - 3) % 12]} minor" for pitch in majors
    ]


def _licensed(licenses: list[str]) -> Condition:
    sql, values = _one_of("license_id", licenses)
    sources = "FROM sample_sources JOIN sources ON sources.id = source_id"
    condition = f"samples.id IN (SELECT sample_id {sources} WHERE {sql})"  # noqa: S608
    if "unknown" in licenses:
        # The user's own files have no source record.
        condition += " OR NOT EXISTS (SELECT 1 FROM sample_sources WHERE sample_id = samples.id)"
    return condition, values
