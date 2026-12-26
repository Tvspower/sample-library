from typing import Annotated

import numpy as np
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.api.dependencies import Database
from app.api.samples import Sample
from app.db.samples import read_samples
from app.search.filters import KEY_PATTERN
from app.search.kits import SLOTS, NotForKitsError, Slot, pick_kit

router = APIRouter(prefix="/kits")


class KitRequest(BaseModel):
    keep: list[int] = Field(default=[], description="The ids of sounds that stay in the kit.")
    skip: list[int] = Field(
        default=[],
        max_length=500,
        description="The ids of sounds to use only if there is nothing else.",
    )
    project_key: str | None = Field(
        default=None, pattern=KEY_PATTERN, description="Prefer a bass that goes with this key."
    )


class KitPiece(BaseModel):
    slot: Slot
    sample: Sample | None
    """Empty if the library has no sound for this place."""


class Kit(BaseModel):
    pieces: list[KitPiece]


@router.get("/new")
def make_kit(database: Database, query: Annotated[KitRequest, Query()]) -> Kit:
    """Pick sounds that go together, differently each time. Nothing is saved."""
    try:
        picked = pick_kit(
            database, query.keep, query.skip, query.project_key, np.random.default_rng()
        )
    except NotForKitsError as error:
        raise HTTPException(422, str(error)) from error
    samples = {
        row["id"]: Sample.model_validate(dict(row))
        for row in read_samples(database, list(picked.values()))
    }
    return Kit(
        pieces=[KitPiece(slot=slot, sample=samples.get(picked.get(slot, 0))) for slot in SLOTS]
    )
