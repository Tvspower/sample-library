"""What the analysis finds out about a sound.

Apart from the modules that measure it, so that the app can start without loading the heavy audio
packages. Only the worker needs those.
"""

from dataclasses import dataclass
from typing import Literal

from app.analysis.classify import Vectors

# Change this when results would change. Every sound is then analyzed again in the background.
ANALYSIS_VERSION = "3"
# Results of this version only need new tags, which is far faster than reading the audio again.
# Leave it empty when a new version also changes what is measured in the audio.
SAME_AUDIO_VERSION = "2"

# Names were right about 96% of the time on real Freesound uploads (Task 3.2).
NAME_CONFIDENCE = 0.96

Mode = Literal["major", "minor"]


@dataclass(frozen=True)
class Key:
    root: str
    mode: Mode
    confidence: float


@dataclass(frozen=True)
class Levels:
    """Values are empty for a silent file."""

    peak_db: float | None
    loudness: float | None
    leading_silence_ms: int | None
    trailing_silence_ms: int | None


@dataclass(frozen=True)
class Tags:
    category: str | None
    sub_category: str | None
    category_confidence: float
    key: Key | None


@dataclass(frozen=True)
class Analysis:
    category: str | None
    sub_category: str | None
    category_confidence: float
    sample_type: str
    bpm: float | None
    bpm_confidence: float | None
    key: Key | None
    levels: Levels
    vector: Vectors
