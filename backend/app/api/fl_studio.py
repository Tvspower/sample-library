from dataclasses import asdict
from pathlib import Path

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.api.dependencies import Database, OnlineFiles
from app.fl_studio import copy_collection, last_folder

router = APIRouter(prefix="/fl-studio")


class CopyFolder(BaseModel):
    folder: str | None
    """The folder that was copied to last."""


class CopyRequest(BaseModel):
    collection_id: int
    folder: str


class CopyFailure(BaseModel):
    filename: str
    error: str


class CopyReport(BaseModel):
    path: str
    """The collection's own subfolder."""
    copied: int
    already_there: int
    failed: list[CopyFailure]


@router.get("/folder")
def read_folder(database: Database) -> CopyFolder:
    return CopyFolder(folder=last_folder(database))


@router.post("/copies")
def copy_to_folder(request: CopyRequest, database: Database, online: OnlineFiles) -> CopyReport:
    """Copy a collection's new sounds. Files that were copied before are never changed."""
    folder = Path(request.folder)
    if not folder.is_absolute():
        raise HTTPException(422, "Choose a folder with its full path.")
    if not database.execute(
        "SELECT 1 FROM collections WHERE id = ?", (request.collection_id,)
    ).fetchone():
        raise HTTPException(404, "There is no such collection.")
    try:
        result = copy_collection(database, request.collection_id, folder, online)
    except OSError as error:
        raise HTTPException(422, f"The folder could not be made: {error.strerror}") from error
    return CopyReport.model_validate(asdict(result) | {"path": str(result.path)})
