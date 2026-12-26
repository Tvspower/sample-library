from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.api.dependencies import Database, Runner
from app.ingest.removal import preview_removal, remove_folder
from app.ingest.runner import ImportBusyError

router = APIRouter(prefix="/imports")

SELECT_IMPORTS = """
    SELECT *, (SELECT count(*) FROM import_failures WHERE import_id = imports.id) AS files_failed
    FROM imports
"""


class ImportRequest(BaseModel):
    folder: str


class Import(BaseModel):
    id: int
    folder: str
    status: Literal["running", "stopped", "finished", "failed"]
    error: str | None
    files_total: int | None
    files_done: int
    files_added: int
    files_failed: int


class ImportFailure(BaseModel):
    filepath: str
    error: str


class RemovalPreview(BaseModel):
    sounds: int
    """Sounds that leave the library. Those that are also in another folder stay."""
    remembered: int
    """Those of them with the user's own tags, a heart, a collection or a use."""


@router.post("", status_code=202)
def create_import(request: ImportRequest, database: Database, runner: Runner) -> Import:
    """Import a folder in the background. A folder that was imported before is updated."""
    folder = Path(request.folder)
    if not folder.is_absolute() or not folder.is_dir():
        raise HTTPException(422, "Choose a folder that exists, with its full path.")
    try:
        import_id = runner.start(folder)
    except ImportBusyError as error:
        raise HTTPException(409, "Another import is still running.") from error
    return _import_or_404(database, import_id)


@router.get("")
def list_imports(database: Database) -> list[Import]:
    rows = database.execute(f"{SELECT_IMPORTS} ORDER BY id")
    return [Import.model_validate(dict(row)) for row in rows]


@router.post("/{import_id}/stop", status_code=202)
def stop_import(import_id: int, database: Database, runner: Runner) -> Import:
    """Stop after the file being read now. Importing the folder again continues."""
    found = _import_or_404(database, import_id)
    runner.stop(import_id)
    return found


@router.get("/{import_id}/failures")
def list_failures(import_id: int, database: Database) -> list[ImportFailure]:
    _import_or_404(database, import_id)
    rows = database.execute(
        "SELECT filepath, error FROM import_failures WHERE import_id = ? ORDER BY filepath",
        (import_id,),
    )
    return [ImportFailure.model_validate(dict(row)) for row in rows]


@router.get("/{import_id}/removal")
def read_removal(import_id: int, database: Database) -> RemovalPreview:
    """What removing the folder would do."""
    _import_or_404(database, import_id)
    return RemovalPreview.model_validate(preview_removal(database, import_id)._asdict())


@router.delete("/{import_id}", status_code=204)
def remove_import(import_id: int, database: Database, runner: Runner) -> None:
    """Take the folder and its sounds out of the library. Never touches a file."""
    _import_or_404(database, import_id)
    if runner.is_running():
        raise HTTPException(409, "Wait until the import has ended.")
    remove_folder(database, import_id)


def _import_or_404(database: Database, import_id: int) -> Import:
    row = database.execute(f"{SELECT_IMPORTS} WHERE id = ?", (import_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "There is no such import.")
    return Import.model_validate(dict(row))
