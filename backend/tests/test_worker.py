import sqlite3
import threading
from contextlib import closing
from pathlib import Path

import numpy as np
import pytest

from app.analysis import worker
from app.analysis.audio import Audio
from app.analysis.classify import Guess, Vectors
from app.analysis.model_files import MODEL_ID
from app.analysis.results import SAME_AUDIO_VERSION
from app.db.analysis import Progress, read_progress
from app.db.database import connect
from app.ingest.local_folder import run_import, start_import
from tests.audio import write_tone

VECTOR = np.arange(512, dtype=np.float32)


def tag(audio: Audio) -> tuple[Vectors, Guess]:
    return VECTOR, Guess("Synth", "Pad", 0.8)


def classify(vector: Vectors) -> Guess:
    return Guess("Vocals", "Chop", 0.7)


def import_sounds(database: sqlite3.Connection, folder: Path, names: list[str]) -> None:
    for number, name in enumerate(names):
        write_tone(folder / name, 200 + 10 * number)
    run_import(database, start_import(database, folder), lambda: False)


def test_every_waiting_sound_is_analyzed_and_saved(
    database: sqlite3.Connection, tmp_path: Path
) -> None:
    import_sounds(database, tmp_path / "pack", ["Kicks/one.wav", "two.wav"])
    worker.analyze_waiting(database, tag, classify)

    rows = database.execute(
        """
        SELECT filename, status, category, sub_category, sample_type, peak_db, loudness,
            leading_silence_ms, trailing_silence_ms
        FROM samples JOIN analysis ON sample_id = id ORDER BY filename
        """
    ).fetchall()
    assert [tuple(row)[:5] for row in rows] == [
        ("one.wav", "analyzed", "Drums", "Kick", "one_shot"),
        ("two.wav", "analyzed", "Synth", "Pad", "one_shot"),
    ]
    assert rows[0]["peak_db"] == pytest.approx(-6.02, abs=0.01)
    assert (rows[0]["leading_silence_ms"], rows[0]["trailing_silence_ms"]) == (0, 0)
    for model_id, vector in database.execute("SELECT model_id, vector FROM embeddings"):
        assert model_id == MODEL_ID
        assert np.array_equal(np.frombuffer(vector, "<f4"), VECTOR)
    assert read_progress(database) == Progress(waiting=0, analyzed=2, failed=0)


def test_a_damaged_file_does_not_stop_the_others(
    database: sqlite3.Connection, tmp_path: Path
) -> None:
    import_sounds(database, tmp_path / "pack", ["a.wav", "b.wav", "c.wav"])
    (tmp_path / "pack" / "b.wav").write_bytes(b"damaged after the import")
    worker.analyze_waiting(database, tag, classify)
    assert read_progress(database) == Progress(waiting=0, analyzed=2, failed=1)
    failed = database.execute("SELECT filename, error FROM samples WHERE status = 'failed'")
    [(name, error)] = failed.fetchall()
    assert name == "b.wav"
    assert error


def test_stopping_loses_at_most_one_batch(
    database: sqlite3.Connection, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(worker, "BATCH_SIZE", 2)
    import_sounds(database, tmp_path / "pack", [f"{n}.wav" for n in range(5)])
    analyzed = 0

    def stop_at_the_fourth(audio: Audio) -> tuple[Vectors, Guess]:
        nonlocal analyzed
        analyzed += 1
        if analyzed == 4:
            raise KeyboardInterrupt
        return tag(audio)

    with pytest.raises(KeyboardInterrupt):
        worker.analyze_waiting(database, stop_at_the_fourth, classify)
    assert read_progress(database) == Progress(waiting=3, analyzed=2, failed=0)
    worker.analyze_waiting(database, tag, classify)
    assert read_progress(database) == Progress(waiting=0, analyzed=5, failed=0)


def test_a_sound_without_its_file_waits(database: sqlite3.Connection, tmp_path: Path) -> None:
    folder = tmp_path / "pack"
    import_sounds(database, folder, ["a.wav", "b.wav"])
    (folder / "a.wav").rename(tmp_path / "a.wav")
    worker.analyze_waiting(database, tag, classify)
    assert read_progress(database) == Progress(waiting=1, analyzed=1, failed=0)
    (tmp_path / "a.wav").rename(folder / "a.wav")
    worker.analyze_waiting(database, tag, classify)
    assert read_progress(database) == Progress(waiting=0, analyzed=2, failed=0)


def test_several_sounds_are_analyzed_at_once_and_keep_their_own_results(
    database: sqlite3.Connection, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(worker, "SOUNDS_AT_ONCE", 3)
    folder = tmp_path / "pack"
    folder.mkdir()
    for number in range(1, 7):
        write_tone(folder / f"{number}.wav", 200, seconds=number / 10)
    run_import(database, start_import(database, folder), lambda: False)
    # Each sound waits here until three are being analyzed, or fails.
    together = threading.Barrier(3, timeout=10)

    def tag_with_length(audio: Audio) -> tuple[Vectors, Guess]:
        together.wait()
        return np.full(512, round(audio.seconds * 10), dtype=np.float32), Guess(None, None, 0)

    worker.analyze_waiting(database, tag_with_length, classify)
    assert read_progress(database) == Progress(waiting=0, analyzed=6, failed=0)
    rows = database.execute(
        "SELECT filename, vector FROM samples JOIN embeddings ON sample_id = id"
    ).fetchall()
    assert {name: np.frombuffer(vector, "<f4")[0] for name, vector in rows} == {
        f"{number}.wav": number for number in range(1, 7)
    }


def test_a_file_that_disappears_during_its_batch_waits(
    database: sqlite3.Connection, tmp_path: Path
) -> None:
    folder = tmp_path / "pack"
    import_sounds(database, folder, ["a.wav"])

    def unplug(audio: Audio) -> tuple[Vectors, Guess]:
        (folder / "a.wav").unlink()
        raise OSError("The device is not ready.")

    worker.analyze_waiting(database, unplug, classify)
    assert read_progress(database) == Progress(waiting=1, analyzed=0, failed=0)


def test_a_sound_that_is_removed_during_its_batch_does_not_stop_the_others(
    database: sqlite3.Connection, tmp_path: Path
) -> None:
    import_sounds(database, tmp_path / "pack", ["one.wav", "two.wav"])
    removed = threading.Lock()

    def remove(audio: Audio) -> tuple[Vectors, Guess]:
        if removed.acquire(blocking=False):
            with closing(connect(tmp_path / "library.db")) as other, other:
                other.execute("DELETE FROM samples WHERE filename = 'one.wav'")
        return tag(audio)

    worker.analyze_waiting(database, remove, classify)

    assert read_progress(database) == Progress(waiting=0, analyzed=1, failed=0)


def test_a_new_version_analyzes_again_and_keeps_corrections(
    database: sqlite3.Connection, tmp_path: Path
) -> None:
    import_sounds(database, tmp_path / "pack", ["a.wav"])
    worker.analyze_waiting(database, tag, classify)
    with database:
        database.execute("INSERT INTO user_overrides VALUES (1, 'category', 'Keys')")
        database.execute("UPDATE analysis SET analysis_version = 'old', category = 'FX'")
    assert read_progress(database) == Progress(waiting=1, analyzed=0, failed=0)
    worker.analyze_waiting(database, tag, classify)
    assert database.execute("SELECT category FROM analysis").fetchone()[0] == "Synth"
    assert database.execute("SELECT value FROM user_overrides").fetchone()[0] == "Keys"


def test_a_better_tagger_does_not_read_the_audio_again(
    database: sqlite3.Connection, tmp_path: Path
) -> None:
    names = ["a.wav", "corrected.wav", "Adlibs/c.wav", "former.wav", "Kick Am.wav"]
    import_sounds(database, tmp_path / "pack", names)
    worker.analyze_waiting(database, tag, classify)
    ids = dict(database.execute("SELECT filename, id FROM samples").fetchall())
    with database:
        database.execute(
            "UPDATE analysis SET analysis_version = ?, loudness = -99, category = NULL,"
            " key_root = 'D', key_mode = 'minor', key_confidence = 0.9",
            (SAME_AUDIO_VERSION,),
        )
        database.execute(
            "UPDATE analysis SET category = 'Drums', key_root = NULL, key_mode = NULL"
            " WHERE sample_id = ?",
            (ids["former.wav"],),
        )
        database.execute(
            "INSERT INTO user_overrides VALUES (?, 'category', 'Keys')", (ids["corrected.wav"],)
        )
    listened_to = []

    def listen(audio: Audio) -> tuple[Vectors, Guess]:
        listened_to.append(audio)
        return tag(audio)

    worker.analyze_waiting(database, listen, classify)

    assert len(listened_to) == 1  # Only the former drum may have a key that nobody looked for.
    rows = database.execute(
        """
        SELECT filename, category, sub_category, key_root, loudness = -99 AS kept
        FROM analysis JOIN samples ON sample_id = id
        """
    )
    found = {name: values for name, *values in rows}
    assert found["a.wav"] == ["Vocals", "Chop", "D", 1]
    assert found["corrected.wav"] == ["Vocals", "Chop", "D", 1]
    assert found["c.wav"] == ["Vocals", "Chop", "D", 1]
    assert found["former.wav"][:2] == ["Synth", "Pad"]
    assert found["former.wav"][3] == 0
    assert found["Kick Am.wav"] == ["Drums", "Kick", "A", 1]
    assert database.execute("SELECT value FROM user_overrides").fetchone()[0] == "Keys"
    assert read_progress(database) == Progress(waiting=0, analyzed=5, failed=0)
