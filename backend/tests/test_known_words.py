import re

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.search import known_words
from app.search.known_words import (
    LONGEST_PHRASE,
    VECTORS,
    UnknownWordsError,
    describe,
    read_words,
)

KNOWN = {
    word: np.eye(5, dtype=np.float32)[number]
    for number, word in enumerate(("dusty", "snare", "hi hat", "hat", "glass"))
}


@pytest.fixture
def few_words(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(known_words, "_vectors", lambda: KNOWN)


@pytest.mark.usefixtures("few_words")
@pytest.mark.parametrize(
    ("description", "expected"),
    [
        ("dusty", ["dusty"]),
        ("A Dusty, snare!", ["dusty", "snare"]),
        ("some hi-hats with the snares", ["snare", "hi hat"]),
        ("hats", ["hat"]),
        ("glass", ["glass"]),
    ],
)
def test_a_description_is_the_average_of_its_words(description: str, expected: list[str]) -> None:
    vector = describe(description)
    assert [word for word, known in KNOWN.items() if vector @ known > 0] == expected
    assert np.linalg.norm(vector) == pytest.approx(1)


@pytest.mark.usefixtures("few_words")
@pytest.mark.parametrize(
    ("description", "unknown"),
    [("dusty flurb and blib", ["flurb", "blib"]), ("the", []), ("太鼓", ["太鼓"])],
)
def test_unknown_words_are_named(description: str, unknown: list[str]) -> None:
    with pytest.raises(UnknownWordsError) as raised:
        describe(description)
    assert raised.value.words == unknown


def test_every_word_can_be_found() -> None:
    words = read_words()
    assert words == sorted(set(words))
    for word in words:
        assert re.fullmatch(r"[a-z0-9]+( [a-z0-9]+)*", word)
        assert len(word.split()) <= LONGEST_PHRASE
    # Fails when the list was changed without running `just describe-words`.
    assert np.load(VECTORS).shape == (len(words), 512)


def test_related_words_are_closer_than_others() -> None:
    kick = describe("punchy kick")
    assert kick @ describe("kick drum") > kick @ describe("ethereal choir")
    assert describe("rainy") @ describe("rain") > describe("rainy") @ describe("violin")


def test_the_app_says_which_words_it_does_not_know(client: TestClient) -> None:
    url = "/api/samples/by-description"
    assert client.get(url, params={"description": "dusty snare"}).status_code == 200
    response = client.get(url, params={"description": "dusty flurb"})
    assert response.status_code == 503
    assert response.json()["detail"].startswith("Klank cannot search for “flurb” yet.")
