import sqlite3
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.analysis import by_name
from app.analysis.by_name import NameSorter, sort_by_name
from app.db.analysis import read_progress
from app.db.samples import read_samples
from app.ingest.local_folder import run_import, start_import
from tests.audio import write_tone

SOUNDS_ADDED = NameSorter.sounds_added


@pytest.fixture
def client(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """The usual client, but one that sorts new sounds."""
    monkeypatch.setattr(NameSorter, "sounds_added", SOUNDS_ADDED)
    return client


@pytest.fixture
def folder(tmp_path: Path, database: sqlite3.Connection) -> Path:
    folder = tmp_path / "Pack"
    (folder / "Kicks").mkdir(parents=True)
    write_tone(folder / "Kicks" / "Deep 01.wav")
    write_tone(folder / "Rhodes loop 92bpm Am.wav", 300)
    write_tone(folder / "0041.wav", 500)
    run_import(database, start_import(database, folder), lambda: False)
    return folder


@pytest.mark.usefixtures("folder")
def test_names_sort_the_sounds_that_say_something(database: sqlite3.Connection) -> None:
    sort_by_name(database)

    rows = {row["filename"]: row for row in read_samples(database, [1, 2, 3])}
    kick, rhodes, unknown = (
        rows[name] for name in ("Deep 01.wav", "Rhodes loop 92bpm Am.wav", "0041.wav")
    )
    assert (kick["category"], kick["sub_category"]) == ("Drums", "Kick")
    assert (rhodes["sample_type"], rhodes["bpm"], rhodes["key"]) == ("loop", 92, "A minor")
    assert (unknown["category"], unknown["sample_type"]) == (None, "unknown")
    assert not rhodes["bpm_unsure"] and not rhodes["key_unsure"]


@pytest.mark.usefixtures("folder")
def test_sounds_sorted_by_name_still_wait_for_the_tagger(database: sqlite3.Connection) -> None:
    sort_by_name(database)
    assert read_progress(database).waiting == 3


@pytest.mark.usefixtures("folder")
def test_the_tagger_wins(database: sqlite3.Connection) -> None:
    with database:
        database.execute(
            "INSERT INTO analysis (sample_id, category, analysis_version)"
            " SELECT id, 'FX', '3' FROM samples"
        )
    sort_by_name(database)
    assert {row["category"] for row in read_samples(database, [1, 2, 3])} == {"FX"}


def test_a_file_that_is_gone_is_tried_later(database: sqlite3.Connection, folder: Path) -> None:
    file = folder / "Kicks" / "Deep 01.wav"
    away = file.rename(folder.parent / "away.wav")
    sort_by_name(database)
    assert database.execute("SELECT count(*) FROM analysis").fetchone()[0] == 2
    away.rename(file)
    sort_by_name(database)
    assert database.execute("SELECT count(*) FROM analysis").fetchone()[0] == 3


def test_an_import_sorts_by_name_right_away(client: TestClient, tmp_path: Path) -> None:
    (tmp_path / "Pack").mkdir()
    write_tone(tmp_path / "Pack" / "Snare.wav")
    client.post("/api/imports", json={"folder": str(tmp_path / "Pack")})
    deadline = time.monotonic() + 10
    while not (items := client.get("/api/samples").json()["items"]) or not items[0]["category"]:
        assert time.monotonic() < deadline
        time.sleep(0.02)
    assert (items[0]["sub_category"], items[0]["analysis_status"]) == ("Snare", "pending")


def test_sorting_does_not_hold_up_the_next_import(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    sorting, go_on = threading.Event(), threading.Event()

    def slow_sort(*_: object) -> None:
        sorting.set()
        go_on.wait(10)

    monkeypatch.setattr(by_name, "sort_by_name", slow_sort)
    for name in ("One", "Two"):
        (tmp_path / name).mkdir()
        write_tone(tmp_path / name / f"{name}.wav")
    client.post("/api/imports", json={"folder": str(tmp_path / "One")})
    assert sorting.wait(10)
    runner = client.app.state.import_runner  # type: ignore[attr-defined]
    deadline = time.monotonic() + 5
    while runner.is_running():
        assert time.monotonic() < deadline
        time.sleep(0.02)
    response = client.post("/api/imports", json={"folder": str(tmp_path / "Two")})
    go_on.set()
    assert response.status_code == 202
