import sqlite3
from pathlib import Path

import numpy as np
import pytest
import soundfile

from app.ingest.audio_file import UnreadableAudioError
from app.waveform import compute_peaks, load_waveform
from tests.audio import write_tone
from tests.test_schema import add_sample


def test_peaks_follow_the_loudness(tmp_path: Path) -> None:
    levels = np.repeat([0.0, 0.5, -1.0, 0.25], 1000)
    soundfile.write(tmp_path / "steps.wav", levels, 44100, "FLOAT")

    peaks = compute_peaks(tmp_path / "steps.wav")

    assert list(peaks) == [0] * 50 + [128] * 50 + [255] * 50 + [64] * 50


def test_an_mp3_looks_like_the_same_sound_in_a_wav(tmp_path: Path) -> None:
    time = np.arange(4 * 44100) / 44100
    pulses = np.sin(2 * np.pi * 55 * time) * np.where(time % 0.5 < 0.25, 0.9, 0.2)
    soundfile.write(tmp_path / "loop.wav", pulses, 44100)
    soundfile.write(tmp_path / "loop.mp3", pulses, 44100)

    wav = np.frombuffer(compute_peaks(tmp_path / "loop.wav"), dtype=np.uint8)
    mp3 = np.frombuffer(compute_peaks(tmp_path / "loop.mp3"), dtype=np.uint8)

    assert np.median(np.abs(wav.astype(int) - mp3)) < 5
    assert np.corrcoef(wav, mp3)[0, 1] > 0.9


def test_the_louder_channel_counts(tmp_path: Path) -> None:
    stereo = np.column_stack([np.zeros(1000), np.ones(1000)])
    soundfile.write(tmp_path / "right only.wav", stereo, 44100, "FLOAT")

    assert set(compute_peaks(tmp_path / "right only.wav")) == {255}


def test_very_short_and_invalid_samples(tmp_path: Path) -> None:
    samples = np.array([np.nan, np.inf, 4.0], dtype="float32")
    soundfile.write(tmp_path / "odd.wav", samples, 44100, "FLOAT")

    assert list(compute_peaks(tmp_path / "odd.wav")) == [0, 255, 255]


def test_peaks_are_worked_out_once(database: sqlite3.Connection, tmp_path: Path) -> None:
    kick = write_tone(tmp_path / "kick.wav")
    sample = add_sample(database)
    with database:
        database.execute(
            "INSERT INTO sample_locations (sample_id, filepath) VALUES (?, ?)", (sample, str(kick))
        )
    first = load_waveform(database, sample)
    kick.unlink()

    assert load_waveform(database, sample) == first
    assert first and len(first) == 200


def test_unreadable_audio_is_reported(tmp_path: Path) -> None:
    (tmp_path / "broken.wav").write_bytes(b"not audio")

    with pytest.raises(UnreadableAudioError):
        compute_peaks(tmp_path / "broken.wav")
