from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from app.api.dependencies import Database, Shared
from app.shared.credits import Maker, list_makers

router = APIRouter(prefix="/shared-library")


class SharedLibraryStatus(BaseModel):
    state: Literal["off", "downloading", "adding", "on", "removing", "failed"]
    done: int
    """In bytes while downloading, and in sounds while adding."""
    total: int
    error: str | None
    sounds: int


@router.get("")
def read_shared_library(database: Database, shared: Shared) -> SharedLibraryStatus:
    status = shared.status
    sounds = database.execute("SELECT count(*) FROM shared_sounds").fetchone()[0]
    return SharedLibraryStatus(
        state=status.state,
        done=status.done,
        total=status.total,
        error=status.error,
        sounds=sounds,
    )


@router.get("/makers")
def read_makers(database: Database) -> list[Maker]:
    """Who to thank for the sounds, with the license and the number of sounds."""
    return list_makers(database)


@router.put("", status_code=202)
def turn_on(database: Database, shared: Shared) -> SharedLibraryStatus:
    """Add the sounds of Klank's shared library, or try again after a failure."""
    shared.turn_on()
    return read_shared_library(database, shared)


@router.delete("", status_code=202)
def turn_off(database: Database, shared: Shared) -> SharedLibraryStatus:
    """Take the shared sounds out again. Files that were downloaded to use them stay."""
    shared.turn_off()
    return read_shared_library(database, shared)
