"""Makes the small versions that Klank plays while someone browses the shared library."""

import io
from pathlib import Path

import soundfile

# Vorbis keeps the exact length, so loops still repeat without a gap. MP3 would add silence.
# From 0, the best and largest, to 1. This gives roughly a tenth of a CD-quality file.
COMPRESSION = 0.5
# Writing a long sound in one go can crash the Vorbis encoder.
BLOCK_FRAMES = 4096


def make_preview(path: Path) -> bytes:
    output = io.BytesIO()
    with (
        soundfile.SoundFile(path) as sound,
        soundfile.SoundFile(
            output,
            "w",
            sound.samplerate,
            sound.channels,
            format="OGG",
            subtype="VORBIS",
            compression_level=COMPRESSION,
        ) as preview,
    ):
        for block in sound.blocks(BLOCK_FRAMES, dtype="float32", always_2d=True):
            preview.write(block)
    return output.getvalue()
