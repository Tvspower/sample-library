import os
import time
from collections.abc import Iterator
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
import soundfile
from fastapi.testclient import TestClient

from app.main import app
from app.shared.files import SharedFiles, safe_name
from app.shared.web import OnlineError, Web
from tests.online import FakeOnline, fake_online
from tests.shared_library import SharedSound
from tests.test_api import import_folder

KICK, RAIN = SharedSound("kick"), SharedSound("rain", category="FX")


@pytest.fixture
def online(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeOnline]:
    with fake_online(tmp_path / "online") as online:
        online.share([KICK, RAIN])
        monkeypatch.setenv("SAMPLE_LIBRARY_SHARED_ADDRESS", online.manifest)
        monkeypatch.setenv("SAMPLE_LIBRARY_ORIGINALS_DIR", str(tmp_path / "Music"))
        yield online


@pytest.fixture
def client(online: FakeOnline, client: TestClient) -> TestClient:
    """The usual client, but one that finds the shared library on this computer."""
    return client


def wait_for(client: TestClient, state: str) -> dict[str, Any]:
    deadline = time.monotonic() + 10
    while True:
        status: dict[str, Any] = client.get("/api/shared-library").json()
        if status["state"] == state:
            return status
        assert time.monotonic() < deadline, status
        time.sleep(0.02)


def sounds(client: TestClient) -> dict[str, dict[str, Any]]:
    return {item["filename"]: item for item in client.get("/api/samples").json()["items"]}


@pytest.fixture
def kick(client: TestClient) -> int:
    client.put("/api/shared-library")
    wait_for(client, "on")
    id: int = sounds(client)["kick.wav"]["id"]
    return id


def test_it_is_off_until_the_user_turns_it_on(client: TestClient, online: FakeOnline) -> None:
    assert client.get("/api/shared-library").json()["state"] == "off"
    assert online.requests == []

    client.put("/api/shared-library")
    assert wait_for(client, "on")["sounds"] == 2
    assert sounds(client).keys() == {"kick.wav", "rain.wav"}

    client.delete("/api/shared-library")
    assert wait_for(client, "off")["sounds"] == 0
    assert sounds(client) == {}


def test_a_preview_is_downloaded_once(client: TestClient, kick: int, online: FakeOnline) -> None:
    online.requests.clear()
    for _ in range(2):
        response = client.get(f"/api/samples/{kick}/audio")
        assert response.headers["content-type"] == "audio/ogg"
        assert response.content == KICK.preview
        assert soundfile.info(BytesIO(response.content)).frames == 4410
    assert client.get(f"/api/samples/{kick}/waveform").content == bytes([9, 200])
    assert online.requests == ["/ask/previews.pack", "/files/previews.pack"]


def test_the_address_of_a_pack_is_remembered(
    client: TestClient, kick: int, online: FakeOnline
) -> None:
    client.get(f"/api/samples/{kick}/audio")
    online.requests.clear()
    assert client.get(f"/api/samples/{kick + 1}/audio").content == RAIN.preview
    assert online.requests == ["/files/previews.pack"]


def test_the_original_is_saved_next_to_the_users_other_music(
    client: TestClient, kick: int, tmp_path: Path, online: FakeOnline
) -> None:
    other = tmp_path / "Music" / "Klank" / "kick.wav"
    other.parent.mkdir(parents=True)
    other.write_bytes(b"something else")

    sound = client.post(f"/api/samples/{kick}/original").json()

    assert (sound["filepath"], sound["is_online"]) == (str(other.with_name("kick (2).wav")), False)
    assert Path(sound["filepath"]).read_bytes() == KICK.audio
    assert other.read_bytes() == b"something else"
    online.is_down = True
    assert client.post(f"/api/samples/{kick}/original").json() == sound
    assert client.get(f"/api/samples/{kick}/audio").content == KICK.audio
    # It stays when the shared library is turned off.
    client.delete("/api/shared-library")
    wait_for(client, "off")
    assert sounds(client).keys() == {"kick.wav"}


def test_an_original_that_was_deleted_is_downloaded_again(client: TestClient, kick: int) -> None:
    path = Path(client.post(f"/api/samples/{kick}/original").json()["filepath"])
    path.unlink()
    assert client.get(f"/api/samples/{kick}/audio").content == KICK.preview
    assert client.post(f"/api/samples/{kick}/original").json()["filepath"] == str(path)
    assert path.read_bytes() == KICK.audio


def test_a_damaged_original_is_not_saved(
    client: TestClient, kick: int, online: FakeOnline, tmp_path: Path
) -> None:
    pack = online.folder / "originals.pack"
    pack.write_bytes(bytes(pack.stat().st_size))
    response = client.post(f"/api/samples/{kick}/original")
    assert (response.status_code, response.json()["detail"]) == (
        502,
        "The sound did not arrive intact. Try again.",
    )
    assert not (tmp_path / "Music").exists()


def test_problems_with_the_connection_are_explained(
    client: TestClient, online: FakeOnline, kick: int
) -> None:
    online.is_down = True
    for response in (
        client.get(f"/api/samples/{kick}/audio"),
        client.post(f"/api/samples/{kick}/original"),
    ):
        assert response.status_code == 502
        assert "Error 503" in response.json()["detail"]


def test_turning_it_on_can_be_tried_again(client: TestClient, online: FakeOnline) -> None:
    online.is_down = True
    client.put("/api/shared-library")
    assert "Error 503" in wait_for(client, "failed")["error"]
    online.is_down = False
    client.put("/api/shared-library")
    wait_for(client, "on")


def test_a_library_that_is_not_online_yet_is_explained(
    client: TestClient, online: FakeOnline
) -> None:
    (online.folder / "library.json").unlink()
    client.put("/api/shared-library")
    assert wait_for(client, "failed")["error"] == (
        "Klank’s free library is not online right now. Try again later."
    )


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"format": 2}, "newer version of Klank"),
        ({"list_sha256": "0" * 64}, "did not arrive intact"),
        ({"list": None}, "something unexpected"),
        ({"downloads": "file:///etc/"}, "not safe"),
    ],
)
def test_a_wrong_list_is_not_added(
    client: TestClient, online: FakeOnline, changes: dict[str, object], message: str
) -> None:
    online.share([KICK], **changes)
    client.put("/api/shared-library")
    assert message in wait_for(client, "failed")["error"]
    assert sounds(client) == {}


def test_the_next_start_gets_the_newest_list(
    client: TestClient, kick: int, online: FakeOnline
) -> None:
    online.share([KICK, SharedSound("new")])
    with TestClient(app, base_url="http://127.0.0.1") as next_start:
        deadline = time.monotonic() + 10
        while sounds(next_start).keys() != {"kick.wav", "new.wav"}:
            assert next_start.get("/api/shared-library").json()["state"] == "on"
            assert time.monotonic() < deadline
            time.sleep(0.02)
        online.is_down = True
    # Without internet, the library is still there.
    with TestClient(app, base_url="http://127.0.0.1") as offline_start:
        assert offline_start.get("/api/shared-library").json()["state"] == "on"
        assert sounds(offline_start).keys() == {"kick.wav", "new.wav"}


def test_a_collection_is_copied_with_its_online_sounds(
    client: TestClient, kick: int, tmp_path: Path
) -> None:
    collection = client.post("/api/collections", json={"name": "Track"}).json()["id"]
    client.put(f"/api/collections/{collection}/samples/{kick}")
    client.put(f"/api/collections/{collection}/samples/{kick + 1}")
    request = {"collection_id": collection, "folder": str(tmp_path / "FL")}
    report = client.post("/api/fl-studio/copies", json=request).json()
    assert (report["copied"], report["failed"]) == (2, [])


def test_only_the_newest_previews_are_kept(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.shared.files.PREVIEW_LIMIT_BYTES", 20)
    for age in range(3):
        file = tmp_path / f"{age}.ogg"
        file.write_bytes(bytes(10))
        os.utime(file, (1000 - age, 1000 - age))
    SharedFiles(Web(), tmp_path, tmp_path).remove_oldest_previews()
    assert {file.name for file in tmp_path.iterdir()} == {"0.ogg", "1.ogg"}


@pytest.mark.parametrize(
    ("name", "safe"),
    [
        ("../../evil.wav", "_.._evil.wav"),
        ("C:\\Windows\\a.wav", "C__Windows_a.wav"),
        ("con.wav", "_con.wav"),
        ("..", "sound"),
        ("x" * 300 + ".wav", "x" * 120 + ".wav"),
        ("Kick 1.5 [123].flac", "Kick 1.5 [123].flac"),
    ],
)
def test_names_from_the_internet_stay_in_the_folder(name: str, safe: str) -> None:
    assert safe_name(name) == safe


def test_only_safe_addresses_are_opened() -> None:
    for address in ("http://example.org/a", "file:///etc/passwd", "http://127.0.0.1.example.org/"):
        with pytest.raises(OnlineError, match="not safe"):
            Web().read(address, 10)


def test_it_says_who_made_the_sounds(client: TestClient, kick: int) -> None:
    [maker] = client.get("/api/shared-library/makers").json()
    assert (maker["author"], maker["license_id"], maker["sounds"]) == ("Ann", "CC-BY-4.0", 2)


def test_a_shared_sound_can_be_reported(
    client: TestClient, kick: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    opened: list[str] = []

    def open_browser(address: str) -> bool:
        opened.append(address)
        return True

    monkeypatch.setattr("webbrowser.open", open_browser)
    assert client.post(f"/api/samples/{kick}/report").status_code == 204
    [address] = opened
    fields = parse_qs(urlsplit(address).query)
    assert address.startswith("https://github.com/klank-sounds/sounds/issues/new?")
    assert fields["title"] == ["Report: kick.wav"]
    assert KICK.sha256 in fields["body"][0]

    monkeypatch.setattr("webbrowser.open", lambda _: False)
    assert client.post(f"/api/samples/{kick}/report").status_code == 503


def test_the_users_own_sounds_cannot_be_reported(
    client: TestClient, kick: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Their names are nobody else's business."""
    monkeypatch.setattr("webbrowser.open", lambda _: pytest.fail("opened"))
    client.post(f"/api/samples/{kick}/original")
    client.delete("/api/shared-library")
    wait_for(client, "off")
    assert client.post(f"/api/samples/{kick}/report").status_code == 404


def test_removing_the_folder_with_the_originals_keeps_the_shared_library(
    client: TestClient, kick: int
) -> None:
    original = client.post(f"/api/samples/{kick}/original").json()["filepath"]
    folder = str(Path(original).parent)
    import_folder(client, Path(folder))
    assert client.get("/api/samples", params={"folder": folder}).json()["total"] == 1

    url = f"/api/imports/{client.get('/api/imports').json()[0]['id']}"
    assert client.get(f"{url}/removal").json() == {"sounds": 0, "remembered": 0}
    client.delete(url)

    assert sounds(client).keys() == {"kick.wav", "rain.wav"}
    assert sounds(client)["kick.wav"]["is_online"]
    assert client.get("/api/samples", params={"folder": folder}).json()["total"] == 0
    assert Path(original).exists()


def test_a_kit_can_have_a_sound_before_and_after_its_download(
    client: TestClient, kick: int
) -> None:
    client.patch(f"/api/samples/{kick}", json={"category": "Drums", "sub_category": "Kick"})
    before = client.get("/api/kits/new").json()["pieces"][0]["sample"]
    assert (before["id"], before["is_online"]) == (kick, True)

    client.post(f"/api/samples/{kick}/original")
    after = client.get("/api/kits/new", params={"keep": kick}).json()["pieces"][0]["sample"]
    assert (after["id"], after["is_online"]) == (kick, False)


def test_an_online_loop_is_heard_in_another_key(client: TestClient, kick: int) -> None:
    shifted = client.get(f"/api/samples/{kick}/audio?semitones=3")
    assert shifted.headers["content-type"] == "audio/wav"
    assert soundfile.info(BytesIO(shifted.content)).frames == 4410
    body = {"speed": 1.1, "semitones": 0, "folder": str(Path("/").absolute())}
    assert client.post(f"/api/samples/{kick}/matched", json=body).status_code == 404
