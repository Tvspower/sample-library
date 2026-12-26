"""Turns a description such as "dusty vinyl snare" into a vector to compare sounds with."""

import importlib.util
import threading
from pathlib import Path
from typing import TYPE_CHECKING

from app.analysis.classify import Vectors
from app.analysis.tagger import TaggerFiles
from app.search.idle import IdleTimer
from app.search.known_words import describe

if TYPE_CHECKING:
    from app.analysis.clap import ClapTextModel

REMEMBERED_DESCRIPTIONS = 200


class DescriptionReader:
    """Loads the AI model for the first description, and frees it again when it is not used.

    It takes about 500 MB, and most sessions may never need it. Without the model, only common
    words are understood.
    """

    def __init__(self, model_folder: Path, tagger: TaggerFiles) -> None:
        self._tagger = tagger
        self._folder = model_folder
        self._lock = threading.Lock()
        self._model: ClapTextModel | None = None
        self._remembered: dict[str, Vectors] = {}
        self._idle = IdleTimer(self._free)

    def read(self, description: str) -> Vectors:
        with self._lock:
            if description not in self._remembered:
                model = self._load()
                # Not remembered, because the model may arrive later and is more precise.
                if model is None:
                    return describe(description)
                vector = model.embed_texts([description])[0]
                if len(self._remembered) == REMEMBERED_DESCRIPTIONS:
                    del self._remembered[next(iter(self._remembered))]
                self._remembered[description] = vector
                self._idle.restart()
            return self._remembered[description]

    def _free(self) -> None:
        with self._lock:
            self._model = None

    def _load(self) -> "ClapTextModel | None":
        if self._model is None:
            if not self._tagger.is_complete():
                return None
            self._tagger.activate()
            # While developing, these are optional.
            if not all(importlib.util.find_spec(name) for name in ("onnxruntime", "tokenizers")):
                return None
            from app.analysis.clap import ClapTextModel

            self._model = ClapTextModel(self._folder)
        return self._model
