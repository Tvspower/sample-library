import sqlite3
from pathlib import Path

import pytest

from tools import bench
from tools.made_up_library import fill


@pytest.fixture(autouse=True)
def temporary_library(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SAMPLE_LIBRARY_DATA_DIR", str(tmp_path / "data"))


def test_made_up_sounds_are_complete(database: sqlite3.Connection) -> None:
    fill(database, 200)

    incomplete = database.execute(
        """
        SELECT count(*) FROM samples WHERE id NOT IN (SELECT sample_id FROM sample_locations)
            OR id NOT IN (SELECT sample_id FROM sample_sources)
            OR id NOT IN (SELECT sample_id FROM sample_tags)
            OR id NOT IN (SELECT sample_id FROM analysis)
        """
    ).fetchone()[0]
    assert database.execute("SELECT count(*) FROM samples").fetchone()[0] == 200
    assert incomplete == 0


def test_reports_every_kind_of_request(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(bench, "time_case", lambda *_: [1.0, 2.0, 3.0])

    assert bench.run(sample_count=200, rounds=3)

    printed = capsys.readouterr().out
    assert all(case.name in printed for case in bench.cases(200))
    assert "over the limit" not in printed


def test_fails_when_a_request_is_too_slow(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(bench, "time_case", lambda *_: [1.0] * 9 + [500.0])

    assert not bench.run(sample_count=200, rounds=10)

    assert "over the limit" in capsys.readouterr().out


def test_every_request_works() -> None:
    """The benchmark itself stops if a request fails, so a small run covers all of them."""
    bench.run(sample_count=200, rounds=4, online_count=100)
