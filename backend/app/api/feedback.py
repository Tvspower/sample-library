import webbrowser
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query

from app.feedback import Feedback, feedback_links

router = APIRouter(prefix="/feedback")

Version = Annotated[str, Query(pattern=r"^[\w.+-]{1,40}$")]


@router.get("")
def read_feedback_links(version: Version) -> Feedback:
    return feedback_links(version)


@router.post("/{page}", status_code=204)
def open_feedback_page(page: Literal["form", "github"], version: Version) -> None:
    """Open one of the pages in the user's browser."""
    links = feedback_links(version)
    if not webbrowser.open(links.form if page == "form" else links.github):
        raise HTTPException(503, "Your browser could not be opened.")
