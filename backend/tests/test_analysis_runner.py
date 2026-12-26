import sqlite3
import sys
import time
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.analysis.runner import AnalysisRunner
from app.analysis.tagger import TaggerFiles

StartRunner = Callable[[str], AnalysisRunner]


@pytest.fixture
def start_runner(database: sqlite3.Connection, tmp_path: Path) -> Iterator[StartRunner]:
    """Runs a few lines of Python in place of the real worker."""
    with database:
        database.execute(
            "INSERT INTO samples (sha256, filename, file_size) VALUES (?, 'a.wav', 1)", ("a" * 64,)
        )
        database.execute("INSERT INTO sample_locations (sample_id, filepath) VALUES (1, 'a.wav')")
    runners = []

    def start(script: str) -> AnalysisRunner:
        runner = AnalysisRunner(tmp_path / "library.db", [sys.executable, "-u", "-c", script])
        runners.append(runner)
        runner.sounds_added()
        return runner

    yield start
    for runner in runners:
        runner.close()


def wait_for(condition: Callable[[], bool]) -> None:
    deadline = time.monotonic() + 10
    while not condition():
        assert time.monotonic() < deadline, "Timed out."
        time.sleep(0.01)


def test_shows_the_download_then_ends(start_runner: StartRunner) -> None:
    downloading = '{"downloaded": 5, "total": 9}'
    runner = start_runner(f"import time; print('{downloading}'); time.sleep(0.5); print('{{}}')")
    wait_for(lambda: runner.status.downloaded_bytes == 5)
    assert (runner.status.state, runner.status.download_size) == ("running", 9)
    wait_for(lambda: runner.status.state == "idle")


def test_a_failure_is_shown_and_can_be_tried_again(start_runner: StartRunner) -> None:
    runner = start_runner("""print('{"error": "No internet"}'); raise SystemExit(1)""")
    wait_for(lambda: runner.status.state == "failed")
    assert runner.status.error == "No internet"
    runner.resume()
    assert runner.status.state == "running"


def test_a_crash_without_a_message_is_a_failure(start_runner: StartRunner) -> None:
    runner = start_runner("import os; os._exit(3)")
    wait_for(lambda: runner.status.state == "failed")
    assert runner.status.error


def test_pause_ends_the_process_and_new_sounds_do_not_start_it(
    start_runner: StartRunner, tmp_path: Path
) -> None:
    beat = tmp_path / "beat"
    script = f"import time\nwhile True: open({str(beat)!r}, 'a').write('.'); time.sleep(0.01)"
    runner = start_runner(script)
    wait_for(beat.exists)
    runner.pause()
    size = beat.stat().st_size
    runner.sounds_added()
    time.sleep(0.2)
    assert beat.stat().st_size == size
    assert runner.status.state == "paused"
    runner.resume()
    wait_for(lambda: beat.stat().st_size > size)


def test_sounds_added_near_the_end_are_not_forgotten(
    start_runner: StartRunner, tmp_path: Path
) -> None:
    runs = tmp_path / "runs"
    script = f"import time; open({str(runs)!r}, 'a').write('.'); time.sleep(0.3)"
    runner = start_runner(script)
    wait_for(runs.exists)
    runner.sounds_added()
    wait_for(lambda: runs.read_text() == "..")
    wait_for(lambda: runner.status.state == "idle")


def test_nothing_starts_without_waiting_sounds(
    start_runner: StartRunner, database: sqlite3.Connection
) -> None:
    with database:
        database.execute("UPDATE sample_locations SET is_missing = 1")
    assert start_runner("raise SystemExit(1)").status.state == "idle"


def test_api(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(TaggerFiles, "is_complete", lambda _: True)
    status = client.get("/api/analysis").json()
    assert (status["state"], status["waiting"], status["analyzed"]) == ("paused", 0, 0)
    assert client.post("/api/analysis/resume").json()["state"] == "idle"
    assert client.post("/api/analysis/pause").json()["state"] == "paused"


def test_the_tagger_is_only_downloaded_when_the_user_wants_it(
    start_runner: StartRunner, tmp_path: Path, database: sqlite3.Connection
) -> None:
    start_runner("pass").close()  # Adds a waiting sound.
    tagger = TaggerFiles(tmp_path / "models")
    downloaded = tmp_path / "downloaded"
    command = [sys.executable, "-c", f"open({str(downloaded)!r}, 'w')"]
    runner = AnalysisRunner(tmp_path / "library.db", command, tagger)
    runner.sounds_added()
    assert (runner.status.state, runner.has_tagger) == ("needs_download", False)

    runner.resume()
    wait_for(downloaded.exists)
    wait_for(lambda: runner.status.state == "idle")

    # From now on nobody is asked again, also not when there is only something to download.
    with database:
        database.execute("DELETE FROM samples")
    downloaded.unlink()
    later = AnalysisRunner(tmp_path / "library.db", command, tagger)
    later.sounds_added()
    wait_for(downloaded.exists)
    later.close()
