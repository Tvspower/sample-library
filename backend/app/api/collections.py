import sqlite3
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, StringConstraints
from xlsxwriter.exceptions import XlsxFileError

from app.api.dependencies import Database
from app.credits import CHECK, credit_files, read_credits, save_credits
from app.search.filters import IS_LISTED

router = APIRouter(prefix="/collections")

SELECT_COLLECTIONS = f"""
    SELECT id, name, (
        SELECT count(*) FROM collection_samples JOIN samples ON samples.id = sample_id
        WHERE collection_id = collections.id AND {IS_LISTED}
    ) AS count
    FROM collections
"""  # noqa: S608


class CollectionName(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class Collection(BaseModel):
    id: int
    name: str
    count: int


class CreditsRequest(BaseModel):
    folder: str
    replace: bool = False


class SavedCredits(BaseModel):
    text_file: str
    excel_file: str
    sounds_to_check: int


@router.get("")
def list_collections(database: Database) -> list[Collection]:
    rows = database.execute(f"{SELECT_COLLECTIONS} ORDER BY name COLLATE NOCASE")
    return [Collection.model_validate(dict(row)) for row in rows]


@router.post("", status_code=201)
def create_collection(request: CollectionName, database: Database) -> Collection:
    _refuse_used_name(database, request.name)
    with database:
        created = database.execute(
            "INSERT INTO collections (name) VALUES (?) RETURNING id", (request.name,)
        ).fetchone()
    return _collection_or_404(database, created["id"])


@router.patch("/{collection_id}")
def rename_collection(
    collection_id: int, request: CollectionName, database: Database
) -> Collection:
    _collection_or_404(database, collection_id)
    _refuse_used_name(database, request.name, except_id=collection_id)
    with database:
        database.execute(
            "UPDATE collections SET name = ? WHERE id = ?", (request.name, collection_id)
        )
    return _collection_or_404(database, collection_id)


@router.delete("/{collection_id}", status_code=204)
def delete_collection(collection_id: int, database: Database) -> None:
    """Delete the collection. Its sounds stay in the library."""
    _collection_or_404(database, collection_id)
    with database:
        database.execute("DELETE FROM collections WHERE id = ?", (collection_id,))


@router.put("/{collection_id}/samples/{sample_id}", status_code=204)
def add_to_collection(collection_id: int, sample_id: int, database: Database) -> None:
    try:
        with database:
            database.execute(
                "INSERT INTO collection_samples VALUES (?, ?) ON CONFLICT DO NOTHING",
                (collection_id, sample_id),
            )
    except sqlite3.IntegrityError as error:
        raise HTTPException(404, "There is no such collection or sound.") from error


@router.delete("/{collection_id}/samples/{sample_id}", status_code=204)
def remove_from_collection(collection_id: int, sample_id: int, database: Database) -> None:
    with database:
        database.execute(
            "DELETE FROM collection_samples WHERE collection_id = ? AND sample_id = ?",
            (collection_id, sample_id),
        )


@router.post("/{collection_id}/credits", status_code=201)
def save_collection_credits(
    collection_id: int, request: CreditsRequest, database: Database
) -> SavedCredits:
    """Save who to credit as a text and an Excel file. Replaces older ones only when asked to."""
    collection = _collection_or_404(database, collection_id)
    folder = Path(request.folder)
    if not folder.is_absolute() or not folder.is_dir():
        raise HTTPException(422, "Choose a folder that exists, with its full path.")
    files = credit_files(folder, collection.name)
    if not request.replace and any(file.exists() for file in files):
        raise HTTPException(409, "The folder already has credits for this collection.")
    credits = read_credits(database, collection_id)
    try:
        save_credits(credits, collection.name, files)
    except (OSError, XlsxFileError) as error:
        raise HTTPException(
            400, f"The credits could not be saved. Is the file open in Excel? {error}"
        ) from error
    text_file, excel_file = files
    return SavedCredits(
        text_file=str(text_file),
        excel_file=str(excel_file),
        sounds_to_check=len({credit.sample_id for credit in credits if credit.need == CHECK}),
    )


def _refuse_used_name(database: Database, name: str, except_id: int | None = None) -> None:
    # Collections become Windows folders later, where "Drums" and "drums" are the same name.
    used = database.execute(
        "SELECT id FROM collections WHERE name = ? COLLATE NOCASE AND id IS NOT ?",
        (name, except_id),
    ).fetchone()
    if used:
        raise HTTPException(409, "There already is a collection with that name.")


def _collection_or_404(database: Database, collection_id: int) -> Collection:
    row = database.execute(f"{SELECT_COLLECTIONS} WHERE id = ?", (collection_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "There is no such collection.")
    return Collection.model_validate(dict(row))
