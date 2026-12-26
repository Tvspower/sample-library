import hashlib
import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from test_packs import AddSound, add_sound, folder, tag

import github
import publish
from github import GitHub, PublishError

__all__ = ["add_sound", "folder"]  # Fixtures.


class FakeGitHub:
    """Remembers releases as GitHub does, including that a file name can be used only once."""

    def __init__(self) -> None:
        self.releases: list[dict[str, Any]] = []
        self.files: dict[int, dict[str, Any]] = {}
        self.contents: dict[str, bytes] = {}
        self.uploads: list[str] = []
        self.break_next_upload_of = ""
        self.empty = False

    def answer(self, method: str, path: str, body: bytes) -> tuple[int, Any]:
        url = urlparse(path)
        parts = url.path.removeprefix("/repos/klank/sounds/releases").strip("/").split("/")
        query = parse_qs(url.query)
        first_page = query.get("page") == ["1"]
        if method == "GET" and parts == [""]:
            return 200, self.releases if first_page else []
        if method == "GET":
            found = [f for f in self.files.values() if f["release"] == int(parts[0])]
            return 200, found if first_page else []
        if method == "POST" and parts == [""]:
            if self.empty:
                return 422, {"message": "Repository is empty."}
            self.releases.append({**json.loads(body), "id": len(self.releases) + 1})
            return 201, self.releases[-1]
        if method == "PATCH":
            self.releases[int(parts[0]) - 1].update(json.loads(body))
            return 200, {}
        if method == "DELETE":
            del self.files[int(parts[1])]
            return 204, None
        return self._save(int(parts[0]), query["name"][0], body)

    def _save(self, release: int, name: str, body: bytes) -> tuple[int, Any]:
        if any((f["release"], f["name"]) == (release, name) for f in self.files.values()):
            return 422, {"message": "already_exists"}
        broken = name == self.break_next_upload_of
        file = {
            "id": len(self.uploads) + 1,
            "release": release,
            "name": name,
            "state": "starter" if broken else "uploaded",
            "digest": f"sha256:{hashlib.sha256(body).hexdigest()}",
        }
        self.files[len(self.uploads) + 1] = file
        self.uploads.append(name)
        if broken:
            self.break_next_upload_of = ""
            return 502, None
        self.contents[name] = body
        return 201, file


@pytest.fixture
def fake() -> FakeGitHub:
    return FakeGitHub()


@pytest.fixture
def client(fake: FakeGitHub, monkeypatch: pytest.MonkeyPatch) -> Iterator[GitHub]:
    class Handler(BaseHTTPRequestHandler):
        def handle_any(self) -> None:
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            allowed = self.headers["Authorization"] == "Bearer right-key"
            status, answer = fake.answer(self.command, self.path, body) if allowed else (401, None)
            self.send_response(status)
            self.end_headers()
            if status != 204:
                self.wfile.write(json.dumps(answer).encode())

        do_GET = do_POST = do_PATCH = do_DELETE = handle_any

        def log_message(self, format: str, *args: object) -> None:
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(github, "RETRY_WAITS", (0,))
    address = f"http://127.0.0.1:{server.server_port}"
    yield GitHub("klank/sounds", "right-key", address, address)
    server.shutdown()
    server.server_close()


@pytest.fixture
def tagged(folder: Path, add_sound: AddSound) -> Path:
    add_sound("a", 0.1)
    add_sound("b", 0.2)
    (folder / "Credits.xlsx").write_bytes(b"credits")
    tag_again(folder)
    return folder


def tag_again(folder: Path) -> None:
    (folder / "_tagging").mkdir(exist_ok=True)
    tag(folder, folder / "_tagging" / "library.db")


def test_everything_is_uploaded_before_the_release_is_published(
    tagged: Path, client: GitHub, fake: FakeGitHub
) -> None:
    publish.publish(tagged, client, 10**6)
    assert fake.uploads == [
        "originals-0001.pack",
        "previews-0001.pack",
        "Credits.xlsx",
        "list.db.gz",
        "library.json",
    ]
    assert [(r["tag_name"], r["draft"]) for r in fake.releases] == [("library-1", False)]
    manifest = json.loads(fake.contents["library.json"])
    assert manifest["list"] == "library-1/list.db.gz"
    assert manifest["list_sha256"] == hashlib.sha256(fake.contents["list.db.gz"]).hexdigest()


def test_a_broken_upload_is_replaced(tagged: Path, client: GitHub, fake: FakeGitHub) -> None:
    fake.break_next_upload_of = "originals-0001.pack"
    publish.publish(tagged, client, 10**6)
    assert fake.uploads.count("originals-0001.pack") == 2
    assert all(file["state"] == "uploaded" for file in fake.files.values())


def test_a_stopped_upload_continues_in_the_same_draft(
    tagged: Path, client: GitHub, fake: FakeGitHub, monkeypatch: pytest.MonkeyPatch
) -> None:
    size = (tagged / "a.wav").stat().st_size
    with monkeypatch.context() as patch:
        patch.setattr(github, "RETRY_WAITS", ())
        fake.break_next_upload_of = "originals-0002.pack"
        with pytest.raises(PublishError, match=r"originals-0002\.pack"):
            publish.publish(tagged, client, size)
    assert fake.releases[0]["draft"]
    publish.publish(tagged, client, size)
    assert fake.uploads.count("originals-0001.pack") == 1
    assert len(fake.releases) == 1
    assert not fake.releases[0]["draft"]


def test_a_later_run_only_uploads_new_sounds(
    tagged: Path, client: GitHub, fake: FakeGitHub, add_sound: AddSound
) -> None:
    publish.publish(tagged, client, 10**6)
    add_sound("c", 0.3)
    tag_again(tagged)
    fake.uploads.clear()
    publish.publish(tagged, client, 10**6)
    assert "originals-0001.pack" not in fake.uploads
    assert fake.contents["originals-0002.pack"] == (tagged / "c.wav").read_bytes()
    assert fake.releases[1]["tag_name"] == "library-2"


def test_a_draft_that_lost_its_files_is_not_published(
    tagged: Path, client: GitHub, fake: FakeGitHub
) -> None:
    publish.publish(tagged, client, 10**6)
    fake.releases.clear()
    fake.files.clear()
    with pytest.raises(PublishError, match="Files were removed"):
        publish.publish(tagged, client, 10**6)
    assert fake.releases[0]["draft"]


def test_the_key_and_an_empty_repository_are_explained(
    tagged: Path, client: GitHub, fake: FakeGitHub
) -> None:
    fake.empty = True
    with pytest.raises(PublishError, match="Add a README"):
        publish.publish(tagged, client, 10**6)
    client._key = "wrong"
    with pytest.raises(PublishError, match="the key is wrong"):
        publish.publish(tagged, client, 10**6)


def test_previews_can_be_compared_with_their_originals(tagged: Path) -> None:
    names = {path.name for path in publish.compare(tagged).iterdir()}
    assert names == {
        "a - original.wav",
        "a - preview.ogg",
        "b - original.wav",
        "b - preview.ogg",
    }
