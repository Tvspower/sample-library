import sqlite3
from pathlib import Path

import numpy as np
import soundfile

from app.db.samples import find_file
from app.ingest.audio_file import UnreadableAudioError

SLICES = 200
# soundfile seeks after each read, which briefly garbles MP3s. Large blocks keep that rare.
BLOCK_FRAMES = 1_000_000


def load_waveform(connection: sqlite3.Connection, sample_id: int) -> bytes | None:
    """Return the sound's peaks, working them out the first time they are asked for.

    None means that there is no file to read them from.
    """
    row = connection.execute(
        "SELECT peaks FROM waveforms WHERE sample_id = ?", (sample_id,)
    ).fetchone()
    if row:
        stored: bytes = row["peaks"]
        return stored
    found = find_file(connection, sample_id)
    if found is None:
        return None
    peaks = compute_peaks(found[0])
    with connection:
        connection.execute("INSERT OR REPLACE INTO waveforms VALUES (?, ?)", (sample_id, peaks))
    return peaks


def compute_peaks(path: Path) -> bytes:
    try:
        with soundfile.SoundFile(path) as sound:
            slices = min(SLICES, sound.frames)
            peaks = np.zeros(slices, dtype="float32")
            first = 0
            for block in sound.blocks(BLOCK_FRAMES, dtype="float32", always_2d=True):
                levels = np.nan_to_num(np.abs(block), nan=0, posinf=1).max(axis=1)
                frames = np.arange(first, first + len(block))
                np.maximum.at(peaks, frames * slices // sound.frames, levels)
                first += len(block)
    except soundfile.LibsndfileError as error:
        raise UnreadableAudioError(error.error_string) from error
    return bytes((peaks.clip(0, 1) * 255).round().astype(np.uint8))
