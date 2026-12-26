"""Times the API's requests against a made-up library in a temporary folder."""

import argparse
import math
import os
import sys
import tempfile
import time
from contextlib import closing
from typing import NamedTuple
from urllib.parse import quote

from fastapi.testclient import TestClient

from app.db.database import connect, migrate
from app.main import app
from app.search.words import index_outdated
from app.settings import database_path
from tools.made_up_library import FOLDER, fill

DEFAULT_SAMPLES = 80_000
ROUNDS = 40
PACK = os.path.join(FOLDER, "Pack 7")  # noqa: PTH118
WORDS = ("kick", "sna", "pad dus", "b", "nothing-like-it", "kick&category=Drums")
FILTERS = (
    "category=Drums",
    "sub_category=Kick&sub_category=Snare&license=CC0-1.0",
    "sample_type=loop&bpm_min=85&bpm_max=95",
    "category=Bass&sample_type=loop&key=A%20minor&key=C%20major",
    "tags=badus&tags=lomi&category=FX",
    "project_bpm=92&project_key=A%20minor",
)


class Case(NamedTuple):
    name: str
    limit_ms: int
    urls: list[str]
    """Requests of one kind. Each round sends the next one."""


def cases(sample_count: int) -> list[Case]:
    last_page = max(sample_count - 100, 0)
    return [
        Case("First page", 100, ["/api/samples"]),
        Case("Middle of the list", 100, [f"/api/samples?offset={last_page // 2}"]),
        Case("End of the list", 100, [f"/api/samples?offset={last_page}"]),
        Case(
            "Word search",
            100,
            [f"/api/samples?q={words}" for words in WORDS],
        ),
        Case("Filters", 100, [f"/api/samples?{picked}" for picked in FILTERS]),
        Case("Filters, end of the list", 100, ["/api/samples?category=Drums&offset=25000"]),
        Case("Folder", 100, [f"/api/samples?folder={quote(PACK)}"]),
        Case("List of folders", 300, ["/api/folders", f"/api/folders?path={quote(PACK)}"]),
        Case("Newest first", 100, ["/api/samples?sort=newest"]),
        Case("Sorted by BPM", 100, ["/api/samples?sort=bpm"]),
        Case("Shuffled", 100, ["/api/samples?sort=random&seed=7"]),
        Case("Counts", 300, [f"/api/samples/counts?{picked}" for picked in FILTERS]),
        Case("Counts with words", 300, [f"/api/samples/counts?q={words}" for words in WORDS]),
        Case("Counts, no filters", 300, ["/api/samples/counts"]),
        Case("Tag counts", 300, [f"/api/samples/tag-counts?{picked}" for picked in FILTERS]),
        Case("Tag counts with words", 300, [f"/api/samples/tag-counts?q={w}" for w in WORDS]),
        Case("Similar sounds", 200, ["/api/samples/1/similar", "/api/samples/9/similar"]),
        Case("Similar, with filters", 200, [f"/api/samples/7/similar?{f}" for f in FILTERS]),
        Case("New kit", 300, ["/api/kits/new", "/api/kits/new?project_key=A%20minor"]),
        Case("Tag counts, no filters", 300, ["/api/samples/tag-counts"]),
    ]


def time_case(client: TestClient, case: Case, rounds: int) -> list[float]:
    """Return how long each round took in milliseconds, shortest first."""
    client.get(case.urls[0]).raise_for_status()
    times = []
    for number in range(rounds):
        started = time.perf_counter()
        response = client.get(case.urls[number % len(case.urls)])
        times.append((time.perf_counter() - started) * 1000)
        response.raise_for_status()
    return sorted(times)


def percentile(sorted_times: list[float], percent: int) -> float:
    return sorted_times[math.ceil(len(sorted_times) * percent / 100) - 1]


def run(sample_count: int, rounds: int, online_count: int = 0) -> bool:
    """Print a table of times. Return whether 95% of every kind of request met its limit."""
    with closing(connect(database_path())) as connection:
        migrate(connection)
        fill(connection, sample_count, online_count)
        started = time.perf_counter()
        index_outdated(connection)
        print(f"Indexed the words of every sound in {time.perf_counter() - started:.1f} seconds")

    print(f"{sample_count:,} made-up sounds, {rounds} requests of each kind, in milliseconds\n")
    print(f"{'Request':<26}{'Typical':>9}{'95% under':>11}{'Limit':>7}")
    all_met = True
    with TestClient(app, base_url="http://127.0.0.1") as client:
        for case in cases(sample_count):
            times = time_case(client, case, rounds)
            slowest = percentile(times, 95)
            met = slowest < case.limit_ms
            all_met = all_met and met
            print(
                f"{case.name:<26}{percentile(times, 50):>9.1f}{slowest:>11.1f}{case.limit_ms:>7}"
                f"{'' if met else '  over the limit'}"
            )
    return all_met


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=DEFAULT_SAMPLES)
    parser.add_argument("--online", type=int, default=0, help="how many of them are only online")
    parser.add_argument("--rounds", type=int, default=ROUNDS)
    arguments = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="sample-library-bench-") as folder:
        # Keeps the owner's real library out of it.
        os.environ["SAMPLE_LIBRARY_DATA_DIR"] = folder
        return 0 if run(arguments.samples, arguments.rounds, arguments.online) else 1


if __name__ == "__main__":
    sys.exit(main())
