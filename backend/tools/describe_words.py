"""Works out what the words in app/search/known_words.txt sound like: `just describe-words`.

Klank can then search with these words without the AI model. Run it again after changing the list.
"""

import logging

import numpy as np

from app.analysis.model_files import CLAP_FILES, download_model
from app.search.known_words import VECTORS, read_words
from app.settings import model_dir


def main() -> None:
    from app.analysis.clap import ClapTextModel

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    download_model(model_dir(), CLAP_FILES, lambda done, total: None)
    words = read_words()
    vectors = ClapTextModel(model_dir()).embed_texts(words)
    np.save(VECTORS, np.round(vectors * 127).astype(np.int8))
    logging.info("Saved %d words to %s", len(words), VECTORS)


if __name__ == "__main__":
    main()
