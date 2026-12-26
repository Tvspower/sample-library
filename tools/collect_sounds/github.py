"""Uploads files to a draft release on GitHub, and publishes it once everything is there."""

import hashlib
import io
import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from http.client import HTTPException
from pathlib import Path
from typing import Any
from urllib.parse import quote

from collect import GB, Progress
from download import RETRY_WAITS

API = "https://api.github.com"
UPLOADS = "https://uploads.github.com"
TAG_START = "library-"


class PublishError(Exception):
    """Something the person has to solve. The message says what."""


@dataclass
class Release:
    id: int
    tag: str
    files: dict[str, dict[str, Any]] = field(default_factory=dict)


class GitHub:
    def __init__(self, repository: str, key: str, api: str = API, uploads: str = UPLOADS) -> None:
        self.repository = repository
        self._key = key
        self._api = f"{api}/repos/{repository}/releases"
        self._uploads = f"{uploads}/repos/{repository}/releases"

    def open_draft(self, text: str) -> Release:
        """Continue the unfinished release, or start the next one."""
        releases = self._pages(self._api)
        for release in releases:
            if release["draft"] and release["tag_name"].startswith(TAG_START):
                files = self._pages(f"{self._api}/{release['id']}/assets")
                return Release(
                    release["id"], release["tag_name"], {file["name"]: file for file in files}
                )
        numbers = [
            int(release["tag_name"].removeprefix(TAG_START))
            for release in releases
            if release["tag_name"].removeprefix(TAG_START).isdecimal()
        ]
        tag = f"{TAG_START}{max(numbers, default=0) + 1}"
        created = self._send(
            "POST", self._api, {"tag_name": tag, "name": tag, "body": text, "draft": True}
        )
        return Release(created["id"], tag)

    def upload(self, release: Release, path: Path) -> None:
        with path.open("rb") as file:
            digest = f"sha256:{hashlib.file_digest(file, 'sha256').hexdigest()}"
        if found := release.files.get(path.name):
            if found["state"] == "uploaded" and found.get("digest") == digest:
                return
            # An interrupted upload leaves a broken file that keeps its name taken.
            self._send("DELETE", f"{self._api}/assets/{found['id']}")
        for wait in (*RETRY_WAITS, None):
            try:
                sent = self._send_file(release, path)
                break
            except (OSError, HTTPException) as error:
                if wait is None or isinstance(error, urllib.error.HTTPError) and error.code < 500:
                    raise PublishError(f"{path.name} was not uploaded: {_reason(error)}") from error
            time.sleep(wait)
            self._remove_leftover(release, path.name)
        if sent.get("digest", digest) != digest:
            self._send("DELETE", f"{self._api}/assets/{sent['id']}")
            raise PublishError(f"{path.name} did not arrive intact.")
        release.files[path.name] = sent

    def publish(self, release: Release) -> None:
        self._send("PATCH", f"{self._api}/{release.id}", {"draft": False, "make_latest": "true"})

    def _remove_leftover(self, release: Release, name: str) -> None:
        for file in self._pages(f"{self._api}/{release.id}/assets"):
            if file["name"] == name:
                self._send("DELETE", f"{self._api}/assets/{file['id']}")

    def _pages(self, url: str) -> list[dict[str, Any]]:
        found: list[dict[str, Any]] = []
        page = 1
        while batch := self._send("GET", f"{url}?per_page=100&page={page}"):
            found += batch
            page += 1
        return found

    def _send_file(self, release: Release, path: Path) -> dict[str, Any]:
        with _ShownFile(path) as file:
            request = urllib.request.Request(  # noqa: S310 - always one of the addresses above
                f"{self._uploads}/{release.id}/assets?name={quote(path.name)}",
                data=file,
                headers={
                    **self._headers(),
                    "Content-Type": "application/octet-stream",
                    "Content-Length": str(path.stat().st_size),
                },
                method="POST",
            )
            with urllib.request.urlopen(request, timeout=300) as response:  # noqa: S310
                sent: dict[str, Any] = json.load(response)
        return sent

    def _send(self, method: str, url: str, content: dict[str, Any] | None = None) -> Any:  # noqa: ANN401
        data = json.dumps(content).encode() if content is not None else None
        request = urllib.request.Request(  # noqa: S310 - always one of the addresses above
            url, data=data, headers=self._headers(), method=method
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310
                return json.loads(response.read() or b"null")
        except (OSError, HTTPException) as error:
            raise PublishError(f"GitHub did not accept a step: {_reason(error)}") from error

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._key}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "sound-collector",
        }


class _ShownFile(io.FileIO):
    """Shows how much of the file has been sent."""

    def __init__(self, path: Path) -> None:
        super().__init__(path)
        self._name = path.name
        self._size = path.stat().st_size
        self._progress = Progress()

    def read(self, size: int | None = -1, /) -> bytes:
        data = super().read(size) or b""
        self._progress.show(
            f"  {self._name}: {self.tell() / GB:.2f} of {self._size / GB:.2f} GB sent"
        )
        return data

    def close(self) -> None:
        if not self.closed:
            self._progress.end()
        super().close()


def _reason(error: Exception) -> str:
    if not isinstance(error, urllib.error.HTTPError):
        return str(error)
    if error.code == 401:
        return "the key is wrong or has expired."
    if error.code == 404:
        return "the name of the repository is wrong, or the key does not work for it."
    answer = error.read().decode(errors="replace")
    if "Repository is empty" in answer:
        return "the repository is empty. Add a README to it on GitHub first."
    return f"{error} {answer[:300]}"
