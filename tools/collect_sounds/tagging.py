"""Tags the collected sounds while others are still being downloaded.

It runs Klank's own import and analysis on a separate library, so the tags are exactly the ones
that Klank would find by itself.
"""

import sqlite3
import threading
from collections.abc import Sequence
from contextlib import closing
from pathlib import Path

from app.analysis.runner import AnalysisRunner, Status, worker_command
from app.db.analysis import Progress, read_progress
from app.db.database import connect, migrate
from app.ingest.local_folder import run_import, start_import
from reuse import copy_tags

# Looking for new sounds reads the whole list of credits, so it is not done all the time.
SECONDS_BETWEEN_LOOKS = 60


class BackgroundTagger:
    """Saves its results in the `_tagging` folder, and continues there after an interruption."""

    def __init__(
        self, root: Path, klank: Path | None = None, command: Sequence[str | Path] | None = None
    ) -> None:
        folder = root / "_tagging"
        self._root = root
        self._klank = klank
        self._database = folder / "library.db"
        self._runner = AnalysisRunner(
            self._database, command or worker_command(self._database, folder / "models")
        )
        self._all_collected = threading.Event()
        self._closed = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self.error: str | None = None

    def start(self) -> None:
        if (
            self._klank
            and not self._database.exists()
            and copy_tags(self._klank, self._root, self._database)
        ):
            sounds = self.progress().analyzed
            print(f"Klank has tags for {sounds:,} of these sounds already, so those are used.")
        with closing(connect(self._database)) as connection:
            migrate(connection)
        self._thread.start()

    def finish(self) -> None:
        """Say that no more sounds will come, so that it ends after the ones that are left."""
        self._all_collected.set()

    def is_done(self, seconds: float) -> bool:
        """Wait this long for it to end."""
        self._thread.join(seconds)
        return not self._thread.is_alive()

    def close(self) -> None:
        self._closed.set()
        self._all_collected.set()
        self._runner.close()

    @property
    def status(self) -> Status:
        return self._runner.status

    def progress(self) -> Progress:
        with closing(connect(self._database)) as connection:
            return read_progress(connection)

    def _run(self) -> None:
        while not self._closed.is_set():
            is_last_look = self._all_collected.is_set()
            self.error = None
            try:
                self._tag_new_sounds()
            except (OSError, sqlite3.Error) as error:
                self.error = str(error)
            if is_last_look:
                return
            self._all_collected.wait(SECONDS_BETWEEN_LOOKS)

    def _tag_new_sounds(self) -> None:
        with closing(connect(self._database)) as connection:
            run_import(connection, start_import(connection, self._root), self._closed.is_set)
        if self._closed.is_set():
            return
        self._runner.sounds_added()
        while self._runner.status.state == "running" and not self._closed.wait(0.5):
            pass
        if self._runner.status.state == "failed":
            self.error = self._runner.status.error
