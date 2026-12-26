"""Collects openly licensed sounds and tags them, for Klank's shared sound library.

Run it again after an interruption and it continues where it stopped.
"""

import argparse
import ctypes
import shutil
import ssl
import sys
import time
import traceback
import urllib.request
import zipfile
import zlib
from pathlib import Path

import certifi

from catalog import Catalog
from download import DownloadError, RemoteFile, fetch
from licenses import allowed_license
from reuse import find_collection, klank_library
from sources import SMALL_SOURCES, SOURCES, Source
from spreadsheet import write_credits
from tagging import BackgroundTagger

GB = 1_000_000_000
SPARE_BYTES = 5 * GB
SETS = {"small": SMALL_SOURCES, "full": SOURCES}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--folder", type=Path, default=Path(__file__).resolve().parent / "Collected Sounds"
    )
    parser.add_argument("--set", choices=SETS, help="which collection to get, without asking")
    parser.add_argument("--only", nargs="+", metavar="SOURCE", help="ids from sources.py")
    parser.add_argument("--no-pause", action="store_true", help="close without waiting for Enter")
    options = parser.parse_args()
    sources = SETS[options.set or _ask_which_set()]
    chosen = [source for source in sources if not options.only or source.id in options.only]

    trust_known_certificates()
    keep_windows_awake()
    try:
        klank = klank_library()
        succeeded = collect_and_tag(find_collection(options.folder, klank), chosen, klank)
    except Exception:
        # Without this, a double-clicked window closes before the error can be read.
        traceback.print_exc()
        succeeded = False
    if not options.no_pause:
        input("\nPress Enter to close this window.")
    return 0 if succeeded else 1


def _ask_which_set() -> str:
    print("Which collection do you want?\n")
    print("  1  Small: about 5 GB, to try out the app")
    print("  2  Full:  about 57 GB, needs 80 GB free and takes several hours\n")
    print("You can get the small one now and the full one later. It keeps what you have.")
    while True:
        answer = input("Type 1 or 2 and press Enter: ").strip()
        if answer in ("1", "2"):
            return "small" if answer == "1" else "full"


def collect_and_tag(root: Path, sources: list[Source], klank: Path | None = None) -> bool:
    tagger = BackgroundTagger(root, klank)
    tagger.start()
    try:
        collected = run(root, sources)
        # Sounds that did arrive get their tags, even when a source has to be tried again.
        tagger.finish()
        return _wait_for_tags(tagger) and collected
    finally:
        tagger.close()


def _wait_for_tags(tagger: BackgroundTagger) -> bool:
    print("\nTagging the sounds that are left.")
    progress = Progress()
    while not tagger.is_done(1):
        status, sounds = tagger.status, tagger.progress()
        if status.downloaded_bytes is not None and status.download_size:
            progress.download("AI model", status.downloaded_bytes, status.download_size)
        else:
            progress.show(f"  tagged {sounds.analyzed:,}, {sounds.waiting:,} to go")
    progress.end()
    sounds = tagger.progress()
    print(f"{sounds.analyzed:,} sounds have tags. {sounds.failed:,} could not be read.")
    if tagger.error or sounds.waiting:
        print(f"The tagging stopped: {tagger.error or 'some sounds are left'}")
        print("Start this program again to continue.")
        return False
    return True


def run(root: Path, sources: list[Source]) -> bool:
    downloads = root / "_downloads"
    downloads.mkdir(parents=True, exist_ok=True)
    print(f"Sounds are saved in: {root}")

    catalog = Catalog(root)
    finished = root / "finished.txt"
    done = finished.read_text(encoding="utf-8").split() if finished.exists() else []
    pending = [source for source in sources if source.id not in done]
    missing = bytes_needed(pending, downloads, catalog) - shutil.disk_usage(root).free
    if missing > 0:
        print(f"\nThis drive needs about {missing / GB:.0f} GB more free space.")
        print("Free some up, or move this program to a drive with more room and start it there.")
        return False

    failed = []
    for source in pending:
        try:
            _collect(source, catalog, downloads / source.id)
            with finished.open("a", encoding="utf-8") as file:
                file.write(f"{source.id}\n")
        except (DownloadError, OSError, EOFError, zipfile.BadZipFile) as error:
            print(f"\n{source.name} stopped: {error}")
            failed.append(source.name)
            continue
        shutil.rmtree(downloads / source.id, ignore_errors=True)

    if not failed:
        shutil.rmtree(downloads, ignore_errors=True)
    saved_credits = _save_credits(catalog)
    files = len({record.filepath for record in catalog.records})
    print(f"\nThe collection has {files:,} sounds.")
    if failed:
        print(f"Not finished: {', '.join(failed)}. Start this program again to continue.")
    return saved_credits and not failed


def bytes_needed(sources: list[Source], downloads: Path, catalog: Catalog) -> int:
    """Return the most extra space needed at once, as archives are deleted after unpacking."""
    kept = peak = 0
    for source in sources:
        folder = downloads / source.id
        present = sum(f.stat().st_size for f in folder.glob("*")) if folder.exists() else 0
        archives = max(source.download_bytes - present, 0)
        new_sounds = max(source.unpacked_bytes - catalog.bytes_in(source.name), 0)
        peak = max(peak, kept + archives + new_sounds)
        kept += new_sounds
    return peak + SPARE_BYTES if sources else 0


def _collect(source: Source, catalog: Catalog, folder: Path) -> None:
    size = source.unpacked_bytes if source.read_from_web else source.download_bytes
    print(f"\n{source.name}: downloading about {size / GB:.1f} GB")
    progress = Progress()
    paths: dict[str, Path | RemoteFile] = {file.name: file for file in source.read_from_web}
    paths |= {file.name: fetch(file, folder, progress.download) for file in source.files}
    progress.end()

    added = duplicates = rejected = damaged = 0
    for sound in source.sounds(paths):
        if sound.key in catalog:
            duplicates += 1
            continue
        license = allowed_license(sound.license_url)
        if license is None:
            rejected += 1
            continue
        try:
            if catalog.add(sound, license):
                added += 1
            else:
                duplicates += 1
        except (zipfile.BadZipFile, zlib.error) as error:
            damaged += 1
            with (catalog.root / "problems.txt").open("a", encoding="utf-8") as log:
                log.write(f"{sound.key}: {error}\n")
        progress.show(f"  saved {added:,} sounds")
    progress.end()
    print(
        f"  {added:,} added, {duplicates:,} already here, "
        f"{rejected:,} skipped for their license, {damaged:,} damaged"
    )


def _save_credits(catalog: Catalog) -> bool:
    try:
        write_credits(catalog.records, catalog.root / "Credits.xlsx")
    except PermissionError:
        print("\nCredits.xlsx is open in another program. Close it and start this again.")
        return False
    return True


class Progress:
    def __init__(self) -> None:
        self._last = 0.0
        self._shown = False

    def download(self, name: str, done: int, total: int) -> None:
        self.show(f"  {name}: {done / GB:.2f} of {total / GB:.2f} GB")

    def show(self, text: str) -> None:
        if time.monotonic() - self._last < 0.5:
            return
        self._last = time.monotonic()
        self._shown = True
        print(f"\r{text:<75}", end="", flush=True)

    def end(self) -> None:
        if self._shown:
            print()
        self._shown = False


def trust_known_certificates() -> None:
    # Windows only adds some certificates after a browser has met them, so bring our own too.
    context = ssl.create_default_context()
    context.load_verify_locations(certifi.where())
    handler = urllib.request.HTTPSHandler(context=context)
    urllib.request.install_opener(urllib.request.build_opener(handler))


def keep_windows_awake() -> None:
    if sys.platform == "win32":
        continuous, system_required = 0x80000000, 0x00000001
        ctypes.windll.kernel32.SetThreadExecutionState(continuous | system_required)


if __name__ == "__main__":
    sys.exit(main())
