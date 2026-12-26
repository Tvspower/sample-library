import sqlite3
import struct
from pathlib import Path

import numpy as np
import pytest
import soundfile
from fastapi.testclient import TestClient

from app.analysis.audio import Audio
from app.ingest.local_folder import MATCHED_FOLDER, find_audio_files
from app.matching import Match, stretch
from tests.audio import write_tone
from tests.library import add_sound

RATE = 44100


def clicks(beats: int, bpm: float) -> Audio:
    """A short hit on every beat."""
    beat = round(RATE * 60 / bpm)
    hit = np.random.default_rng(1).uniform(-0.9, 0.9, 1000) * np.exp(-np.arange(1000) / 200)
    track = np.zeros((beats * beat, 2), dtype=np.float32)
    for start in range(0, len(track), beat):
        track[start : start + 1000] = hit[:, None]
    return Audio(track, RATE, is_complete=True)


def pitch_of(samples: np.ndarray, rate: int) -> float:
    spectrum = np.abs(np.fft.rfft(samples * np.hanning(len(samples))))
    return float(spectrum.argmax() * rate / len(samples))


def add_loop(library: sqlite3.Connection, path: Path, key: str | None = None) -> int:
    write_tone(path, seconds=2)
    corrections = dict(zip(("key_root", "key_mode"), key.split(" "), strict=True)) if key else {}
    sample_id = add_sound(
        library, path.name, sample_type="loop", bpm=120, corrections=dict(corrections)
    )
    with library:
        library.execute(
            "UPDATE sample_locations SET filepath = ? WHERE sample_id = ?", (str(path), sample_id)
        )
    return sample_id


@pytest.mark.parametrize("speed", [0.75, 0.9, 1.1, 1.4])
def test_hits_land_on_the_beats_of_the_new_tempo(speed: float) -> None:
    loop = clicks(8, 120)

    matched = stretch(loop, Match(speed, 0, drums=True))

    assert len(matched) == round(len(loop.channels) / speed)
    beat = len(matched) / 8
    for number in range(8):
        around = np.abs(matched[max(0, round((number - 0.25) * beat)) :][: round(beat / 2)])
        loudest = around.max()
        first = int((around.max(axis=1) > loudest / 3).argmax())
        expected = 0 if number == 0 else 0.25 * beat
        assert abs(first - expected) < 0.01 * RATE
        assert loudest > 0.6


def test_the_pitch_moves_without_the_length(tmp_path: Path) -> None:
    tone, rate = soundfile.read(
        write_tone(tmp_path / "a.wav", 440, 2), dtype="float32", always_2d=True
    )

    matched = stretch(Audio(tone, rate, is_complete=True), Match(1, 3, drums=False))

    assert len(matched) == len(tone)
    assert pitch_of(matched[:, 0], rate) == pytest.approx(440 * 2 ** (3 / 12), rel=0.003)


def test_the_tempo_moves_without_the_pitch(tmp_path: Path) -> None:
    tone, rate = soundfile.read(
        write_tone(tmp_path / "a.wav", 440, 2), dtype="float32", always_2d=True
    )

    matched = stretch(Audio(tone, rate, is_complete=True), Match(1.2, 0, drums=False))

    assert pitch_of(matched[:, 0], rate) == pytest.approx(440, rel=0.003)


def test_a_copy_is_made_once_and_the_original_stays(
    client: TestClient, library: sqlite3.Connection, tmp_path: Path
) -> None:
    original = tmp_path / "pack" / "Dusty.wav"
    sample_id = add_loop(library, original, "A minor")
    before = original.read_bytes()
    request = {"speed": 1.25, "semitones": 3, "folder": str(tmp_path / "Documents")}

    copy = Path(client.post(f"/api/samples/{sample_id}/matched", json=request).json()["filepath"])
    made = copy.stat().st_mtime_ns
    again = client.post(f"/api/samples/{sample_id}/matched", json=request).json()["filepath"]

    assert copy.name == "Dusty - 150 BPM - Cm.wav"
    assert copy.is_relative_to(tmp_path / "Documents" / MATCHED_FOLDER)
    assert soundfile.info(copy).frames == round(2 * RATE / 1.25)
    assert (again, copy.stat().st_mtime_ns) == (str(copy), made)
    assert [path.name for path in copy.parent.iterdir()] == [copy.name]
    assert original.read_bytes() == before


def test_a_copy_carries_its_tempo(
    client: TestClient, library: sqlite3.Connection, tmp_path: Path
) -> None:
    original = tmp_path / "Dusty.wav"
    sample_id = add_loop(library, original)
    request = {"speed": 1, "semitones": 0, "tempo": 120, "folder": str(tmp_path)}

    answer = client.post(f"/api/samples/{sample_id}/matched", json=request)

    copy = Path(answer.json()["filepath"])
    assert copy.name == "Dusty - 120 BPM.wav"
    assert np.array_equal(soundfile.read(copy)[0], soundfile.read(original)[0])
    data = copy.read_bytes()
    chunks = {}
    start = 12
    while start < len(data):
        name, size = struct.unpack_from("<4sI", data, start)
        chunks[name] = data[start + 8 : start + 8 + size]
        start += 8 + size + size % 2
    assert start == len(data) == struct.unpack_from("<I", data, 4)[0] + 8
    *_, beats, _, _, tempo = struct.unpack("<IHHfIHHf", chunks[b"acid"])
    assert (beats, tempo) == (4, 120)


def test_a_corrected_tempo_gives_another_copy(
    client: TestClient, library: sqlite3.Connection, tmp_path: Path
) -> None:
    sample_id = add_loop(library, tmp_path / "Dusty.wav")
    request = {"semitones": 0, "folder": str(tmp_path)}
    first = client.post(f"/api/samples/{sample_id}/matched", json=request | {"speed": 1.25})
    client.patch(f"/api/samples/{sample_id}", json={"bpm": 125})

    second = client.post(f"/api/samples/{sample_id}/matched", json=request | {"speed": 1.2})

    assert Path(first.json()["filepath"]).name == Path(second.json()["filepath"]).name
    assert first.json() != second.json()


def test_loops_that_cannot_be_matched_say_why(
    client: TestClient, library: sqlite3.Connection, tmp_path: Path
) -> None:
    broken = add_loop(library, tmp_path / "broken.wav")
    (tmp_path / "broken.wav").write_bytes(b"not audio")
    gone = add_loop(library, tmp_path / "gone.wav")
    (tmp_path / "gone.wav").unlink()
    song = add_loop(library, tmp_path / "song.wav")
    with library:
        library.execute("UPDATE samples SET duration_ms = 61000 WHERE id = ?", (song,))
    request = {"speed": 1.1, "semitones": 0, "folder": str(tmp_path / "copies")}

    def answer(sample_id: int, **changes: str) -> int:
        body = request | changes
        return client.post(f"/api/samples/{sample_id}/matched", json=body).status_code

    assert [answer(broken), answer(gone), answer(song)] == [422, 404, 422]
    assert answer(broken, folder="relative") == 422
    assert not (tmp_path / "copies").exists()


def test_imports_skip_the_copies(tmp_path: Path) -> None:
    own = write_tone(tmp_path / "Loop.wav")
    write_tone(tmp_path / "Klank" / MATCHED_FOLDER / "0123456789" / "Loop - 140 BPM.wav")

    assert find_audio_files(tmp_path) == ([own], [])
