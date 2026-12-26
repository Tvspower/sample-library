"""What the user does with several selected sounds at once."""

import sqlite3
from collections.abc import Sequence
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.api.dependencies import Database
from app.api.samples import Sample
from app.db.corrections import Correction, InvalidCorrectionError, save_correction
from app.db.samples import read_samples

MOST_SELECTED = 500

router = APIRouter(prefix="/selection")


class Selection(BaseModel):
    sample_ids: Annotated[list[int], Field(min_length=1, max_length=MOST_SELECTED)]


class FavoriteSelection(Selection):
    favorite: bool


class CollectSelection(Selection):
    collection_id: int


class CorrectSelection(Selection):
    correction: Correction


@router.post("/favorite", status_code=204)
def set_favorites(selection: FavoriteSelection, database: Database) -> None:
    query = "DELETE FROM favorites WHERE sample_id = ?"
    if selection.favorite:
        query = "INSERT INTO favorites VALUES (?) ON CONFLICT DO NOTHING"
    _write(database, query, [(sample_id,) for sample_id in selection.sample_ids])


@router.post("/collect", status_code=204)
def collect(selection: CollectSelection, database: Database) -> None:
    """Add the sounds to a collection. Those that are in it already stay."""
    collection_id = selection.collection_id
    if not database.execute("SELECT 1 FROM collections WHERE id = ?", (collection_id,)).fetchone():
        raise HTTPException(404, "There is no such collection.")
    _write(
        database,
        "INSERT INTO collection_samples VALUES (?, ?) ON CONFLICT DO NOTHING",
        [(collection_id, sample_id) for sample_id in selection.sample_ids],
    )


@router.post("/correct")
def correct(selection: CorrectSelection, database: Database) -> list[Sample]:
    """Save the same corrections for every sound, or for none if one of them is refused."""
    sounds = read_samples(database, selection.sample_ids)
    if len(sounds) < len(set(selection.sample_ids)):
        raise _not_found()
    try:
        with database:
            for sound in sounds:
                save_correction(
                    database,
                    sound["id"],
                    selection.correction,
                    sound["category"],
                    sound["sub_category"],
                )
    except InvalidCorrectionError as error:
        raise HTTPException(422, str(error)) from error
    changed = read_samples(database, selection.sample_ids)
    return [Sample.model_validate(dict(row)) for row in changed]


@router.post("/drags", status_code=204)
def record_drags(selection: Selection, database: Database) -> None:
    """Remember that the sounds were dragged out of the app together, just now."""
    # The last one comes first in the list of recently used sounds, so this keeps their order.
    rows = [(sample_id,) for sample_id in reversed(selection.sample_ids)]
    _write(database, "INSERT INTO drags (sample_id) VALUES (?)", rows)


def _write(database: Database, query: str, rows: Sequence[tuple[int, ...]]) -> None:
    try:
        with database:
            database.executemany(query, rows)
    except sqlite3.IntegrityError as error:
        raise _not_found() from error


def _not_found() -> HTTPException:
    return HTTPException(404, "Some of these sounds are no longer in the library.")
