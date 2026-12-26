"""Where people can report a problem or share an idea. Klank itself sends nothing."""

import platform
from dataclasses import dataclass
from urllib.parse import quote_plus, urlencode

# The form's own pre-filled link. VERSION marks the answer that Klank fills in.
FORM_LINK = (
    "https://docs.google.com/forms/d/e/1FAIpQLSdZ5r7DrFjfsu8aItyFu71GXpmy-7kGxCLF2KGbSSO34OYdNw/viewform"
    "?usp=pp_url&entry.2130369261=VERSION"
)
GITHUB_LINK = "https://github.com/Duxlol/Klank-sample-library/issues/new"


@dataclass(frozen=True)
class Feedback:
    versions: str
    form: str
    github: str


def feedback_links(klank_version: str) -> Feedback:
    """The web pages for feedback, with only the versions of Klank and Windows filled in."""
    versions = f"Klank {klank_version}, {platform.system()} {platform.release()}"
    body = f"What happened, or what would you like?\n\n\n\n{versions}\n"
    return Feedback(
        versions=versions,
        form=FORM_LINK.replace("VERSION", quote_plus(versions)),
        github=f"{GITHUB_LINK}?{urlencode({'body': body})}",
    )
