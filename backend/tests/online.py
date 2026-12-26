"""Imitates GitHub's release files, with its redirects and byte ranges.

`python -m tests.online FOLDER` shares some made-up sounds until its input closes, and first prints
the address for SAMPLE_LIBRARY_SHARED_ADDRESS.
"""

import gzip
import hashlib
import json
import re
import sys
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from tests.shared_library import SharedSound, write_list


class FakeOnline:
    def __init__(self, folder: Path, address: str) -> None:
        self.folder = folder
        self.address = address
        self.requests: list[str] = []
        self.is_down = False
        self.seconds_per_original = 0.0

    @property
    def manifest(self) -> str:
        return f"{self.address}/ask/library.json"

    def share(self, sounds: list[SharedSound], **changes: object) -> None:
        plain = write_list(self.folder / "list.db", sounds)
        content = gzip.compress(plain.read_bytes())
        (self.folder / "list.db.gz").write_bytes(content)
        manifest = {
            "format": 1,
            "created_at": "2026-12-25T00:00:00+00:00",
            "downloads": f"{self.address}/ask/",
            "list": "list.db.gz",
            "list_size": len(content),
            "list_sha256": hashlib.sha256(content).hexdigest(),
        }
        (self.folder / "library.json").write_text(json.dumps(manifest | changes))


@contextmanager
def fake_online(folder: Path) -> Iterator[FakeOnline]:
    folder.mkdir()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def do_GET(self) -> None:  # noqa: N802
            online.requests.append(self.path)
            _, step, name = self.path.split("/")
            file = folder / name
            if online.is_down or not file.exists():
                self._answer(503 if online.is_down else 404)
            elif step == "ask":
                self._answer(302, location=f"/files/{name}")
            elif asked := re.fullmatch(r"bytes=(\d+)-(\d+)", self.headers.get("Range", "")):
                first, last = int(asked[1]), int(asked[2])
                if name == "originals.pack":
                    time.sleep(online.seconds_per_original)
                self._answer(206, file.read_bytes()[first : last + 1])
            else:
                self._answer(200, file.read_bytes())

        def _answer(self, status: int, content: bytes = b"", location: str = "") -> None:
            self.send_response(status)
            if location:
                self.send_header("Location", location)
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)

        def log_message(self, format: str, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    online = FakeOnline(folder, f"http://127.0.0.1:{server.server_port}")
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield online
    server.shutdown()
    server.server_close()


if __name__ == "__main__":
    with fake_online(Path(sys.argv[1])) as shared:
        shared.share(
            [
                SharedSound("Online kick", tags=("kick", "punchy"), sub_category="Kick"),
                SharedSound("Online rain", "FX", "Bo", ("rain", "weather")),
                SharedSound("Online pad", "Synth", "Cy", ("warm", "soft"), (100, 60)),
                SharedSound("Online sub", "Bass", "Di", ("deep",)),
            ]
        )
        # About as long as a real download takes.
        shared.seconds_per_original = 0.4
        print(shared.manifest, flush=True)
        sys.stdin.read()
