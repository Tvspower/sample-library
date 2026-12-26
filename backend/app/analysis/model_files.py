"""Downloads the AI model and other files once, and checks that they arrived intact."""

import hashlib
import urllib.request
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path

from app.certificates import trusted_certificates

# Saved with every vector, because vectors from different models cannot be compared.
MODEL_ID = "laion/clap-htsat-unfused"
# One exact version, so the results never change by themselves.
REVISION = "c28f2883575e590e04d3146ff0713c2448d691ba"
BASE_URL = f"https://huggingface.co/Xenova/clap-htsat-unfused/resolve/{REVISION}"
CHUNK_BYTES = 1 << 20
TIMEOUT_SECONDS = 60


class DamagedDownloadError(Exception):
    """The downloaded file is not the one we expect."""


@dataclass(frozen=True)
class ModelFile:
    name: str
    url: str
    size: int
    sha256: str


CLAP_FILES = (
    ModelFile(
        "audio_model.onnx",
        f"{BASE_URL}/onnx/audio_model.onnx",
        117_528_416,
        "a1c2b43c44f71e0fa841a4b86700886c199bf87699ea45632c4d831bc6c88957",
    ),
    ModelFile(
        "text_model.onnx",
        f"{BASE_URL}/onnx/text_model.onnx",
        501_513_769,
        "6df7c51f2d78e236a03f2b816e613d538c815639d13644fe7c2124f439da9648",
    ),
    ModelFile(
        "tokenizer.json",
        f"{BASE_URL}/tokenizer.json",
        2_108_774,
        "dc239041d98de27ffc3975473a1a23e3db4c937b23c138c38bbc66588bd247e5",
    ),
)


def download_model(
    folder: Path, files: tuple[ModelFile, ...], report: Callable[[int, int], None]
) -> None:
    """Fetch what is missing. `report` gets the bytes done so far and the total."""
    folder.mkdir(parents=True, exist_ok=True)
    total = sum(file.size for file in files)
    done = 0
    for file in files:
        # Files only get their final name once they are checked, so an existing one is complete.
        if not (folder / file.name).exists():
            for received in _download(file, folder):
                report(done + received, total)
        done += file.size
        report(done, total)


def _download(file: ModelFile, folder: Path) -> Iterator[int]:
    partial = folder / f"{file.name}.part"
    digest = hashlib.sha256()
    received = 0
    # The addresses come with the app, so no other kind of link can get here.
    with (
        urllib.request.urlopen(  # noqa: S310
            file.url, timeout=TIMEOUT_SECONDS, context=trusted_certificates()
        ) as response,
        partial.open("wb") as output,
    ):
        while chunk := response.read(CHUNK_BYTES):
            output.write(chunk)
            digest.update(chunk)
            received += len(chunk)
            yield received
    if digest.hexdigest() != file.sha256:
        partial.unlink()
        raise DamagedDownloadError(f"{file.name} did not arrive intact. Try again.")
    partial.replace(folder / file.name)
