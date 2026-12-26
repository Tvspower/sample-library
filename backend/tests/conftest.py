import sqlite3
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.analysis.by_name import NameSorter
from app.db.database import connect, migrate
from app.main import app
from app.settings import database_path


@pytest.fixture
def database(tmp_path: Path) -> Iterator[sqlite3.Connection]:
    with closing(connect(tmp_path / "library.db")) as connection:
        migrate(connection)
        yield connection


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("SAMPLE_LIBRARY_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("SAMPLE_LIBRARY_ANALYSIS", "off")
    # It reads the files a moment after an import. Windows cannot delete a file that is being read.
    monkeypatch.setattr(NameSorter, "sounds_added", lambda _: None)
    with TestClient(app, base_url="http://127.0.0.1") as test_client:
        yield test_client


@pytest.fixture
def library(client: TestClient) -> Iterator[sqlite3.Connection]:
    """The database that the client's API reads."""
    with closing(connect(database_path())) as connection:
        yield connection
