import json
import os
import subprocess
import sys
import threading
from collections.abc import Sequence
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from app.analysis.tagger import TaggerFiles
from app.db.analysis import read_progress
from app.db.database import connect

State = Literal["idle", "running", "paused", "failed", "needs_download"]

if sys.platform == "win32":
    # No window of its own, and only the computing time that other programs leave over.
    LOW_PRIORITY = subprocess.BELOW_NORMAL_PRIORITY_CLASS | subprocess.CREATE_NO_WINDOW
else:
    LOW_PRIORITY = 0


@dataclass(frozen=True)
class Status:
    state: State
    error: str | None = None
    # Only while the tagger is being downloaded.
    downloaded_bytes: int | None = None
    download_size: int | None = None


class AnalysisRunner:
    """Runs the analysis in a separate process with low priority, so FL Studio comes first."""

    def __init__(
        self,
        database_path: Path,
        command: Sequence[str | Path],
        tagger: TaggerFiles | None = None,
    ) -> None:
        """With `tagger`, the user is asked first before it is downloaded."""
        self._tagger = tagger
        self._database_path = database_path
        self._command = command
        self._lock = threading.Lock()
        self._process: subprocess.Popen[str] | None = None
        self._status = Status("idle")
        self._run_again = False

    @property
    def status(self) -> Status:
        return self._status

    def sounds_added(self) -> None:
        """Analyze new sounds, unless the user paused the analysis."""
        with self._lock:
            if self._status.state != "paused":
                self._start()

    @property
    def has_tagger(self) -> bool:
        return self._tagger is None or self._tagger.is_complete()

    @property
    def tagger_size(self) -> int:
        return self._tagger.size if self._tagger else 0

    def resume(self) -> None:
        """Continue after a pause or a failure, or download the tagger because the user wants it."""
        if self._tagger:
            self._tagger.want()
        with self._lock:
            self._start()

    def pause(self) -> None:
        """Stop now. At most one batch of sounds has to be analyzed again."""
        with self._lock:
            self._stop()
            self._status = Status("paused")

    def close(self) -> None:
        with self._lock:
            self._stop()

    def _start(self) -> None:
        if self._process:
            # The running process may already have looked for the last time.
            self._run_again = True
            return
        with closing(connect(self._database_path)) as connection:
            has_work = read_progress(connection).waiting > 0
        if self._tagger and not self._tagger.is_wanted():
            self._status = Status("needs_download" if has_work else "idle")
            return
        # An update of the app may need other packages, also for searching.
        if not has_work and self.has_tagger:
            self._status = Status("idle")
            return
        self._run_again = False
        self._process = subprocess.Popen(  # noqa: S603 - a fixed command of our own
            self._command,
            cwd=Path(__file__).parents[2],
            env={
                **os.environ,
                # Otherwise numba may leave its compiled code in the user's own folders.
                "NUMBA_CACHE_DIR": str(self._database_path.parent / "numba"),
                # The worker analyzes several sounds at once. If the math libraries also split
                # each sound over all processor cores, they get in each other's way.
                "OMP_NUM_THREADS": "1",
                "OPENBLAS_NUM_THREADS": "1",
            },
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            creationflags=LOW_PRIORITY,
        )
        self._status = Status("running")
        threading.Thread(target=self._follow, args=(self._process,), daemon=True).start()

    def _stop(self) -> None:
        process, self._process = self._process, None
        if process:
            process.terminate()
            process.wait()

    def _follow(self, process: subprocess.Popen[str]) -> None:
        error = None
        assert process.stdout  # noqa: S101 - set above, for the type checker
        for line in process.stdout:
            report = json.loads(line)
            error = report.get("error", error)
            with self._lock:
                if self._process is process:
                    self._status = Status(
                        "running",
                        downloaded_bytes=report.get("downloaded"),
                        download_size=report.get("total"),
                    )
        exit_code = process.wait()
        with self._lock:
            if self._process is not process:
                return  # Paused or closed.
            self._process = None
            if exit_code:
                self._status = Status("failed", error or "The analysis stopped unexpectedly.")
            elif self._run_again:
                self._start()
            else:
                self._status = Status("idle")


def worker_command(database_path: Path, models: Path) -> list[str | Path]:
    return [sys.executable, "-m", "app.analysis.start_worker", database_path, models]


def report(**values: int | str) -> None:
    """Tell the app something, from the worker's process."""
    print(json.dumps(values), flush=True)
