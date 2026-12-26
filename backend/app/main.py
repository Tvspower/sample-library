from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, closing

from fastapi import FastAPI
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.analysis.by_name import NameSorter
from app.analysis.runner import AnalysisRunner, worker_command
from app.analysis.tagger import TaggerFiles
from app.api import (
    analysis,
    collections,
    feedback,
    fl_studio,
    folders,
    health,
    imports,
    kits,
    samples,
    selection,
    shared_library,
)
from app.db.database import connect, migrate
from app.ingest.folder_watch import FolderWatch
from app.ingest.runner import ImportRunner
from app.search.descriptions import DescriptionReader
from app.search.similar import SoundVectors
from app.settings import (
    analysis_enabled,
    data_dir,
    database_path,
    model_dir,
    preview_cache_dir,
    shared_library_address,
    shared_originals_dir,
)
from app.shared.files import SharedFiles
from app.shared.library import SharedLibrary
from app.shared.web import Web


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    with closing(connect(database_path())) as connection:
        migrate(connection)
    tagger = TaggerFiles(model_dir())
    analyzer = AnalysisRunner(database_path(), worker_command(database_path(), model_dir()), tagger)
    if not analysis_enabled():
        analyzer.pause()
    sorter = NameSorter(database_path())

    def sounds_added() -> None:
        analyzer.sounds_added()
        sorter.sounds_added()

    importer = ImportRunner(database_path(), on_end=sounds_added)
    sounds_added()
    importer.resume_interrupted()
    watch = FolderWatch(database_path(), importer, on_new_sounds=sounds_added)
    watch.start()
    web = Web()
    files = SharedFiles(web, preview_cache_dir() / "shared", shared_originals_dir())
    shared = SharedLibrary(
        database_path(), data_dir() / "shared", shared_library_address(), web, files
    )
    shared.start()
    app.state.shared_files = files
    app.state.shared_library = shared
    app.state.analysis_runner = analyzer
    app.state.import_runner = importer
    app.state.sound_vectors = SoundVectors()
    app.state.description_reader = DescriptionReader(model_dir(), tagger)
    yield
    shared.close()
    # These go first, because their end would start the analysis again.
    watch.close()
    importer.close()
    sorter.close()
    analyzer.close()


app = FastAPI(title="Klank", lifespan=lifespan)
# Without this, a website could point its own domain at this computer and read the library.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
# The desktop app's window has its own address, so the browser engine needs this permission.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://tauri.localhost"],
    allow_methods=["DELETE", "GET", "PATCH", "POST", "PUT"],
    allow_headers=["Content-Type"],
)
app.include_router(health.router, prefix="/api")
app.include_router(samples.router, prefix="/api")
app.include_router(folders.router, prefix="/api")
app.include_router(selection.router, prefix="/api")
app.include_router(imports.router, prefix="/api")
app.include_router(collections.router, prefix="/api")
app.include_router(kits.router, prefix="/api")
app.include_router(analysis.router, prefix="/api")
app.include_router(fl_studio.router, prefix="/api")
app.include_router(feedback.router, prefix="/api")
app.include_router(shared_library.router, prefix="/api")
