"""Ranks sounds by how alike they are to the AI model."""

import sqlite3
import threading
from typing import NamedTuple

import numpy as np
import numpy.typing as npt

from app.analysis.classify import Vectors
from app.analysis.model_files import MODEL_ID
from app.search.filters import SOUNDS, Filters, matching
from app.search.idle import IdleTimer

VECTOR_LENGTH = 512
COMPARED_AT_ONCE = 4096

type SmallVectors = npt.NDArray[np.int8]


class Ranking(NamedTuple):
    sample_ids: list[int]
    """The closest first."""
    not_analyzed: int
    """Sounds that pass the filters but could not be compared yet."""


class SoundVectors:
    """Every sound's vector, kept in memory while it is used.

    One byte per number is a quarter of the size, so 80,000 sounds take about 40 MB. The rounding
    is far smaller than the differences between sounds.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._idle = IdleTimer(self._free)
        self._free()

    def vector_of(self, connection: sqlite3.Connection, sample_id: int) -> Vectors | None:
        ids, vectors, lengths = self._current(connection)
        position = np.searchsorted(ids, sample_id)
        if position == len(ids) or ids[position] != sample_id:
            return None
        vector: Vectors = vectors[position] / lengths[position]
        return vector

    def rank(self, connection: sqlite3.Connection, target: Vectors, filters: Filters) -> Ranking:
        """Rank the sounds that pass the filters, so a narrow search still finds enough."""
        ids, vectors, lengths = self._current(connection)
        condition, values = matching(filters)
        rows = connection.execute(
            f"SELECT samples.id FROM {SOUNDS} WHERE {condition}",  # noqa: S608
            values,
        )
        wanted = np.fromiter((row[0] for row in rows), dtype=np.int64)
        can_rank = np.isin(ids, wanted, assume_unique=True)
        # A few at a time, because calculating takes four times their size.
        closeness = np.concatenate(
            [
                vectors[start : start + COMPARED_AT_ONCE].astype(np.float32) @ target
                for start in range(0, len(ids), COMPARED_AT_ONCE)
            ]
            or [np.empty(0, dtype=np.float32)]
        )
        closeness = (closeness / lengths)[can_rank]
        order = np.argsort(-closeness, kind="stable")
        return Ranking(ids[can_rank][order].tolist(), len(wanted) - int(can_rank.sum()))

    def _free(self) -> None:
        with self._lock:
            self._version: tuple[int, int] | None = None
            self._ids = np.empty(0, dtype=np.int64)
            self._vectors: SmallVectors = np.empty((0, VECTOR_LENGTH), dtype=np.int8)
            self._lengths: Vectors = np.empty(0, dtype=np.float32)

    def _current(self, connection: sqlite3.Connection) -> tuple[np.ndarray, SmallVectors, Vectors]:
        """Load the vectors again if any were added, replaced or deleted."""
        with self._lock:
            # A replaced row gets a new, higher rowid.
            version = tuple(
                connection.execute(
                    "SELECT count(*), coalesce(max(rowid), 0) FROM embeddings"
                ).fetchone()
            )
            if version != self._version:
                rows = connection.execute(
                    "SELECT sample_id, vector FROM embeddings WHERE model_id = ?"
                    " ORDER BY sample_id",
                    (MODEL_ID,),
                )
                ids: list[int] = []
                # Row by row, because all rows at once would take the memory twice.
                vectors = bytearray()
                for row in rows:
                    ids.append(row["sample_id"])
                    vectors += small_vector(row["vector"])
                self._ids = np.array(ids, dtype=np.int64)
                self._vectors = np.frombuffer(vectors, np.int8).reshape(-1, VECTOR_LENGTH)
                self._lengths = np.array(
                    [np.linalg.norm(vector.astype(np.float32)) for vector in self._vectors],
                    dtype=np.float32,
                )
                self._version = version
            self._idle.restart()
            return self._ids, self._vectors, self._lengths


def small_vector(vector: bytes) -> bytes:
    # Those of the shared library are small already.
    if len(vector) == VECTOR_LENGTH:
        return vector
    numbers = np.frombuffer(vector, dtype="<f4")
    small: bytes = (numbers / np.abs(numbers).max() * 127).round().astype(np.int8).tobytes()
    return small


def unit_vector(vector: bytes) -> Vectors:
    """Read a stored vector of either kind, as one of length 1."""
    kind = np.int8 if len(vector) == VECTOR_LENGTH else np.dtype("<f4")
    numbers = np.frombuffer(vector, kind).astype(np.float32)
    unit: Vectors = numbers / np.linalg.norm(numbers)
    return unit
