import sqlite3
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.analysis.results import ANALYSIS_VERSION
from app.db.analysis import next_waiting, read_progress
from app.ingest.local_folder import run_import, start_import
from app.shared.sound_list import add_list, is_added, remove_list
from tests.library import add_sound
from tests.shared_library import SharedSound, write_list

DOWNLOADS = "https://example.org/"


@pytest.fixture
def shared(tmp_path: Path, library: sqlite3.Connection) -> Path:
    sounds = [SharedSound("kick"), SharedSound("rain", category="FX", vector=(0, 127))]
    path = write_list(tmp_path / "list.db", sounds)
    assert add_list(library, path, "first", DOWNLOADS)
    return path


def listed(client: TestClient, filters: str = "") -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = client.get(f"/api/samples?{filters}").json()["items"]
    return items


def names(client: TestClient, filters: str = "") -> list[str]:
    return [item["filename"] for item in listed(client, filters)]


def save_own_copy(sound: SharedSound, folder: Path, library: sqlite3.Connection) -> Path:
    folder.mkdir(exist_ok=True)
    path = folder / "my name.wav"
    path.write_bytes(sound.audio)
    run_import(library, start_import(library, folder), lambda: False)
    return path


@pytest.mark.usefixtures("shared")
def test_shared_sounds_are_listed_with_their_tags(client: TestClient) -> None:
    [kick, rain] = listed(client)
    assert (kick["filename"], kick["category"], kick["key"]) == ("kick.wav", "Drums", "C minor")
    assert (kick["filepath"], kick["is_online"], kick["is_missing"]) == (None, True, False)
    assert names(client, "q=dust&category=FX") == ["rain.wav"]
    assert names(client, "q=ann") == ["kick.wav", "rain.wav"]
    assert names(client, "missing=true") == names(client, "on_this_computer=true") == []
    assert client.get(f"/api/samples/{kick['id']}").json()["tags"] == ["dusty"]
    [credit] = client.get(f"/api/samples/{kick['id']}/credits").json()
    assert (credit["author"], credit["license_id"]) == ("Ann", "CC-BY-4.0")
    assert client.get(f"/api/samples/{kick['id']}/similar").json()["total"] == 1
    assert client.delete(f"/api/samples/{kick['id']}").status_code == 409
    assert rain["is_online"]


@pytest.mark.usefixtures("shared")
def test_shared_sounds_need_no_tagging(library: sqlite3.Connection) -> None:
    assert next_waiting(library, 0, 10) == []
    progress = read_progress(library)
    assert (progress.waiting, progress.analyzed) == (0, 0)


def test_a_sound_the_user_has_too_is_the_same_sound(
    tmp_path: Path, client: TestClient, library: sqlite3.Connection
) -> None:
    kick = SharedSound("kick")
    save_own_copy(kick, tmp_path / "own", library)
    [own] = listed(client)
    client.patch(f"/api/samples/{own['id']}", json={"category": "Vocals"})
    assert read_progress(library).waiting == 1

    add_list(library, write_list(tmp_path / "list.db", [kick]), "first", DOWNLOADS)

    [sound] = listed(client)
    assert (sound["id"], sound["filename"]) == (own["id"], "my name.wav")
    assert (sound["category"], sound["key"], sound["is_online"]) == ("Vocals", "C minor", False)
    assert read_progress(library).waiting == 0
    # Nothing is lost when the user's file goes away.
    (tmp_path / "own" / "my name.wav").unlink()
    run_import(library, start_import(library, tmp_path / "own"), lambda: False)
    assert [(s["is_online"], s["is_missing"]) for s in listed(client)] == [(True, False)]


@pytest.mark.parametrize(("version", "category"), [("0", "Bass"), (None, "Drums")])
def test_the_newest_analysis_wins(
    tmp_path: Path, database: sqlite3.Connection, version: str | None, category: str
) -> None:
    kick = SharedSound("kick", version=version or ANALYSIS_VERSION)
    own = add_sound(database, "own", category="Bass")
    with database:
        database.execute("UPDATE samples SET sha256 = ? WHERE id = ?", (kick.sha256, own))
        database.execute("UPDATE analysis SET analysis_version = ?", (ANALYSIS_VERSION,))
    add_list(database, write_list(tmp_path / "list.db", [kick]), "first", DOWNLOADS)
    assert database.execute("SELECT category FROM analysis").fetchone()[0] == category


def test_a_new_list_replaces_the_old_one(
    shared: Path, client: TestClient, library: sqlite3.Connection
) -> None:
    [_, rain] = listed(client)
    client.put(f"/api/samples/{rain['id']}/favorite")
    sounds = [SharedSound("kick", category="Bass"), SharedSound("new")]
    assert is_added(library, "first")
    add_list(library, write_list(shared, sounds), "second", DOWNLOADS)

    assert is_added(library, "second")
    assert names(client) == ["kick.wav", "new.wav"]
    assert names(client, "category=Bass") == ["kick.wav"]
    # It comes back as a favorite if it is ever shared again.
    assert library.execute("SELECT count(*) FROM favorites").fetchone()[0] == 1


def test_a_stopped_list_is_added_again(
    tmp_path: Path, client: TestClient, library: sqlite3.Connection
) -> None:
    path = write_list(tmp_path / "list.db", [SharedSound("kick")])
    assert not add_list(library, path, "first", DOWNLOADS, should_stop=lambda: True)
    assert not is_added(library, "first")
    assert add_list(library, path, "first", DOWNLOADS)
    assert names(client) == ["kick.wav"]


@pytest.mark.usefixtures("shared")
def test_taking_the_library_out_leaves_the_users_own_sounds(
    tmp_path: Path, client: TestClient, library: sqlite3.Connection
) -> None:
    file = save_own_copy(SharedSound("kick"), tmp_path / "own", library)
    add_sound(library, "mine")

    remove_list(library)

    assert [(s["filename"], s["filepath"]) for s in listed(client)] == [
        ("kick.wav", str(file)),
        ("mine", "mine"),
    ]
    assert library.execute("SELECT count(*) FROM samples").fetchone()[0] == 2
