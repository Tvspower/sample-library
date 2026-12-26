"""Makes copies of loops that fit a project's tempo and key. The original is only read."""

import hashlib
import struct
import threading
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile
from python_stretch import Signalsmith

from app.analysis.audio import Audio, Samples, load_audio
from app.fl_studio import LONGEST_PATH
from app.ingest.local_folder import MATCHED_FOLDER

# Longer ones are songs, which would take seconds and much memory.
MAX_SECONDS = 60
# What comes before and after a piece decides how cleanly it is stretched.
CONTEXT_SECONDS = 0.25
# Shorter pieces keep hits sharp. Longer ones, the default, keep notes clean.
DRUM_PIECE_SECONDS = 0.03
PIECES_AT_ONCE = 4

# Two requests for the same copy must not write it at once, and one at a time needs less memory.
_lock = threading.Lock()


@dataclass(frozen=True)
class Match:
    speed: float
    """Above 1 makes the loop faster and shorter."""
    semitones: int
    drums: bool
    tempo: float | None = None
    """The BPM at which the result fits, for programs that fit loops to a project themselves."""


def matched_copy(original: Path, sha256: str, match: Match, label: str, folder: Path) -> Path:
    """Return the copy for this match, whose name ends with the label.

    Saved projects point to the copies, so they are never changed or deleted.
    """
    # Keeps sounds with the same name apart, and copies from before a tempo was corrected.
    identity = f"{sha256} {match.speed:.6f} {match.semitones} {match.drums} {match.tempo}"
    directory = folder / MATCHED_FOLDER / hashlib.sha256(identity.encode()).hexdigest()[:10]
    path = directory / _file_name(original.stem, label, len(str(directory)))
    with _lock:
        if path.exists():
            return path
        audio = load_audio(original)
        is_same = match.speed == 1 and match.semitones == 0
        samples = audio.channels if is_same else stretch(audio, match)
        directory.mkdir(parents=True, exist_ok=True)
        partial = path.with_suffix(".part")
        try:
            # Stretching can push peaks over the limit of whole numbers, which would distort.
            soundfile.write(partial, samples, audio.rate, "FLOAT", format="WAV")
            if match.tempo:
                _store_tempo(partial, match.tempo, len(samples) / audio.rate)
            partial.replace(path)
        finally:
            partial.unlink(missing_ok=True)
    return path


def stretch(audio: Audio, match: Match) -> Samples:
    """Change the tempo and the pitch, each without the other. Expects a loop."""
    length = len(audio.channels)
    # A loop's end comes before its start. With silence there, the first hit would lose its punch.
    context = min(length, round(CONTEXT_SECONDS * audio.rate))
    looped = np.concatenate([audio.channels[-context:], audio.channels, audio.channels[:context]])
    # The same seed gives the same copy each time.
    stretcher = Signalsmith.Stretch(1)
    channels = audio.channels.shape[1]
    stretcher.preset(channels, audio.rate)
    if match.drums:
        piece = round(DRUM_PIECE_SECONDS * audio.rate)
        stretcher.configure(channels, piece, piece // PIECES_AT_ONCE)
    stretcher.timeFactor = match.speed
    stretcher.setTransposeSemitones(match.semitones)
    result = np.asarray(stretcher.process(np.ascontiguousarray(looped.T)), dtype=np.float32).T
    start = round(context / match.speed)
    matched: Samples = result[start : start + round(length / match.speed)]
    return matched


def _store_tempo(path: Path, tempo: float, seconds: float) -> None:
    """Add the part of a WAV file that FL Studio and others read to fit a loop to a project."""
    stretches, no_key, always_this = 0x04, 0, 0x8000
    beats = max(1, round(seconds * tempo / 60))
    info = struct.pack("<IHHfIHHf", stretches, no_key, always_this, 0, beats, 4, 4, tempo)
    with path.open("r+b") as file:
        file.seek(0, 2)
        file.write(b"acid" + struct.pack("<I", len(info)) + info)
        size = file.tell() - 8
        file.seek(4)
        file.write(struct.pack("<I", size))


def _file_name(stem: str, label: str, directory_length: int) -> str:
    ending = f" - {label}.wav"
    room = LONGEST_PATH - directory_length - 1 - len(ending)
    if room < 1:
        raise OSError(None, "The path of the folder is too long.")
    return stem[:room] + ending
