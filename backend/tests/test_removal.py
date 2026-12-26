import sqlite3
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.ingest import local_folder
from app.ingest.audio_file import AudioFile, read_audio_file
from app.ingest.local_folder import import_changes
from tests.audio import write_tone
from tests.test_api import PausedImport, import_folder, paused_import, wait_until_done

__all__ = ["paused_import"]


@pytest.fixture
def pack(client: TestClient, tmp_path: Path) -> Path:
    for number, name in enumerate(["kick.wav", "snare.wav", "Loops/break.wav"]):
        write_tone(tmp_path / "Pack" / name, 200 + 50 * number)
    (tmp_path / "Pack" / "broken.wav").write_bytes(b"not audio")
    import_folder(client, tmp_path / "Pack")
    return tmp_path / "Pack"


def sounds(client: TestClient, query: str = "") -> dict[str, dict[str, Any]]:
    items = client.get(f"/api/samples?{query}").json()["items"]
    return {item["filename"]: item for item in items}


def import_id(client: TestClient, folder: Path) -> int:
    ids = {item["folder"]: item["id"] for item in client.get("/api/imports").json()}
    found: int = ids[str(folder)]
    return found


def remove(client: TestClient, folder: Path) -> dict[str, int]:
    """Remove the folder, and return what was said about it before."""
    url = f"/api/imports/{import_id(client, folder)}"
    preview: dict[str, int] = client.get(f"{url}/removal").json()
    assert client.delete(url).status_code == 204
    return preview


def test_a_removed_folder_leaves_the_library_and_its_files_stay(
    client: TestClient, library: sqlite3.Connection, pack: Path, tmp_path: Path
) -> None:
    write_tone(tmp_path / "Pack 2" / "other.wav", 900)
    import_folder(client, tmp_path / "Pack 2")
    sounds(client, "q=kick")
    files = {path: path.read_bytes() for path in pack.rglob("*") if path.is_file()}

    assert remove(client, pack) == {"sounds": 3, "remembered": 0}

    assert list(sounds(client)) == ["other.wav"]
    assert sounds(client, "q=kick") == {}
    assert [item["folder"] for item in client.get("/api/imports").json()] == [
        str(tmp_path / "Pack 2")
    ]
    assert library.execute("SELECT count(*) FROM samples").fetchone()[0] == 1
    assert library.execute("SELECT count(*) FROM import_failures").fetchone()[0] == 0
    assert {path: path.read_bytes() for path in files} == files


def test_adding_the_folder_again_brings_back_what_the_user_did(
    client: TestClient, pack: Path
) -> None:
    before = sounds(client)
    kick, snare = before["kick.wav"]["id"], before["snare.wav"]["id"]
    client.patch(f"/api/samples/{kick}", json={"category": "FX", "add_tags": ["mine"]})
    client.put(f"/api/samples/{snare}/favorite")
    collection = client.post("/api/collections", json={"name": "Track"}).json()["id"]
    client.put(f"/api/collections/{collection}/samples/{kick}")

    assert remove(client, pack) == {"sounds": 3, "remembered": 2}
    assert client.get("/api/collections").json()[0]["count"] == 0
    assert sounds(client, "favorite=true") == {}

    import_folder(client, pack)
    assert len(sounds(client)) == 3
    details = client.get(f"/api/samples/{kick}").json()
    assert (details["category"], details["tags"]) == ("FX", ["mine"])
    assert details["collections"] == [collection]
    assert list(sounds(client, "favorite=true")) == ["snare.wav"]


@pytest.mark.parametrize(
    ("removed", "left"),
    [("Pack", {"break.wav"}), ("Pack/Loops", {"kick.wav", "snare.wav", "break.wav"})],
)
def test_sounds_that_are_also_in_another_folder_stay(
    client: TestClient, pack: Path, tmp_path: Path, removed: str, left: set[str]
) -> None:
    import_folder(client, pack / "Loops")

    assert remove(client, tmp_path / removed)["sounds"] == 3 - len(left)

    assert set(sounds(client)) == left


def test_a_copy_in_another_folder_keeps_the_sound(
    client: TestClient, pack: Path, tmp_path: Path
) -> None:
    copy = tmp_path / "Copies" / "same kick.wav"
    copy.parent.mkdir()
    copy.write_bytes((pack / "kick.wav").read_bytes())
    import_folder(client, copy.parent)

    assert remove(client, pack)["sounds"] == 2

    [sound] = sounds(client).values()
    assert sound["filepath"] == str(copy)


def test_nothing_is_removed_during_an_import(
    client: TestClient, pack: Path, tmp_path: Path, paused_import: PausedImport
) -> None:
    write_tone(tmp_path / "Slow" / "tone.wav")
    client.post("/api/imports", json={"folder": str(tmp_path / "Slow")})

    assert client.delete(f"/api/imports/{import_id(client, pack)}").status_code == 409

    paused_import.go_on.set()
    wait_until_done(client)
    assert len(sounds(client)) == 4


def test_an_unknown_folder_is_refused(client: TestClient) -> None:
    assert client.get("/api/imports/9/removal").status_code == 404
    assert client.delete("/api/imports/9").status_code == 404


def test_new_files_found_during_the_removal_do_not_bring_it_back(
    client: TestClient,
    library: sqlite3.Connection,
    pack: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    folder_id = import_id(client, pack)
    write_tone(pack / "new.wav", 700)

    def remove_and_read(path: Path) -> AudioFile:
        client.delete(f"/api/imports/{folder_id}")
        return read_audio_file(path)

    monkeypatch.setattr(local_folder, "read_audio_file", remove_and_read)
    for _ in range(2):
        changes = import_changes(library, folder_id, {}, lambda: None, lambda: False)
        assert not changes.has_new_sounds

    assert client.get("/api/imports").json() == []
    assert sounds(client) == {}
