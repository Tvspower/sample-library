"""Understands descriptions of common words without the AI model.

`tools/describe_words.py` let the model work out what each of these words sounds like.
"""

import re
from functools import cache
from pathlib import Path

import numpy as np

from app.analysis.classify import Vectors

WORDS = Path(__file__).with_name("known_words.txt")
VECTORS = Path(__file__).with_name("known_words.npy")
LONGEST_PHRASE = 4
# Words that say nothing about how something sounds.
IGNORED = frozenset(
    [
        "a",
        "an",
        "and",
        "any",
        "are",
        "at",
        "but",
        "by",
        "for",
        "from",
        "has",
        "in",
        "is",
        "it",
        "its",
        "kind",
        "like",
        "me",
        "my",
        "of",
        "on",
        "or",
        "please",
        "quite",
        "really",
        "sample",
        "samples",
        "so",
        "some",
        "something",
        "sort",
        "sounding",
        "sounds",
        "that",
        "the",
        "this",
        "to",
        "very",
        "which",
        "with",
    ]
)


class UnknownWordsError(Exception):
    """Only the AI model understands these words."""

    def __init__(self, words: list[str]) -> None:
        super().__init__(words)
        self.words = words


def read_words() -> list[str]:
    return WORDS.read_text(encoding="utf-8").splitlines()


@cache
def _vectors() -> dict[str, Vectors]:
    vectors = np.load(VECTORS).astype(np.float32)
    vectors /= np.linalg.norm(vectors, axis=1, keepdims=True)
    return dict(zip(read_words(), vectors, strict=True))


def describe(description: str) -> Vectors:
    """The average of the known words and phrases, as a vector of length 1.

    It is less precise than the AI model, which also understands how words belong together. In a
    test with 549 sounds, 8 of the 10 best sounds were also among the model's best 30.
    """
    found: list[Vectors] = []
    unknown: list[str] = []
    words = re.findall(r"[^\W_]+", description.lower().replace("'", ""))
    while words:
        length, vector = _longest_known(words)
        if vector is not None:
            found.append(vector)
        elif words[0] not in IGNORED:
            unknown.append(words[0])
        words = words[length:]
    if unknown or not found:
        raise UnknownWordsError(unknown)
    total: Vectors = np.sum(found, axis=0)
    return total / np.linalg.norm(total)


def _longest_known(words: list[str]) -> tuple[int, Vectors | None]:
    """ "hi hat" means something else than "hi" and "hat", so the longest phrase comes first."""
    known = _vectors()
    for length in range(min(LONGEST_PHRASE, len(words)), 0, -1):
        phrase = " ".join(words[:length])
        # Someone who writes "kicks" means the same as with "kick".
        for spelling in (phrase, phrase.removesuffix("s")):
            if spelling in known:
                return length, known[spelling]
    return 1, None
