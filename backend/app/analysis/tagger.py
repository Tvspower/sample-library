"""The parts that listen to sounds: an AI model, and Python packages of over 100 MB.

Most of Klank works without them, so they are only downloaded when the user wants them.
"""

import hashlib
import shutil
import sys
import zipfile
from collections.abc import Callable
from pathlib import Path

from pydantic import TypeAdapter

from app.analysis.model_files import CLAP_FILES, ModelFile, download_model

# Packaging the Windows app writes this list. While developing, uv has installed the packages.
PACKAGES_LIST = Path(__file__).with_name("tagger_packages.json")
COMPLETE = "complete"

Report = Callable[[int, int], None]


class TaggerFiles:
    def __init__(self, models: Path, packages_list: Path = PACKAGES_LIST) -> None:
        self._models = models
        self._packages: tuple[ModelFile, ...] = ()
        self._folder = models.parent / "tagger"
        if packages_list.exists():
            content = packages_list.read_bytes()
            self._packages = TypeAdapter(tuple[ModelFile, ...]).validate_json(content)
            # Another version of the app may need other packages, which must not be mixed.
            self._folder /= hashlib.sha256(content).hexdigest()[:12]

    @property
    def size(self) -> int:
        """In bytes."""
        return sum(file.size for file in (*self._packages, *CLAP_FILES))

    def is_wanted(self) -> bool:
        # Also true for everyone who used an older version, which downloaded it for everybody.
        return self._models.exists()

    def want(self) -> None:
        self._models.mkdir(parents=True, exist_ok=True)

    def is_complete(self) -> bool:
        return self._has_packages() and all((self._models / f.name).exists() for f in CLAP_FILES)

    def download(self, report: Report) -> None:
        """Fetch what is missing. `report` gets the bytes done so far and the total."""
        packages = sum(file.size for file in self._packages)
        if not self._has_packages():
            self._install(lambda done, _: report(done, self.size))
        download_model(self._models, CLAP_FILES, lambda done, _: report(packages + done, self.size))

    def activate(self) -> None:
        """Let Python find the packages. Does nothing if they are not there."""
        folder = str(self._folder)
        if self._packages and self._has_packages() and folder not in sys.path:
            # At the end, so that the app's own packages come first.
            sys.path.append(folder)

    def _has_packages(self) -> bool:
        return not self._packages or (self._folder / COMPLETE).exists()

    def _install(self, report: Report) -> None:
        downloads = self._folder.with_suffix(".downloads")
        download_model(downloads, self._packages, report)
        # An installation that was interrupted may have left anything.
        shutil.rmtree(self._folder, ignore_errors=True)
        for file in self._packages:
            # A wheel is a zip file that holds the package as it is installed.
            with zipfile.ZipFile(downloads / file.name) as wheel:
                wheel.extractall(self._folder)
        (self._folder / COMPLETE).touch()
        for other in self._folder.parent.iterdir():
            if other != self._folder:
                # Windows keeps files that are in use. The next version tries again.
                shutil.rmtree(other, ignore_errors=True)
