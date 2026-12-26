"""Turns Klank's shared library on and off, and keeps its list up to date in the background."""

import gzip
import hashlib
import logging
import shutil
import sqlite3
import threading
import zlib
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ValidationError

from app.db.database import connect
from app.shared.files import SharedFiles
from app.shared.sound_list import add_list, is_added, remove_list
from app.shared.web import OnlineError, Web

# The version of the list that this app can read.
FORMAT = 1
MOST_MANIFEST_BYTES = 100_000
SECONDS_BETWEEN_LOOKS = 24 * 3600

logger = logging.getLogger(__name__)


class Manifest(BaseModel):
    """The small file that says where the list and the sounds are now."""

    format: int
    downloads: str
    list: str
    list_size: int
    list_sha256: str


@dataclass(frozen=True)
class SharedStatus:
    state: Literal["off", "downloading", "adding", "on", "removing", "failed"]
    done: int = 0
    total: int = 0
    error: str | None = None


class SharedLibrary:
    def __init__(
        self, database_path: Path, folder: Path, address: str, web: Web, files: SharedFiles
    ) -> None:
        self._database_path = database_path
        self._folder = folder
        self._address = address
        self._web = web
        self._files = files
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.status = SharedStatus("off")

    def start(self) -> None:
        """Look for a newer list if the library was turned on before."""
        with closing(connect(self._database_path)) as connection:
            row = connection.execute("SELECT list_sha256 FROM shared_library").fetchone()
        if row:
            self.status = SharedStatus("on" if row["list_sha256"] else "downloading")
            self._run(self._keep_up_to_date)

    def turn_on(self) -> None:
        with closing(connect(self._database_path)) as connection, connection:
            connection.execute("INSERT OR IGNORE INTO shared_library VALUES (1, NULL, NULL)")
        self.status = SharedStatus("downloading")
        self._run(self._keep_up_to_date)

    def turn_off(self) -> None:
        """Take its sounds out of the library. Files that were downloaded for a song stay."""
        self.status = SharedStatus("removing")
        self._run(self._remove)

    def close(self) -> None:
        self._stop.set()
        if self._thread:
            # A slow connection cannot be interrupted, and must not keep the app open.
            self._thread.join(timeout=2)

    def _run(self, work: Callable[[threading.Event, threading.Thread | None], None]) -> None:
        with self._lock:
            self._stop.set()
            self._stop = threading.Event()
            self._thread = threading.Thread(
                target=work, args=(self._stop, self._thread), daemon=True
            )
            self._thread.start()

    def _keep_up_to_date(self, stop: threading.Event, earlier: threading.Thread | None) -> None:
        if earlier:
            earlier.join()
        self._files.remove_oldest_previews()
        while not stop.is_set():
            was_on = self.status.state == "on"
            try:
                self._update(stop)
            except (OnlineError, OSError, sqlite3.Error, zlib.error, EOFError) as error:
                logger.exception("The shared library could not be updated")
                # The list that is there still works, so this can wait until the next look.
                if not was_on and not stop.is_set():
                    self.status = SharedStatus("failed", error=str(error))
                    return
            stop.wait(SECONDS_BETWEEN_LOOKS)

    def _update(self, stop: threading.Event) -> None:
        try:
            manifest = Manifest.model_validate_json(
                self._web.read(self._address, MOST_MANIFEST_BYTES)
            )
        except ValidationError as error:
            raise OnlineError("Klank’s free library sent something unexpected.") from error
        if manifest.format != FORMAT:
            raise OnlineError("Klank’s free library needs a newer version of Klank.")
        with closing(connect(self._database_path)) as connection:
            if not is_added(connection, manifest.list_sha256):
                sound_list = self._download_list(manifest, stop)
                if sound_list is None:
                    return
                finished = add_list(
                    connection,
                    sound_list,
                    manifest.list_sha256,
                    manifest.downloads,
                    stop.is_set,
                    lambda done, total: self._report("adding", done, total, stop),
                )
                sound_list.unlink()
                if not finished:
                    return
        if not stop.is_set():
            self.status = SharedStatus("on")

    def _download_list(self, manifest: Manifest, stop: threading.Event) -> Path | None:
        """Return the unpacked list, or None if it was stopped."""
        self._folder.mkdir(parents=True, exist_ok=True)
        compressed, plain = self._folder / "list.db.gz", self._folder / "list.db"
        digest = hashlib.sha256()
        received = 0
        with compressed.open("wb") as file:
            for chunk in self._web.stream(f"{manifest.downloads}{manifest.list}"):
                if stop.is_set():
                    return None
                file.write(chunk)
                digest.update(chunk)
                received += len(chunk)
                self._report("downloading", received, manifest.list_size, stop)
        if digest.hexdigest() != manifest.list_sha256:
            raise OnlineError("The list of sounds did not arrive intact. Try again.")
        with gzip.open(compressed) as source, plain.open("wb") as target:
            shutil.copyfileobj(source, target)
        compressed.unlink()
        return plain

    def _report(
        self,
        state: Literal["downloading", "adding"],
        done: int,
        total: int,
        stop: threading.Event,
    ) -> None:
        # An update of a library that works already happens quietly.
        if self.status.state != "on" and not stop.is_set():
            self.status = SharedStatus(state, done, total)

    def _remove(self, stop: threading.Event, earlier: threading.Thread | None) -> None:
        if earlier:
            earlier.join()
        try:
            with closing(connect(self._database_path)) as connection:
                remove_list(connection)
        except sqlite3.Error as error:
            logger.exception("The shared library could not be removed")
            self.status = SharedStatus("failed", error=str(error))
            return
        self.status = SharedStatus("off")
