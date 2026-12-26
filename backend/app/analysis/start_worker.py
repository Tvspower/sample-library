"""Downloads what the tagger needs, and then analyzes every waiting sound.

This is a process of its own, started by AnalysisRunner. Each line it prints is a report for the
app. If the app is gone, printing fails and this ends too.
"""

import logging
import sys
from pathlib import Path
from urllib.error import URLError

from app.analysis.runner import report
from app.analysis.tagger import TaggerFiles


class NoConnectionError(Exception):
    pass


def main(database: Path, models: Path) -> None:
    tagger = TaggerFiles(models)
    try:
        tagger.download(lambda done, total: report(downloaded=done, total=total))
    except (URLError, ConnectionError, TimeoutError) as error:
        raise NoConnectionError(
            "The tagger could not be downloaded. Check your internet connection."
        ) from error
    tagger.activate()
    # This needs the packages that may only be there since a moment ago.
    from app.analysis import worker

    worker.main(database, models)


if __name__ == "__main__":
    try:
        main(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception as error:
        logging.getLogger(__name__).exception("The analysis stopped")
        report(error=str(error) or type(error).__name__)
        sys.exit(1)
