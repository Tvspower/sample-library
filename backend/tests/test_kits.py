import sqlite3
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.analysis.model_files import MODEL_ID
from app.search import kits
from app.search.similar import VECTOR_LENGTH, small_vector
from tests.library import add_sound

KINDS = {
    "Kick": ("Drums", "Kick"),
    "Snare": ("Drums", "Snare"),
    "Hi-Hat": ("Drums", "Hi-Hat"),
    "Bass": ("Bass", "808/Sub"),
}


@pytest.fixture(autouse=True)
def no_surprise(monkeypatch: pytest.MonkeyPatch) -> None:
    """Without chance, a rule decides every kit in which the sounds differ."""
    monkeypatch.setattr(kits, "SURPRISE", 0)


def add(library: sqlite3.Connection, slot: str, path: str, **details: Any) -> int:  # noqa: ANN401
    category, sub_category = KINDS[slot]
    details = {"category": category, "sub_category": sub_category, **details}
    sample_id = add_sound(library, path, **details)
    with library:
        library.execute(
            "UPDATE samples SET filename = ? WHERE id = ?", (Path(path).name, sample_id)
        )
    return sample_id


def save_character(library: sqlite3.Connection, sample_id: int, *values: float) -> None:
    vector = np.zeros(VECTOR_LENGTH, dtype="<f4")
    vector[: len(values)] = values
    with library:
        library.execute(
            "INSERT INTO embeddings VALUES (?, ?, ?)",
            (sample_id, MODEL_ID, (vector / np.linalg.norm(vector)).tobytes()),
        )


def make_small(library: sqlite3.Connection, sample_id: int) -> None:
    """Store the vector as the shared library does."""
    where = "WHERE sample_id = ?"
    [vector] = library.execute(f"SELECT vector FROM embeddings {where}", (sample_id,)).fetchone()  # noqa: S608
    with library:
        library.execute(
            f"UPDATE embeddings SET vector = ? {where}",  # noqa: S608
            (small_vector(vector), sample_id),
        )


def new_kit(client: TestClient, **query: int | list[int] | str) -> dict[str, str | None]:
    response = client.get("/api/kits/new", params=dict(query))
    assert response.status_code == 200, response.text
    return {
        piece["slot"]: piece["sample"] and piece["sample"]["filename"]
        for piece in response.json()["pieces"]
    }


def test_a_kit_has_one_usable_sound_for_each_place(
    client: TestClient, library: sqlite3.Connection
) -> None:
    add(library, "Kick", "kick.wav")
    add(library, "Snare", "clap.wav", sub_category="Clap")
    add(library, "Hi-Hat", "hat loop.wav", sample_type="loop")
    missing = add(library, "Hi-Hat", "gone hat.wav")
    corrections: dict[str, str | None] = {"category": "Synth"}
    add_sound(library, "really a pad.wav", category="Bass", corrections=corrections)
    with library:
        library.execute(
            "UPDATE sample_locations SET is_missing = 1 WHERE sample_id = ?", (missing,)
        )

    assert new_kit(client) == {
        "Kick": "kick.wav",
        "Snare": "clap.wav",
        "Hi-Hat": None,
        "Bass": None,
    }


def put_online(library: sqlite3.Connection, *sample_ids: int) -> None:
    with library:
        library.execute("INSERT OR IGNORE INTO shared_packs VALUES (1, 'originals', 'previews')")
        for sample_id in sample_ids:
            library.execute("DELETE FROM sample_locations WHERE sample_id = ?", (sample_id,))
            library.execute("INSERT INTO shared_sounds VALUES (?, 1, 0, 1, 0, 1)", (sample_id,))


def test_sounds_that_are_only_online_are_used_too(
    client: TestClient, library: sqlite3.Connection
) -> None:
    kick, other = add(library, "Kick", "kick.wav"), add(library, "Kick", "other.wav")
    snare = add(library, "Snare", "snare.wav")
    add(library, "Bass", "bass.wav")
    put_online(library, kick, other, snare)

    kit = client.get("/api/kits/new", params={"keep": kick}).json()

    sounds = [piece["sample"] for piece in kit["pieces"]]
    assert [sound and (sound["filename"], sound["is_online"]) for sound in sounds] == [
        ("kick.wav", True),
        ("snare.wav", True),
        None,
        ("bass.wav", False),
    ]


def test_downloaded_sounds_are_not_a_pack(
    client: TestClient,
    library: sqlite3.Connection,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """They all lie in one folder, which can be inside an imported one."""
    monkeypatch.setenv("SAMPLE_LIBRARY_ORIGINALS_DIR", str(tmp_path))
    with library:
        library.execute(
            "INSERT INTO imports (folder, status) VALUES (?, 'finished')", (str(tmp_path),)
        )
    kick = add(library, "Kick", str(tmp_path / "Klank" / "dusty kick.wav"))
    add(library, "Snare", str(tmp_path / "Klank" / "clean snare.wav"))
    add(library, "Snare", str(tmp_path / "Pack" / "dusty snare.wav"))

    assert new_kit(client, keep=kick)["Snare"] == "dusty snare.wav"


def test_an_empty_library_gives_an_empty_kit(client: TestClient) -> None:
    assert set(new_kit(client).values()) == {None}


@pytest.mark.parametrize("path", ["{pack}/{slot}s/{slot}.wav", "{slot}s/{pack}_{slot}.wav"])
def test_sounds_from_one_pack_go_together(
    client: TestClient, library: sqlite3.Connection, path: str
) -> None:
    """The folders show the pack, or a word in the names does."""
    ids = {
        (pack, slot): add(library, slot, path.format(pack=pack, slot=slot))
        for pack in ("Dusty", "Neon", "Trap")
        for slot in KINDS
    }

    response = client.get("/api/kits/new", params={"keep": ids["Neon", "Snare"]}).json()

    assert [piece["sample"]["id"] for piece in response["pieces"]] == [
        ids["Neon", slot] for slot in KINDS
    ]


@pytest.mark.parametrize("some_online", [False, True])
def test_sounds_with_the_same_character_go_together(
    client: TestClient, library: sqlite3.Connection, some_online: bool
) -> None:
    ids = {}
    for kind, slot in enumerate(KINDS):
        for number in range(12):
            sample_id = ids[slot, number] = add(library, slot, f"{slot} {number}.wav")
            # Every kind has its own strong direction. What is left points to one of 12 characters.
            vector = [0.0] * (4 + 12)
            vector[kind], vector[4 + number] = 3, 1
            save_character(library, sample_id, *vector)
            if some_online and number % 2:
                put_online(library, sample_id)
                make_small(library, sample_id)

    kit = new_kit(client, keep=ids["Kick", 7])

    assert list(kit.values()) == [f"{slot} 7.wav" for slot in KINDS]


def test_kept_sounds_stay_and_skipped_ones_are_a_last_resort(
    client: TestClient, library: sqlite3.Connection
) -> None:
    kick = add(library, "Kick", "kick.wav")
    snares = [add(library, "Snare", f"snare {number}.wav") for number in range(3)]

    kit = new_kit(client, keep=kick, skip=[kick, *snares[:2]])
    assert (kit["Kick"], kit["Snare"]) == ("kick.wav", "snare 2.wav")
    assert new_kit(client, keep=kick, skip=snares)["Snare"] is not None


@pytest.mark.parametrize(
    ("good", "bad"),
    [
        ({"key_root": "C", "key_mode": "major"}, {"key_root": "F#", "key_mode": "major"}),
        ({"category_confidence": 0.9}, {"category_confidence": 0.4}),
    ],
)
def test_a_bass_that_fits_better_wins(
    client: TestClient, library: sqlite3.Connection, good: dict[str, Any], bad: dict[str, Any]
) -> None:
    add(library, "Bass", "first bad.wav", **bad)
    add(library, "Bass", "good.wav", **good)
    add(library, "Bass", "last bad.wav", **bad)

    assert new_kit(client, project_key="A minor")["Bass"] == "good.wav"


def test_a_long_kick_is_avoided(client: TestClient, library: sqlite3.Connection) -> None:
    long = add(library, "Kick", "boom.wav")
    add(library, "Kick", "kick.wav")
    with library:
        library.execute("UPDATE samples SET duration_ms = 9000 WHERE id = ?", (long,))

    assert new_kit(client)["Kick"] == "kick.wav"


def test_sounds_that_have_no_place_are_refused(
    client: TestClient, library: sqlite3.Connection
) -> None:
    kicks = [add(library, "Kick", f"kick {number}.wav") for number in range(2)]
    pad = add_sound(library, "pad.wav", category="Synth", sub_category="Pad")

    for keep, reason in ((pad, "is made of"), (kicks, "one sound as its kick"), (99, "no longer")):
        response = client.get("/api/kits/new", params={"keep": keep})
        assert response.status_code == 422
        assert reason in response.json()["detail"]


def test_a_pack_is_found_in_a_library_too_large_to_compare(
    client: TestClient, library: sqlite3.Connection, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(kits, "MOST_COMPARED", 3)
    for number in range(60):
        add(library, "Snare", f"Pack {number}/Snares/snare {number}.wav")
    kick = add(library, "Kick", "Pack 41/Kicks/kick.wav")

    for _ in range(5):
        assert new_kit(client, keep=kick)["Snare"] == "snare 41.wav"


def test_chance_makes_kits_differ(
    client: TestClient, library: sqlite3.Connection, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(kits, "SURPRISE", 0.3)
    for number in range(20):
        add(library, "Kick", f"kick {number}.wav")

    assert len({new_kit(client)["Kick"] for _ in range(20)}) > 3
