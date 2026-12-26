import sqlite3

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response

from tests.library import add_sound


@pytest.fixture
def ids(library: sqlite3.Connection) -> list[int]:
    return [
        add_sound(library, "a", category="Drums", sub_category="Kick", tags=("old",)),
        add_sound(library, "b", category="Bass", sub_category="808/Sub", bpm=90),
        add_sound(library, "c"),
    ]


def post(client: TestClient, action: str, ids: list[int], **values: object) -> Response:
    return client.post(f"/api/selection/{action}", json={"sample_ids": ids, **values})


def listed(client: TestClient, query: str) -> list[str]:
    return [item["filename"] for item in client.get(f"/api/samples?{query}").json()["items"]]


def test_sounds_become_favorites_together(client: TestClient, ids: list[int]) -> None:
    client.put(f"/api/samples/{ids[0]}/favorite")

    assert post(client, "favorite", ids[:2], favorite=True).status_code == 204
    assert listed(client, "favorite=true") == ["a", "b"]
    assert post(client, "favorite", ids, favorite=False).status_code == 204
    assert listed(client, "favorite=true") == []


def test_sounds_are_collected_together(client: TestClient, ids: list[int]) -> None:
    collection = client.post("/api/collections", json={"name": "Track"}).json()["id"]
    client.put(f"/api/collections/{collection}/samples/{ids[0]}")

    assert post(client, "collect", ids[:2], collection_id=collection).status_code == 204
    assert listed(client, f"collection={collection}") == ["a", "b"]

    assert post(client, "collect", ids, collection_id=99).status_code == 404
    assert post(client, "collect", [ids[2], 99], collection_id=collection).status_code == 404
    assert listed(client, f"collection={collection}") == ["a", "b"]


def test_a_correction_changes_only_what_was_sent(client: TestClient, ids: list[int]) -> None:
    changed = post(
        client,
        "correct",
        ids,
        correction={"category": "Drums", "sub_category": "Snare", "add_tags": ["new"]},
    ).json()

    assert [item["filename"] for item in changed] == ["a", "b", "c"]
    assert {(item["category"], item["sub_category"]) for item in changed} == {("Drums", "Snare")}
    assert changed[1]["bpm"] == 90
    details = client.get(f"/api/samples/{ids[0]}").json()
    assert (details["tags"], details["corrected"]) == (["new", "old"], ["category"])


@pytest.mark.parametrize(
    ("correction", "with_unknown", "status"),
    [
        # It fits the kick, but not the others.
        ({"sub_category": "Snare", "add_tags": ["new"]}, False, 422),
        ({"add_tags": ["new"]}, True, 404),
    ],
)
def test_a_refused_correction_changes_no_sound(
    client: TestClient,
    ids: list[int],
    correction: dict[str, object],
    with_unknown: bool,
    status: int,
) -> None:
    picked = [*ids, 99] if with_unknown else ids

    assert post(client, "correct", picked, correction=correction).status_code == status

    assert listed(client, "tags=new") == []
    assert listed(client, "sub_category=Kick") == ["a"]
