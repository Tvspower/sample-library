"""Measures each test sound with the packaged app's own Python. Loads the AI engine, not the model.

python analyze.py <folder of sounds> <folder that has the tagger's packages>
"""

import sys
from pathlib import Path

from app.analysis.tagger import TaggerFiles

TaggerFiles(Path(sys.argv[2]) / "models").activate()

import app.analysis.clap  # noqa: E402, F401
from app.analysis.audio import load_audio  # noqa: E402
from app.analysis.key import find_key  # noqa: E402
from app.analysis.levels import measure_levels  # noqa: E402
from app.analysis.rhythm import measure_rhythm  # noqa: E402

for path in sorted(Path(sys.argv[1]).iterdir()):
    audio = load_audio(path)
    print("ok: analyzed", path.name, measure_levels(audio), measure_rhythm(audio), find_key(audio))
