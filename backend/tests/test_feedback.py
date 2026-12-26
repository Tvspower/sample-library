from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from app.feedback import FORM_LINK

VERSIONS = "Klank 0.5.0, Windows 11"


@pytest.fixture(autouse=True)
def windows(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("platform.system", lambda: "Windows")
    monkeypatch.setattr("platform.release", lambda: "11")


def test_only_the_versions_are_filled_in(client: TestClient) -> None:
    links = client.get("/api/feedback?version=0.5.0").json()

    assert links["versions"] == VERSIONS
    form = parse_qs(urlsplit(links["form"]).query)
    assert form.pop("usp") == ["pp_url"]
    assert list(form.values()) == [[VERSIONS]]
    github = parse_qs(urlsplit(links["github"]).query)
    assert list(github) == ["body"]
    question, versions = github["body"][0].split("\n\n\n\n")
    assert (question, versions) == ("What happened, or what would you like?", f"{VERSIONS}\n")


@pytest.mark.parametrize("page", ["form", "github"])
def test_a_page_opens_in_the_browser(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, page: str
) -> None:
    opened: list[str] = []

    def open_browser(address: str) -> bool:
        opened.append(address)
        return True

    monkeypatch.setattr("webbrowser.open", open_browser)
    assert client.post(f"/api/feedback/{page}?version=0.5.0").status_code == 204
    assert opened == [client.get("/api/feedback?version=0.5.0").json()[page]]

    monkeypatch.setattr("webbrowser.open", lambda _: False)
    assert client.post(f"/api/feedback/{page}?version=0.5.0").status_code == 503


@pytest.mark.parametrize("path", ["elsewhere?version=0.5.0", "form?version=a%20b", "form"])
def test_nothing_else_can_be_opened(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, path: str
) -> None:
    monkeypatch.setattr("webbrowser.open", lambda _: pytest.fail("opened"))
    assert client.post(f"/api/feedback/{path}").status_code == 422


def test_the_error_details_lead_to_the_same_form() -> None:
    """The window has its own copy of the address, for when the backend does not run."""
    screens = Path(__file__).parents[2] / "frontend" / "src" / "Screens.tsx"
    assert f'"{FORM_LINK.partition("?")[0]}"' in screens.read_text(encoding="utf-8")
