import sqlite3
from typing import Any, get_args
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient

from app.db.samples import search_samples
from app.search.filters import Filters, KeyMode, KeyRoot
from tests.library import add_sound


@pytest.fixture
def sounds(library: sqlite3.Connection) -> None:
    add_sound(
        library,
        "kick",
        category="Drums",
        sub_category="Kick",
        sample_type="one_shot",
        tags=("dusty", "short"),
        licenses=("CC0-1.0",),
    )
    add_sound(
        library,
        "beat",
        category="Drums",
        sub_category="Full Loop",
        sample_type="loop",
        bpm=92,
        tags=("dusty",),
        licenses=("CC0-1.0", "CC-BY-4.0"),
    )
    add_sound(
        library,
        "bassline",
        category="Bass",
        sub_category="Synth Bass",
        sample_type="loop",
        bpm=140,
        key_root="A",
        key_mode="minor",
    )
    add_sound(library, "plain")


def found_page(client: TestClient, query: str) -> list[str]:
    return [item["filename"] for item in client.get(f"/api/samples?{query}").json()["items"]]


def found(client: TestClient, query: str) -> list[str]:
    page = client.get(f"/api/samples?{query}").json()
    names = [item["filename"] for item in page["items"]]
    assert page["total"] == len(names)
    return names


@pytest.mark.usefixtures("sounds")
@pytest.mark.parametrize(
    ("query", "names"),
    [
        ("", ["bassline", "beat", "kick", "plain"]),
        ("category=Drums", ["beat", "kick"]),
        ("category=Drums&category=Bass", ["bassline", "beat", "kick"]),
        ("category=Drums&sample_type=loop", ["beat"]),
        ("sub_category=Kick&sub_category=Synth Bass", ["bassline", "kick"]),
        ("sample_type=unknown", ["plain"]),
        ("untagged=true", ["plain"]),
        ("untagged=true&sample_type=loop", []),
        ("bpm_min=92", ["bassline", "beat"]),
        ("bpm_min=90&bpm_max=100", ["beat"]),
        ("bpm_max=500", ["bassline", "beat"]),
        ("key=A minor", ["bassline"]),
        ("key=A major", []),
        ("tags=dusty", ["beat", "kick"]),
        ("tags=DUSTY&tags=short", ["beat", "kick"]),
        ("license=CC-BY-4.0", ["beat"]),
        ("license=unknown", ["bassline", "plain"]),
        ("license=unknown&license=CC-BY-4.0", ["bassline", "beat", "plain"]),
        ("q=b&sample_type=loop&category=Bass", ["bassline"]),
    ],
)
def test_filters(client: TestClient, query: str, names: list[str]) -> None:
    assert found(client, query) == names


@pytest.mark.parametrize(
    "query",
    ["key=H minor", "key=A", "bpm_min=0", "bpm_max=fast", "sample_type=riff", "limit=0"],
)
def test_wrong_values_are_refused(client: TestClient, query: str) -> None:
    for address in ("", "/counts", "/tag-counts"):
        if query != "limit=0" or not address:
            assert client.get(f"/api/samples{address}?{query}").status_code == 422


def test_corrections_win_over_the_analysis(client: TestClient, library: sqlite3.Connection) -> None:
    add_sound(
        library,
        "organ",
        category="Brass/Wind",
        sample_type="loop",
        bpm=120,
        corrections={"category": "Keys", "bpm": None},
    )
    add_sound(library, "not analyzed", corrections={"category": "Keys", "bpm": "87.5"})

    assert found(client, "category=Keys") == ["not analyzed", "organ"]
    assert found(client, "category=Brass/Wind") == []
    assert found(client, "bpm_min=1") == ["not analyzed"]
    loose, organ = client.get("/api/samples").json()["items"]
    assert (organ["category"], organ["bpm"], organ["sample_type"]) == ("Keys", None, "loop")
    assert (loose["category"], loose["bpm"], loose["sample_type"]) == ("Keys", 87.5, "unknown")


def test_untagged_follows_the_corrections(client: TestClient, library: sqlite3.Connection) -> None:
    add_sound(library, "corrected", corrections={"category": "Keys"})
    add_sound(library, "cleared", category="Drums", corrections={"category": None})
    add_sound(library, "unsure", sample_type="loop")

    assert found(client, "untagged=true") == ["cleared", "unsure"]
    counts = client.get("/api/samples/counts?untagged=true").json()
    assert counts["untagged"] == 2
    assert counted(counts["category"]) == {"Keys": 1}
    assert counted(counts["sample_type"]) == {"loop": 1, "unknown": 1}


@pytest.mark.parametrize("status", ["pending", "analyzed", "failed"])
def test_sounds_say_how_far_their_analysis_is(
    client: TestClient, library: sqlite3.Connection, status: str
) -> None:
    sample_id = add_sound(library, "sound")
    with library:
        library.execute("UPDATE samples SET status = ? WHERE id = ?", (status, sample_id))

    assert client.get("/api/samples").json()["items"][0]["analysis_status"] == status
    assert client.get(f"/api/samples/{sample_id}").json()["analysis_status"] == status


def counted(options: list[dict[str, Any]]) -> dict[str, int]:
    return {option["value"]: option["count"] for option in options}


@pytest.mark.usefixtures("sounds")
def test_counts_ignore_their_own_filter(client: TestClient) -> None:
    counts = client.get("/api/samples/counts?category=Drums&sample_type=loop").json()

    assert counted(counts["category"]) == {"Bass": 1, "Drums": 1}
    assert counted(counts["category"][1]["sub_categories"]) == {"Full Loop": 1}
    assert counted(counts["sample_type"]) == {"loop": 1, "one_shot": 1}
    assert counts["key"] == []
    assert counted(counts["license"]) == {"CC-BY-4.0": 1, "CC0-1.0": 1}


@pytest.mark.usefixtures("sounds")
def test_counts_without_filters(client: TestClient) -> None:
    counts = client.get("/api/samples/counts").json()

    assert counted(counts["category"]) == {"Bass": 1, "Drums": 2}
    assert counted(counts["sample_type"]) == {"loop": 2, "one_shot": 1, "unknown": 1}
    assert counted(counts["key"]) == {"A minor": 1}
    assert counted(counts["license"]) == {"CC-BY-4.0": 1, "CC0-1.0": 2, "unknown": 2}


@pytest.mark.usefixtures("sounds")
def test_tag_counts_count_each_sound_once(client: TestClient) -> None:
    everything = client.get("/api/samples/tag-counts").json()
    loops = client.get("/api/samples/tag-counts?sample_type=loop&tags=short").json()

    assert everything == [{"value": "dusty", "count": 2}, {"value": "short", "count": 1}]
    assert loops == [{"value": "dusty", "count": 1}]


def test_the_unfiltered_list_is_not_sorted_each_time(library: sqlite3.Connection) -> None:
    statements: list[str] = []
    library.set_trace_callback(statements.append)
    search_samples(library, Filters(), limit=100, offset=0)
    library.set_trace_callback(None)

    plan = [row["detail"] for row in library.execute(f"EXPLAIN QUERY PLAN {statements[0]}")]
    assert not any("TEMP B-TREE" in step for step in plan)


def test_loops_fit_a_project_with_little_stretching(
    client: TestClient, library: sqlite3.Connection
) -> None:
    for bpm in (82, 83, 101, 102, 46, 184, 130):
        add_sound(library, f"loop {bpm}.wav", sample_type="loop", bpm=bpm)
    add_sound(library, "loop without bpm.wav", sample_type="loop")
    add_sound(library, "kick.wav", sample_type="one_shot")
    add_sound(library, "hit 130.wav", sample_type="one_shot", bpm=130)
    add_sound(library, "not analyzed.wav")
    add_sound(library, "corrected.wav", sample_type="loop", bpm=130, corrections={"bpm": "92"})

    assert set(found(client, "project_bpm=92")) == {
        "loop 83.wav",
        "loop 101.wav",
        "loop 46.wav",
        "loop 184.wav",
        "kick.wav",
        "hit 130.wav",
        "not analyzed.wav",
        "corrected.wav",
    }


@pytest.mark.parametrize(
    ("project_key", "fitting"),
    [
        ("A minor", {"A minor", "C major", "E minor", "G major", "D minor", "F major"}),
        ("B major", {"B major", "G# minor", "F# major", "D# minor", "E major", "C# minor"}),
    ],
)
def test_sounds_in_related_keys_fit_a_project(
    client: TestClient, library: sqlite3.Connection, project_key: str, fitting: set[str]
) -> None:
    for root in get_args(KeyRoot):
        for mode in get_args(KeyMode):
            add_sound(library, f"{root} {mode}", key_root=root, key_mode=mode)
    add_sound(library, "no key")

    fits = found(client, f"project_key={quote(project_key)}&limit=50")

    assert set(fits) == fitting | {"no key"}


def test_a_project_needs_a_real_tempo_and_key(client: TestClient) -> None:
    assert client.get("/api/samples?project_bpm=0").status_code == 422
    assert client.get("/api/samples?project_key=H%20minor").status_code == 422


def test_sorts_by_when_sounds_were_added(client: TestClient, library: sqlite3.Connection) -> None:
    for name in ("b", "c", "a"):
        add_sound(library, name)

    assert found(client, "") == ["a", "b", "c"]
    assert found(client, "sort=newest") == ["a", "c", "b"]


def test_sounds_without_a_category_come_last(
    client: TestClient, library: sqlite3.Connection
) -> None:
    add_sound(library, "#1 bag", sample_type="loop")
    add_sound(library, "b kick", category="Drums", sample_type="loop")
    add_sound(library, "a not a kick", category="Drums", corrections={"category": None})
    add_sound(library, "c corrected", corrections={"category": "FX"})

    assert found(client, "") == ["b kick", "c corrected", "#1 bag", "a not a kick"]
    assert found(client, "sample_type=loop") == ["b kick", "#1 bag"]
    assert found(client, "untagged=true") == ["#1 bag", "a not a kick"]
    # Pages fit together.
    assert found_page(client, "limit=2&offset=1") == ["c corrected", "#1 bag"]


def test_sorts_by_corrected_bpm_with_unknown_ones_last(
    client: TestClient, library: sqlite3.Connection
) -> None:
    add_sound(library, "unknown")
    add_sound(library, "fast", bpm=140)
    add_sound(library, "corrected", bpm=150, corrections={"bpm": "75"})
    add_sound(library, "medium", bpm=92)
    add_sound(library, "not a tempo", bpm=60, corrections={"bpm": None})

    assert found(client, "sort=bpm") == ["corrected", "medium", "fast", "unknown", "not a tempo"]
    assert found(client, "sort=bpm&bpm_min=80") == ["medium", "fast"]


def test_a_shuffled_list_keeps_its_order_for_one_seed(
    client: TestClient, library: sqlite3.Connection
) -> None:
    names = [f"{number:03}" for number in range(60)]
    for name in names:
        add_sound(library, name)
    first = found(client, "sort=random&seed=1")

    assert sorted(first) == names != first
    assert found(client, "sort=random&seed=2") not in (first, names)
    pages = [found_page(client, f"sort=random&seed=1&limit=25&offset={n}") for n in (0, 25, 50)]
    assert sum(pages, []) == first
    # A new sound does not mix up the ones that were there.
    add_sound(library, "new")
    assert [name for name in found(client, "sort=random&seed=1") if name != "new"] == first


def test_shuffling_works_when_nothing_is_found(client: TestClient) -> None:
    assert found(client, "sort=random&seed=2147483647") == []
