"""Lists the packages that only the tagger needs, so that the Windows app can download them later.

python -m tools.list_tagger_packages <app requirements> <requirements with tagger> <output>
"""

import json
import re
import sys
import tomllib
from pathlib import Path

from packaging.requirements import Requirement
from packaging.tags import Tag, compatible_tags, cpython_tags
from packaging.utils import canonicalize_name, parse_wheel_filename

LOCKFILE = Path(__file__).parents[1] / "uv.lock"
PYTHON = (3, 13)
WINDOWS = {
    "sys_platform": "win32",
    "platform_system": "Windows",
    "os_name": "nt",
    "platform_machine": "AMD64",
    "python_version": "3.13",
    "python_full_version": "3.13.11",
}


def windows_packages(requirements: str) -> set[str]:
    """The names in a requirements file without hashes, as uv exports it."""
    lines = re.sub(r"\s+#.*|^#.*", "", requirements, flags=re.MULTILINE).splitlines()
    found = [Requirement(line) for line in lines if line.strip()]
    return {
        canonicalize_name(requirement.name)
        for requirement in found
        if not requirement.marker or requirement.marker.evaluate(WINDOWS)
    }


def wheels(names: set[str], lockfile: str) -> list[dict[str, str | int]]:
    """The fastest wheel of each package for the Python that the app brings along."""
    tags = [
        *cpython_tags(PYTHON, platforms=["win_amd64"]),
        *compatible_tags(PYTHON, "cp313", ["win_amd64"]),
    ]
    order = {tag: position for position, tag in enumerate(tags)}
    found = []
    for package in tomllib.loads(lockfile)["package"]:
        if package["name"] not in names:
            continue
        fitting = [
            (_position(wheel["url"], order), wheel)
            for wheel in package.get("wheels", ())
            if _position(wheel["url"], order) < len(order)
        ]
        if not fitting:
            raise ValueError(f"{package['name']} has no wheel for Windows")
        _, best = min(fitting, key=lambda wheel: wheel[0])
        found.append(
            {
                "name": _filename(best["url"]),
                "url": best["url"],
                "size": best["size"],
                "sha256": best["hash"].removeprefix("sha256:"),
            }
        )
    return found


def _filename(url: str) -> str:
    return url.rpartition("/")[2]


def _position(url: str, order: dict[Tag, int]) -> int:
    _, _, _, tags = parse_wheel_filename(_filename(url))
    return min((order.get(tag, len(order)) for tag in tags), default=len(order))


if __name__ == "__main__":
    app, with_tagger = (Path(path).read_text(encoding="utf-8") for path in sys.argv[1:3])
    packages = wheels(
        windows_packages(with_tagger) - windows_packages(app), LOCKFILE.read_text(encoding="utf-8")
    )
    Path(sys.argv[3]).write_text(json.dumps(packages, indent=2), encoding="utf-8")
    print(f"{len(packages)} packages, {sum(int(p['size']) for p in packages) / 1e6:.0f} MB")
