"""Checks that Klank understands the list that these tools make."""

import gzip
from contextlib import closing
from pathlib import Path

from test_packs import AddSound, add_sound, folder, pack_all

import shared_list
from app.db.database import connect, migrate
from app.shared import library
from app.shared.sound_list import add_list, is_added

__all__ = ["add_sound", "folder"]  # Fixtures.


def test_klank_adds_every_sound_with_its_place_and_credit(
    folder: Path, add_sound: AddSound, tmp_path: Path
) -> None:
    files = {path.name: path for path in (add_sound("a", 0.1), add_sound("b", 0.5))}
    made = pack_all(folder)
    plain = tmp_path / "plain.db"
    plain.write_bytes(gzip.decompress((tmp_path / shared_list.LIST_NAME).read_bytes()))

    with closing(connect(tmp_path / "klank.db")) as klank:
        migrate(klank)
        assert add_list(klank, plain, "hash", "https://example.org/")
        assert is_added(klank, "hash")
        rows = klank.execute(
            """
            SELECT shared_sounds.*, filename, category, author, license_id, tags.name AS tag,
                length(vector) AS vector_size
            FROM samples JOIN shared_sounds ON shared_sounds.sample_id = samples.id
            JOIN analysis ON analysis.sample_id = samples.id
            JOIN embeddings ON embeddings.sample_id = samples.id
            JOIN sample_sources ON sample_sources.sample_id = samples.id
            JOIN sources ON sources.id = source_id
            JOIN sample_tags ON sample_tags.sample_id = samples.id JOIN tags ON tags.id = tag_id
            ORDER BY filename
            """
        ).fetchall()

    assert [row["filename"] for row in rows] == ["a.wav", "b.wav"]
    for row in rows:
        start = row["original_start"]
        original = made[row["pack"]][0][start : start + row["original_size"]]
        assert original == files[row["filename"]].read_bytes()
        assert (row["category"], row["license_id"], row["tag"]) == ("Drums", "CC-BY-4.0", "kick")
        assert row["author"] == f"author of {row['filename'][0]}"
        assert row["vector_size"] == 512


def test_klank_understands_the_manifest(tmp_path: Path) -> None:
    (tmp_path / shared_list.LIST_NAME).write_bytes(b"list")
    path = shared_list.write_manifest(tmp_path / shared_list.LIST_NAME, "klank/sounds", "v1")
    manifest = library.Manifest.model_validate_json(path.read_bytes())
    assert manifest.format == library.FORMAT
