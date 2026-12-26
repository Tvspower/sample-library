"""Packs the tagged sounds and puts them on GitHub, for Klank's shared sound library.

Run it again after an interruption and it continues where it stopped.
"""

import argparse
import getpass
import os
import random
import re
import shutil
import sys
import traceback
from contextlib import closing
from pathlib import Path

from app.db.database import connect
from app.db.samples import find_file
from collect import GB, keep_windows_awake, trust_known_certificates
from github import GitHub, PublishError
from packs import PACK_BYTES, make_packs, open_state, save_pack, shareable_sounds
from previews import make_preview
from reuse import find_collection, klank_library
from shared_list import write_list, write_manifest

REPOSITORY = "klank-sounds/sounds"
SOUNDS_TO_COMPARE = 10
RELEASE_TEXT = """\
The sounds of Klank's shared library, packed for the app.

Every sound is CC0, public domain or CC BY. `Credits.xlsx` names the author, source and license of
each one. Its `list.db.gz` says where each sound lies in the packs. The previews were converted to
Ogg Vorbis. The originals are unchanged.
"""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--folder", type=Path, default=Path(__file__).resolve().parent / "Collected Sounds"
    )
    parser.add_argument("--repository", default=REPOSITORY, help="where the sounds go")
    options = parser.parse_args()
    trust_known_certificates()
    keep_windows_awake()
    try:
        succeeded = _run(find_collection(options.folder, klank_library()), options.repository)
    except PublishError as error:
        print(f"\n{error}\nStart this program again to continue.")
        succeeded = False
    except Exception:
        # Without this, a double-clicked window closes before the error can be read.
        traceback.print_exc()
        succeeded = False
    input("\nPress Enter to close this window.")
    return 0 if succeeded else 1


def _run(folder: Path, repository: str) -> bool:
    if not (folder / "_tagging" / "library.db").exists():
        print("There are no tagged sounds yet. Start Sound Collector first.")
        return False
    print(f"Sounds: {folder}\n")
    print("What do you want to do?\n")
    print(f"  1  Compare {SOUNDS_TO_COMPARE} previews with their originals")
    print("  2  Upload the library to GitHub\n")
    if _ask("Type 1 or 2 and press Enter: ", r"[12]") == "1":
        target = compare(folder)
        print(f"\nListen to the pairs in: {target}")
        return True
    print(f"\nThe sounds go to https://github.com/{repository}")
    # Typed in each time, so that it is never saved in a file. It stays hidden on the screen.
    key = os.environ.get("SOUNDS_GITHUB_KEY") or getpass.getpass("GitHub key (stays hidden): ")
    publish(folder, GitHub(repository, key.strip()), PACK_BYTES)
    return True


def _ask(question: str, pattern: str) -> str:
    while not re.fullmatch(pattern, answer := input(question).strip()):
        pass
    return answer


def compare(folder: Path) -> Path:
    """Put some previews next to their originals, to hear whether they are good enough."""
    target = folder.parent / "Previews to compare"
    target.mkdir(exist_ok=True)
    with closing(connect(folder / "_tagging" / "library.db")) as library:
        ids = list(shareable_sounds(library))
        for id in random.sample(ids, min(SOUNDS_TO_COMPARE, len(ids))):
            if found := find_file(library, id):
                path, _ = found
                shutil.copyfile(path, target / f"{path.stem} - original{path.suffix}")
                (target / f"{path.stem} - preview.ogg").write_bytes(make_preview(path))
    return target


def publish(folder: Path, github: GitHub, pack_bytes: int) -> None:
    library_path = folder / "_tagging" / "library.db"
    # Another repository starts from nothing, so each has its own memory of what is online.
    work = folder.parent / "_publishing" / github.repository
    state_path = work / "state.db"
    if shutil.disk_usage(folder).free < 2 * pack_bytes:
        raise PublishError(f"This drive needs {2 * pack_bytes / GB:.0f} GB of free space.")
    with closing(connect(library_path)) as library, closing(open_state(state_path)) as state:
        sounds = shareable_sounds(library)
        if not sounds:
            raise PublishError("None of the tagged sounds can be shared.")
        release = github.open_draft(RELEASE_TEXT)
        print(f"Uploading {len(sounds):,} sounds to {github.repository}, as {release.tag}")
        for pack in make_packs(library, state, work / "packs", pack_bytes):
            github.upload(release, pack.originals)
            github.upload(release, pack.previews)
            save_pack(state, pack, release.tag)
        names = state.execute(
            "SELECT printf('originals-%04d.pack', number) FROM packs WHERE release = ?",
            (release.tag,),
        )
        if any(name not in release.files for (name,) in names):
            raise PublishError(f"Files were removed from GitHub. Delete {work} to start over.")
        list_file = write_list(library_path, state_path, set(sounds), work)
    github.upload(release, folder / "Credits.xlsx")
    github.upload(release, list_file)
    github.upload(release, write_manifest(list_file, github.repository, release.tag))
    github.publish(release)
    print(f"\nFinished: https://github.com/{github.repository}/releases/tag/{release.tag}")


if __name__ == "__main__":
    sys.exit(main())
