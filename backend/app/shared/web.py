"""Reads files of Klank's shared library from the internet, whole or in part."""

import logging
import threading
import time
from collections.abc import Iterator
from http import HTTPStatus
from urllib.parse import urljoin, urlsplit

import urllib3

from app.certificates import trusted_certificates

TIMEOUT = urllib3.Timeout(connect=10, read=20)
CHUNK_BYTES = 1 << 18
# GitHub sends every request on to an address that works for about an hour.
KEEP_ADDRESS_SECONDS = 1800
MOST_REDIRECTS = 3

logger = logging.getLogger(__name__)


class OnlineError(Exception):
    """A file of the shared library could not be read. The message is meant for the user."""


class Web:
    """Keeps its connections open, because making a new one takes longer than a preview."""

    def __init__(self) -> None:
        self._pool = urllib3.PoolManager(
            maxsize=8,
            ssl_context=trusted_certificates(),
            timeout=TIMEOUT,
            retries=urllib3.Retry(2, redirect=0),
        )
        self._lock = threading.Lock()
        self._addresses: dict[str, tuple[str, float]] = {}

    def read(self, url: str, most_bytes: int) -> bytes:
        content = b""
        for chunk in self.stream(url):
            content += chunk
            if len(content) > most_bytes:
                raise OnlineError("Klank’s free library sent something unexpected.")
        return content

    def stream(self, url: str) -> Iterator[bytes]:
        response = self._open(url, {})
        try:
            yield from response.stream(CHUNK_BYTES)
        except urllib3.exceptions.HTTPError as error:
            raise _not_reached() from error
        finally:
            response.release_conn()

    def read_part(self, url: str, start: int, size: int) -> bytes:
        response = self._open(url, {"Range": f"bytes={start}-{start + size - 1}"})
        try:
            if response.status != HTTPStatus.PARTIAL_CONTENT:
                # The whole file is up to 2 GB, so it must not be read by accident.
                response.close()
                raise OnlineError("Klank’s free library cannot send a single sound right now.")
            content = response.read()
        except urllib3.exceptions.HTTPError as error:
            raise _not_reached() from error
        finally:
            response.release_conn()
        if len(content) != size:
            raise OnlineError("The sound did not arrive completely. Try again.")
        return content

    def _open(self, url: str, headers: dict[str, str]) -> urllib3.BaseHTTPResponse:
        known = self._known_address(url)
        if known:
            response = self._request(known, headers)
            if response.status < HTTPStatus.MULTIPLE_CHOICES:
                return response
            # It stopped working early, so ask for a new one.
            response.close()
        address = url
        for _ in range(MOST_REDIRECTS + 1):
            response = self._request(address, headers)
            location = response.get_redirect_location()
            if not location:
                break
            response.drain_conn()
            response.release_conn()
            address = urljoin(address, location)
        if response.status >= HTTPStatus.MULTIPLE_CHOICES:
            response.close()
            logger.warning("%s answered with error %s", url, response.status)
            raise _refused(response.status)
        with self._lock:
            self._addresses[url] = (address, time.monotonic() + KEEP_ADDRESS_SECONDS)
        return response

    def _known_address(self, url: str) -> str | None:
        with self._lock:
            address, until = self._addresses.get(url, ("", 0.0))
        return address if time.monotonic() < until else None

    def _request(self, url: str, headers: dict[str, str]) -> urllib3.BaseHTTPResponse:
        parts = urlsplit(url)
        # Tests and trials use a server on this computer.
        if parts.scheme != "https" and (parts.scheme, parts.hostname) != ("http", "127.0.0.1"):
            raise OnlineError("Klank’s free library has an address that is not safe.")
        try:
            return self._pool.request(
                "GET", url, headers=headers, redirect=False, preload_content=False
            )
        except urllib3.exceptions.HTTPError as error:
            raise _not_reached() from error


def _refused(status: int) -> OnlineError:
    # GitHub also says "not found" about a private repository and one without a release.
    if status == HTTPStatus.NOT_FOUND:
        return OnlineError("Klank’s free library is not online right now. Try again later.")
    return OnlineError(
        f"Klank’s free library has a problem right now. Try again later. (Error {status})"
    )


def _not_reached() -> OnlineError:
    return OnlineError("Klank’s free library could not be reached. Are you online?")
