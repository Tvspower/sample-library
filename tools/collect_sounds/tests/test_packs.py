import gzip
import hashlib
import json
import sqlite3
from collections.abc import Callable
from contextlib import closing
from io import BytesIO
from pathlib import Path

import numpy as np
import pytest
import soundfile

import packs
from app.db.database import connect, migrate
from app.ingest.local_folder import run_import, start_import
from shared_list import small_vector, write_list, write_manifest

BY = "https://creativecommons.org/licenses/by/4.0/"
BY_NC = "https://creativecommons.org/licenses/by-nc/4.0/"
AddSound = Callable[..., Path]


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    folder = tmp_path / "Collected Sounds"
    folder.mkdir()
    return folder


@pytest.fixture
def add_sound(folder: Path) -> AddSound:
    def add(name: str, level: float, license_id: str = "CC-BY-4.0", url: str = BY) -> Path:
        path = folder / f"{name}.wav"
        soundfile.write(path, np.full((3000, 2), level), 44_100)
        credit = {
            "key": f"freesound:{name}",
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "title": name,
            "author": f"author of {name}",
            "source_url": f"https://example.org/{name}",
            "license_id": license_id,
            "license_url": url,
            "license_evidence": "test",
            "retrieved_at": "2026-12-25T00:00:00+00:00",
            "tags": ["kick"],
        }
        with (folder / "sounds.jsonl").open("a") as file:
            file.write(json.dumps(credit) + "\n")
        return path

    return add


def tag(folder: Path, library: Path) -> None:
    """Import the folder and make up an analysis for each sound."""
    with closing(connect(library)) as connection:
        migrate(connection)
        run_import(connection, start_import(connection, folder), lambda: False)
        vector = np.random.default_rng(1).normal(size=512).astype("<f4").tobytes()
        with connection:
            connection.execute("UPDATE samples SET status = 'analyzed'")
            connection.execute(
                "INSERT OR IGNORE INTO analysis (sample_id, category, analysis_version)"
                " SELECT id, 'Drums', '3' FROM samples"
            )
            connection.execute(
                "INSERT OR IGNORE INTO embeddings SELECT id, 'model', ? FROM samples", (vector,)
            )


def pack_all(
    folder: Path, release: str = "library-1", pack_bytes: int = 10**9
) -> dict[int, tuple[bytes, bytes]]:
    """Return the contents of each new pack."""
    library, work = folder.parent / "library.db", folder.parent / "work"
    tag(folder, library)
    made = {}
    with (
        closing(connect(library)) as connection,
        closing(packs.open_state(folder.parent / "state.db")) as state,
    ):
        for pack in packs.make_packs(connection, state, work, pack_bytes):
            made[pack.number] = (pack.originals.read_bytes(), pack.previews.read_bytes())
            packs.save_pack(state, pack, release)
        shareable = set(packs.shareable_sounds(connection))
    assert not list(work.iterdir())
    write_list(library, folder.parent / "state.db", shareable, folder.parent)
    return made


def read_list(folder: Path) -> list[sqlite3.Row]:
    plain = folder.parent / "read.db"
    plain.write_bytes(gzip.decompress((folder.parent / "list.db.gz").read_bytes()))
    with closing(sqlite3.connect(plain)) as connection:
        connection.row_factory = sqlite3.Row
        return connection.execute(
            """
            SELECT sounds.*, packs.originals, author, license_id, name AS tag FROM sounds
            JOIN packs ON number = pack JOIN sound_sources ON sound_id = sounds.id
            JOIN sources ON sources.id = source_id JOIN sound_tags USING (sound_id)
            ORDER BY filename
            """
        ).fetchall()


def test_the_list_says_where_each_sound_lies_in_its_pack(folder: Path, add_sound: AddSound) -> None:
    files = {path.name: path for path in (add_sound("a", 0.1), add_sound("b", 0.5))}
    made = pack_all(folder)
    rows = read_list(folder)
    assert [row["filename"] for row in rows] == ["a.wav", "b.wav"]
    for row in rows:
        originals, previews = made[row["pack"]]
        start = row["original_start"]
        original = originals[start : start + row["original_size"]]
        assert original == files[row["filename"]].read_bytes()
        start = row["preview_start"]
        preview, rate = soundfile.read(BytesIO(previews[start : start + row["preview_size"]]))
        assert (preview.shape, rate) == ((3000, 2), 44_100)
        assert row["originals"] == "library-1/originals-0001.pack"
        assert (row["author"], row["tag"]) == (f"author of {row['filename'][0]}", "kick")


def test_files_without_an_open_license_are_never_packed(folder: Path, add_sound: AddSound) -> None:
    add_sound("open", 0.1)
    add_sound("closed", 0.2, "CC-BY-NC-4.0", BY_NC)
    # One sound, collected twice, of which one source does not allow sharing.
    add_sound("both", 0.3)
    add_sound("both", 0.3, "CC-BY-NC-4.0", BY_NC)
    soundfile.write(folder / "my own.wav", np.full(100, 0.4), 44_100)
    made = pack_all(folder)
    assert [row["filename"] for row in read_list(folder)] == ["open.wav"]
    assert made[1][0] == (folder / "open.wav").read_bytes()


def test_a_changed_file_is_left_out(
    folder: Path, add_sound: AddSound, capsys: pytest.CaptureFixture[str]
) -> None:
    path = add_sound("a", 0.1)
    add_sound("b", 0.2)
    library = folder.parent / "library.db"
    tag(folder, library)
    soundfile.write(path, np.full(100, 0.9), 44_100)
    with (
        closing(connect(library)) as connection,
        closing(packs.open_state(folder.parent / "state.db")) as state,
    ):
        (pack,) = [
            pack.sounds
            for pack in packs.make_packs(connection, state, folder.parent / "work", 10**9)
        ]
    assert len(pack) == 1
    assert "Left out a.wav" in capsys.readouterr().out


def test_packs_stay_below_the_limit_and_later_runs_only_add_new_sounds(
    folder: Path, add_sound: AddSound
) -> None:
    size = add_sound("a", 0.1).stat().st_size
    add_sound("b", 0.2)
    add_sound("c", 0.3)
    made = pack_all(folder, pack_bytes=2 * size)
    assert [len(originals) for originals, _ in made.values()] == [2 * size, size]

    add_sound("d", 0.4)
    made = pack_all(folder, "library-2")
    assert made.keys() == {3}
    assert [row["originals"] for row in read_list(folder)] == [
        "library-1/originals-0001.pack",
        "library-1/originals-0001.pack",
        "library-1/originals-0002.pack",
        "library-2/originals-0003.pack",
    ]


def test_small_vectors_still_compare_the_same() -> None:
    vectors = np.random.default_rng(1).normal(size=(200, 512)).astype("<f4")
    vectors /= np.linalg.norm(vectors, axis=1, keepdims=True)
    small = np.array([np.frombuffer(small_vector(v.tobytes()), np.int8) for v in vectors], float)
    small /= np.linalg.norm(small, axis=1, keepdims=True)
    assert np.abs(small @ small.T - vectors @ vectors.T).max() < 0.005


def test_the_manifest_leads_to_the_list(tmp_path: Path) -> None:
    list_file = tmp_path / "list.db.gz"
    list_file.write_bytes(b"list")
    manifest = json.loads(write_manifest(list_file, "klank/sounds", "library-1").read_text())
    assert manifest["downloads"] + manifest["list"] == (
        "https://github.com/klank/sounds/releases/download/library-1/list.db.gz"
    )
    assert manifest["list_sha256"] == hashlib.sha256(b"list").hexdigest()
