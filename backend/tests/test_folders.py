import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from tests.library import add_sound


@pytest.fixture
def packs(library: sqlite3.Connection, tmp_path: Path) -> Path:
    folder = tmp_path / "Packs"
    for name in ("Bass/sub.wav", "Bass/One Shots/808.wav", "drums/kick.wav", "loose.wav"):
        add_sound(library, str(folder / name))
    # A name that starts the same is another folder.
    add_sound(library, str(folder / "Bass Loops" / "loop.wav"))
    import_folder(library, folder)
    return folder


def import_folder(library: sqlite3.Connection, folder: Path) -> None:
    with library:
        library.execute(
            "INSERT INTO imports (folder, status) VALUES (?, 'finished')", (str(folder),)
        )


def folders(client: TestClient, path: Path | None = None) -> tuple[list[str], dict[str, int]]:
    page = client.get("/api/folders", params={"path": str(path)} if path else {}).json()
    return (
        [folder["name"] for folder in page["parents"]],
        {folder["name"]: folder["count"] for folder in page["folders"]},
    )


def names(client: TestClient, folder: Path) -> set[str]:
    page = client.get("/api/samples", params={"folder": str(folder)}).json()
    return {Path(item["filename"]).name for item in page["items"]}


def test_a_folder_shows_only_its_sounds(client: TestClient, packs: Path) -> None:
    assert names(client, packs / "Bass") == {"sub.wav", "808.wav"}
    assert names(client, packs / "Bass" / "One Shots") == {"808.wav"}
    assert len(names(client, packs)) == 5
    assert names(client, packs / "Nowhere") == set()


def test_the_only_imported_folder_is_open_already(client: TestClient, packs: Path) -> None:
    inside = {"Bass": 2, "Bass Loops": 1, "drums": 1}

    assert folders(client) == ([], inside)
    assert list(folders(client)[1]) == ["Bass", "Bass Loops", "drums"]
    assert folders(client, packs) == ([], inside)
    assert folders(client, packs / "Bass") == (["Bass"], {"One Shots": 1})


def test_a_folder_without_folders_shows_those_beside_it(client: TestClient, packs: Path) -> None:
    assert folders(client, packs / "drums") == (
        ["drums"],
        {"Bass": 2, "Bass Loops": 1, "drums": 1},
    )
    assert folders(client, packs / "Bass" / "One Shots") == (
        ["Bass", "One Shots"],
        {"One Shots": 1},
    )


def test_several_imported_folders_are_listed(
    client: TestClient, library: sqlite3.Connection, packs: Path, tmp_path: Path
) -> None:
    other = tmp_path / "Recordings"
    add_sound(library, str(other / "rain.wav"))
    import_folder(library, other)
    # It is already part of another one.
    import_folder(library, packs / "Bass")

    assert folders(client) == ([], {"Packs": 5, "Recordings": 1})
    assert folders(client, packs) == (["Packs"], {"Bass": 2, "Bass Loops": 1, "drums": 1})
    assert folders(client, packs / "Bass") == (["Packs", "Bass"], {"One Shots": 1})
    assert folders(client, other) == (["Recordings"], {"Packs": 5, "Recordings": 1})


def test_a_folder_outside_the_library_leads_back(client: TestClient, packs: Path) -> None:
    assert folders(client, packs.parent / "Removed") == folders(client)


def test_an_empty_library_has_no_folders(client: TestClient) -> None:
    assert folders(client) == ([], {})


def test_a_sound_with_two_files_counts_once(
    client: TestClient, library: sqlite3.Connection, packs: Path
) -> None:
    with library:
        library.execute(
            "INSERT INTO sample_locations (sample_id, filepath) SELECT id, ? FROM samples"
            " WHERE filename LIKE '%sub.wav'",
            (str(packs / "Bass" / "copy.wav"),),
        )

    assert folders(client)[1]["Bass"] == 2
