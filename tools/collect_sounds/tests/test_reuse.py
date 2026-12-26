import sys
from contextlib import closing
from pathlib import Path

import numpy as np
import pytest
import soundfile
from test_packs import AddSound, add_sound, folder, pack_all, read_list, tag

from app.db.database import connect
from reuse import copy_tags, find_collection, klank_library
from tagging import BackgroundTagger

__all__ = ["add_sound", "folder"]  # Fixtures.


@pytest.fixture
def klank(tmp_path: Path, folder: Path, add_sound: AddSound) -> Path:
    """The app's library, with the collection and a folder of the user's own."""
    add_sound("a", 0.1)
    add_sound("b", 0.2)
    own = tmp_path / "My songs"
    own.mkdir()
    soundfile.write(own / "secret.wav", np.full(100, 0.7), 44_100)
    library = tmp_path / "Klank" / "data" / "library.db"
    tag(folder, library)
    tag(own, library)
    with closing(connect(library)) as connection, connection:
        connection.execute("INSERT INTO collections (name) VALUES ('My album')")
    return library


def test_finished_tags_are_used_and_only_new_sounds_are_tagged(
    klank: Path, folder: Path, add_sound: AddSound, capsys: pytest.CaptureFixture[str]
) -> None:
    before = klank.read_bytes()
    add_sound("new", 0.3)
    database = folder / "_tagging" / "library.db"
    worker = """
import sys
from contextlib import closing
from pathlib import Path
from app.db.analysis import next_waiting
from app.db.database import connect
with closing(connect(Path(sys.argv[1]))) as connection, connection:
    for id in next_waiting(connection, 0, 100):
        connection.execute("UPDATE samples SET status='failed', error='new' WHERE id = ?", (id,))
"""
    tagger = BackgroundTagger(folder, klank, [sys.executable, "-c", worker, database])
    tagger.start()
    tagger.finish()
    assert tagger.is_done(30)
    assert "tags for 2 of these sounds" in capsys.readouterr().out
    with closing(connect(database)) as connection:
        sounds = connection.execute("SELECT filename, error FROM samples ORDER BY filename")
        assert [tuple(row) for row in sounds] == [
            ("a.wav", None),
            ("b.wav", None),
            ("new.wav", "new"),
        ]
        assert not connection.execute("SELECT * FROM collections").fetchall()
    assert klank.read_bytes() == before


def test_the_collection_is_found_through_klank(klank: Path, folder: Path, tmp_path: Path) -> None:
    assert find_collection(tmp_path / "new place", klank) == folder
    assert find_collection(tmp_path / "new place", None) == tmp_path / "new place"


def test_a_library_of_a_newer_klank_is_left_alone(
    klank: Path, folder: Path, tmp_path: Path
) -> None:
    with closing(connect(klank)) as connection:
        connection.execute("PRAGMA user_version = 999")
    assert not copy_tags(klank, folder, tmp_path / "copy" / "library.db")
    assert not list((tmp_path / "copy").iterdir())


def test_corrections_made_by_hand_end_up_in_the_shared_list(
    folder: Path, add_sound: AddSound
) -> None:
    add_sound("a", 0.1)
    library = folder.parent / "library.db"
    tag(folder, library)
    with closing(connect(library)) as connection, connection:
        connection.executemany(
            "INSERT INTO user_overrides SELECT id, ?, ? FROM samples",
            [("category", "Vocals"), ("sub_category", None), ("bpm", "120")],
        )
        connection.execute("INSERT INTO tags (name) VALUES ('for my song')")
        connection.execute(
            "INSERT INTO sample_tags SELECT samples.id, tags.id, 'user' FROM samples, tags"
            " WHERE name = 'for my song'"
        )
    pack_all(folder)
    (row,) = read_list(folder)
    assert (row["category"], row["sub_category"], row["category_confidence"]) == ("Vocals", None, 1)
    assert (row["bpm"], row["bpm_confidence"], row["key_root"]) == (120, 1, None)
    assert row["tag"] == "kick"


@pytest.mark.skipif(sys.platform != "win32", reason="reads the registry of Windows")
def test_the_installed_app_is_found(klank: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    folders = {r"Software\Klank\Klank": str(klank.parents[1])}

    def read(root: object, name: str) -> str:
        if name in folders:
            return folders[name]
        raise FileNotFoundError

    monkeypatch.setattr("winreg.QueryValue", read)
    assert klank_library() == klank
    folders.clear()
    assert klank_library() is None
