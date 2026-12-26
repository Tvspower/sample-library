import io
import sqlite3
import sys
import time
import tomllib
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path

import numpy as np
import pytest
import soundfile

import collect
import tagging
from app.db.database import connect
from licenses import CC0
from readers import Files, Sound
from sources import Source

# Takes the place of the AI model, and says which credits were there when a sound was tagged.
WORKER = """
import sys
from contextlib import closing
from pathlib import Path
from app.db.analysis import ANALYSIS_VERSION, next_waiting, source_tags
from app.db.database import connect
with closing(connect(Path(sys.argv[1]))) as connection, connection:
    for id in next_waiting(connection, 0, 100):
        tags = source_tags(connection, id)
        connection.execute(
            "INSERT INTO analysis (sample_id, category, analysis_version) VALUES (?, ?, ?)",
            (id, " ".join(tags), ANALYSIS_VERSION),
        )
        connection.execute("UPDATE samples SET status = 'analyzed' WHERE id = ?", (id,))
"""


def tagger(root: Path, script: str) -> tagging.BackgroundTagger:
    database = root / "_tagging" / "library.db"
    return tagging.BackgroundTagger(root, None, [sys.executable, "-c", script, database])


def sound(key: str, level: float) -> Sound:
    file = io.BytesIO()
    soundfile.write(file, np.full(100, level), 44_100, format="WAV")
    evidence = "test"
    return Sound(
        key, "Drums", key, key, ".wav", "me", CC0.url, evidence, "", [f"tag-{key}"], file.getvalue
    )


def source(sounds: Iterator[Sound]) -> Source:
    def yield_sounds(paths: Files) -> Iterator[Sound]:
        yield from sounds

    return Source("test", "test", [], 0, yield_sounds)


def found_tags(root: Path) -> set[str]:
    with closing(connect(root / "_tagging" / "library.db")) as connection:
        try:
            return {row[0] for row in connection.execute("SELECT category FROM analysis")}
        except sqlite3.OperationalError:
            return set()  # The tables are not there yet.


def use_worker(monkeypatch: pytest.MonkeyPatch, script: str) -> None:
    monkeypatch.setattr(collect, "BackgroundTagger", lambda root, _: tagger(root, script))


def test_sounds_are_tagged_while_others_are_still_collected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(tagging, "SECONDS_BETWEEN_LOOKS", 0.05)
    use_worker(monkeypatch, WORKER)

    def slow_source() -> Iterator[Sound]:
        yield sound("first", 0.1)
        deadline = time.monotonic() + 30
        while found_tags(tmp_path) != {"tag-first"}:
            assert time.monotonic() < deadline, "The first sound got no tags."
            time.sleep(0.05)
        yield sound("second", 0.2)

    assert collect.collect_and_tag(tmp_path, [source(slow_source())])
    assert found_tags(tmp_path) == {"tag-first", "tag-second"}


def test_a_collection_from_an_older_version_is_tagged_without_downloading_it_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert collect.run(tmp_path, [source(iter([sound("old", 0.1)]))])
    use_worker(monkeypatch, WORKER)
    assert collect.collect_and_tag(tmp_path, [source(iter([sound("never", 0.2)]))])
    assert found_tags(tmp_path) == {"tag-old"}


def test_a_failed_tagging_is_reported_and_can_continue(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    use_worker(monkeypatch, """print('{"error": "No internet"}'); raise SystemExit(1)""")
    sources = [source(iter([sound("a", 0.1)]))]
    assert not collect.collect_and_tag(tmp_path, sources)
    assert "No internet" in capsys.readouterr().out

    use_worker(monkeypatch, WORKER)
    assert collect.collect_and_tag(tmp_path, sources)
    assert found_tags(tmp_path) == {"tag-a"}


def test_the_versions_are_the_same_as_in_the_app() -> None:
    folder = Path(__file__).parents[1]

    def versions(lockfile: Path) -> dict[str, str]:
        packages = tomllib.loads(lockfile.read_text(encoding="utf-8"))["package"]
        return {package["name"]: package.get("version", "") for package in packages}

    app = versions(folder / "../../backend/uv.lock")
    collector = versions(folder / "uv.lock")
    assert "librosa" in collector
    assert {name: app[name] for name in collector if name in app} == {
        name: version for name, version in collector.items() if name in app
    }
