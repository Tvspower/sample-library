import hashlib
import json
import subprocess
import sys
import zipfile
from pathlib import Path
from urllib.error import URLError

import pytest

from app.analysis import start_worker, tagger
from app.analysis.model_files import ModelFile
from app.analysis.tagger import TaggerFiles


def share(folder: Path, name: str, contents: dict[str, str]) -> ModelFile:
    """A wheel, or another file with the first of these contents."""
    folder.mkdir(exist_ok=True)
    path = folder / name
    if name.endswith(".whl"):
        with zipfile.ZipFile(path, "w") as wheel:
            for file, text in contents.items():
                wheel.writestr(file, text)
    else:
        path.write_text(next(iter(contents.values())))
    data = path.read_bytes()
    return ModelFile(name, path.as_uri(), len(data), hashlib.sha256(data).hexdigest())


@pytest.fixture
def files(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TaggerFiles:
    model = share(tmp_path / "web", "model.onnx", {"": "model"})
    monkeypatch.setattr(tagger, "CLAP_FILES", (model,))
    return with_package(tmp_path, "1")


def with_package(tmp_path: Path, version: str) -> TaggerFiles:
    code = f"VERSION = {version!r}"
    wheel = share(tmp_path / "web", f"hears-{version}.whl", {"hears_sounds/__init__.py": code})
    packages_list = tmp_path / f"packages-{version}.json"
    packages_list.write_text(json.dumps([wheel.__dict__]))
    return TaggerFiles(tmp_path / "data" / "models", packages_list)


def test_it_is_downloaded_and_can_be_used(files: TaggerFiles, tmp_path: Path) -> None:
    assert not files.is_wanted() and not files.is_complete()
    files.want()
    progress: list[tuple[int, int]] = []
    files.download(lambda done, total: progress.append((done, total)))

    assert files.is_wanted() and files.is_complete()
    assert progress[-1] == (files.size, files.size)
    assert progress == sorted(progress)
    before = sys.path.copy()
    try:
        files.activate()
        files.activate()
        [folder] = [entry for entry in sys.path if entry not in before]
    finally:
        sys.path[:] = before
    script = f"import sys; sys.path.append({folder!r}); import hears_sounds; hears_sounds.VERSION"
    subprocess.run([sys.executable, "-c", script], check=True)  # noqa: S603
    # The downloaded wheels take as much space as the packages.
    assert not list((tmp_path / "data").rglob("*.whl"))


def test_a_new_version_only_downloads_its_packages(files: TaggerFiles, tmp_path: Path) -> None:
    files.download(lambda done, total: None)
    (tmp_path / "web" / "model.onnx").unlink()

    newer = with_package(tmp_path, "2")
    assert newer.is_wanted() and not newer.is_complete()
    newer.download(lambda done, total: None)

    assert newer.is_complete()
    assert not files.is_complete()  # The packages of the old version are gone.


def test_an_interrupted_installation_starts_again(
    files: TaggerFiles, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with monkeypatch.context() as patch:
        patch.setattr(Path, "touch", lambda _: (_ for _ in ()).throw(OSError("full")))
        with pytest.raises(OSError, match="full"):
            files.download(lambda done, total: None)
    assert not files.is_complete()
    files.download(lambda done, total: None)
    assert files.is_complete()


def test_without_a_list_only_the_model_is_needed(files: TaggerFiles, tmp_path: Path) -> None:
    developing = TaggerFiles(tmp_path / "data" / "models", tmp_path / "no list")
    developing.download(lambda done, total: None)
    assert developing.is_complete()
    assert not (tmp_path / "data" / "tagger").exists()


def test_says_so_when_it_cannot_be_downloaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def no_internet(*_: object) -> None:
        raise URLError("getaddrinfo failed")

    monkeypatch.setattr(TaggerFiles, "download", no_internet)
    with pytest.raises(start_worker.NoConnectionError, match="Check your internet connection"):
        start_worker.main(tmp_path / "library.db", tmp_path / "models")
