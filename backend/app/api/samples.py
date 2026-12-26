import webbrowser
from pathlib import Path
from typing import Annotated, Literal, get_args

from fastapi import APIRouter, HTTPException, Query, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, StringConstraints

from app.analysis.classify import Vectors
from app.api.dependencies import Database, Descriptions, OnlineFiles, VectorStore
from app.db.corrections import (
    STORED_FIELDS,
    Correction,
    InvalidCorrectionError,
    save_correction,
)
from app.db.samples import Sort, find_file, read_samples, search_samples
from app.ingest.audio_file import UnreadableAudioError
from app.matching import MAX_SECONDS, Match, matched_copy
from app.preview import playable_file, shifted_file
from app.search.counts import FilterCounts, OptionCount, count_options, count_tags
from app.search.filters import Filters, KeyRoot, SampleType
from app.search.known_words import UnknownWordsError
from app.search.words import index_outdated
from app.settings import preview_cache_dir
from app.shared.credits import report_address
from app.shared.web import OnlineError
from app.waveform import load_waveform

router = APIRouter(prefix="/samples")


class Sample(BaseModel):
    id: int
    filename: str
    filepath: str | None
    """Empty for a sound of the shared library that was never on this computer."""
    duration_ms: int
    is_missing: bool
    is_online: bool
    """Its file is not here, but can be downloaded from the shared library."""
    analysis_status: Literal["pending", "analyzed", "failed"]
    category: str | None
    sub_category: str | None
    sample_type: SampleType
    bpm: float | None
    key: str | None
    # A guess that may well be wrong. Never true for the user's own values.
    category_unsure: bool
    bpm_unsure: bool
    key_unsure: bool
    is_favorite: bool
    loudness: float | None
    """In LUFS. Empty until the sound is analyzed, and for a silent one."""


class SampleDetails(Sample):
    tags: list[str]
    corrected: list[str]
    """Fields whose value comes from the user."""
    collections: list[int]
    """The ids of the collections that hold this sound."""


class MatchRequest(BaseModel):
    speed: float = Field(ge=0.5, le=2)
    """Above 1 makes the loop faster."""
    semitones: int = Field(ge=-12, le=12)
    tempo: float | None = Field(default=None, gt=0, le=1000)
    """The project's BPM, or else the loop's own. Stored in the copy, for programs that read it."""
    folder: str


class MatchedCopy(BaseModel):
    filepath: str


class Credit(BaseModel):
    title: str | None
    author: str | None
    source_url: str | None
    license_id: str


class SamplePage(BaseModel):
    total: int
    items: list[Sample]


class RankedPage(SamplePage):
    """The closest sounds first. `total` counts the sounds that could be compared."""

    not_analyzed: int


class PageOfFilters(Filters):
    limit: int = Field(100, ge=1, le=500)
    offset: int = Field(0, ge=0)

    def filters(self) -> Filters:
        return Filters(**self.model_dump(include=set(Filters.model_fields)))


class SortedPage(PageOfFilters):
    sort: Sort | None = Field(
        default=None,
        description="Sorted by name without this, or recently used sounds by when they were used."
        ' "newest" was added to the library last.',
    )
    seed: int = Field(default=0, ge=0, lt=2**31, description="Each gives another random order.")


class DescribedPage(PageOfFilters):
    description: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]


@router.get("")
def list_samples(database: Database, query: Annotated[SortedPage, Query()]) -> SamplePage:
    filters = query.filters()
    _prepare_search(database, filters)
    total, rows = search_samples(
        database, filters, query.limit, query.offset, query.sort, query.seed
    )
    return SamplePage(total=total, items=[Sample.model_validate(dict(row)) for row in rows])


@router.get("/counts")
def read_counts(database: Database, filters: Annotated[Filters, Query()]) -> FilterCounts:
    """How many sounds each option would show, given the other filters."""
    _prepare_search(database, filters)
    return count_options(database, filters)


@router.get("/tag-counts")
def read_tag_counts(database: Database, filters: Annotated[Filters, Query()]) -> list[OptionCount]:
    """The most common tags among the sounds that pass the other filters."""
    _prepare_search(database, filters)
    return count_tags(database, filters)


@router.get("/by-description")
def list_by_description(
    database: Database,
    vectors: VectorStore,
    descriptions: Descriptions,
    query: Annotated[DescribedPage, Query()],
) -> RankedPage:
    """Sounds sorted by how well they fit a description, such as "dusty vinyl snare"."""
    try:
        target = descriptions.read(query.description)
    except UnknownWordsError as error:
        words = ", ".join(f"“{word}”" for word in error.words) or "this description"
        message = (
            f"Klank cannot search for {words} yet. Use other words, or let Klank listen to sounds, "
            "which you can turn on in the settings."
        )
        raise HTTPException(503, message) from error
    return _ranked_page(database, vectors, target, query)


@router.get("/{sample_id}/similar")
def list_similar(
    sample_id: int,
    database: Database,
    vectors: VectorStore,
    query: Annotated[PageOfFilters, Query()],
) -> RankedPage:
    """Sounds sorted by how alike they are to this one, which is left out."""
    _details_or_404(database, sample_id)
    target = vectors.vector_of(database, sample_id)
    if target is None:
        raise HTTPException(409, "This sound has not been analyzed yet.")
    return _ranked_page(database, vectors, target, query, leave_out=sample_id)


@router.get("/{sample_id}")
def read_sample(sample_id: int, database: Database) -> SampleDetails:
    return _details_or_404(database, sample_id)


@router.patch("/{sample_id}")
def correct_sample(sample_id: int, correction: Correction, database: Database) -> SampleDetails:
    """Save the user's corrections. They win over the analysis, also when it runs again."""
    current = _details_or_404(database, sample_id)
    try:
        with database:
            save_correction(database, sample_id, correction, current.category, current.sub_category)
    except InvalidCorrectionError as error:
        raise HTTPException(422, str(error)) from error
    return _details_or_404(database, sample_id)


@router.delete("/{sample_id}", status_code=204)
def remove_missing_sample(sample_id: int, database: Database) -> None:
    """Forget a sound whose file is gone, with its tags. Never touches a file."""
    if not _details_or_404(database, sample_id).is_missing or find_file(database, sample_id):
        raise HTTPException(409, "The file of this sound is still there.")
    with database:
        database.execute("DELETE FROM samples WHERE id = ?", (sample_id,))


@router.put("/{sample_id}/favorite", status_code=204)
def add_favorite(sample_id: int, database: Database) -> None:
    _details_or_404(database, sample_id)
    with database:
        database.execute("INSERT INTO favorites VALUES (?) ON CONFLICT DO NOTHING", (sample_id,))


@router.delete("/{sample_id}/favorite", status_code=204)
def remove_favorite(sample_id: int, database: Database) -> None:
    with database:
        database.execute("DELETE FROM favorites WHERE sample_id = ?", (sample_id,))


@router.post("/{sample_id}/drags", status_code=204)
def record_drag(sample_id: int, database: Database) -> None:
    """Remember that the sound was dragged out of the app just now."""
    _details_or_404(database, sample_id)
    with database:
        database.execute("INSERT INTO drags (sample_id) VALUES (?)", (sample_id,))


@router.post("/{sample_id}/matched")
def make_matched_copy(sample_id: int, request: MatchRequest, database: Database) -> MatchedCopy:
    """Copy a loop with another tempo or pitch, or find the copy that was made before."""
    folder = Path(request.folder)
    if not folder.is_absolute():
        raise HTTPException(422, "Choose a folder with its full path.")
    sample = _details_or_404(database, sample_id)
    _refuse_songs(sample)
    found = find_file(database, sample_id)
    if found is None:
        raise HTTPException(404, "The sound's file could not be found.")
    path, sha256 = found
    match = Match(request.speed, request.semitones, sample.category == "Drums", request.tempo)
    try:
        copy = matched_copy(path, sha256, match, _match_label(sample, match), folder)
    except UnreadableAudioError as error:
        raise HTTPException(422, str(error)) from error
    except OSError as error:
        raise HTTPException(422, error.strerror or str(error)) from error
    return MatchedCopy(filepath=str(copy))


@router.get("/{sample_id}/audio", response_class=FileResponse)
def read_audio(
    sample_id: int,
    database: Database,
    online: OnlineFiles,
    semitones: Annotated[int, Query(ge=-12, le=12)] = 0,
) -> FileResponse:
    """The sound as the window can play it, or higher or lower. Supports byte ranges.

    This is a smaller version of a sound that is only online.
    """
    found = find_file(database, sample_id)
    if found is None:
        try:
            preview = online.preview(database, sample_id)
        except OnlineError as error:
            raise HTTPException(502, str(error)) from error
        if preview is None:
            raise HTTPException(404, "The sound's file could not be found.")
        # The original sounds better, so what is made of the preview is kept under another name.
        found = (preview, f"{preview.stem}-preview")
    path, sha256 = found
    try:
        if semitones:
            _refuse_songs(_details_or_404(database, sample_id))
            shifted = shifted_file(path, sha256, semitones, preview_cache_dir())
            return FileResponse(shifted, media_type="audio/wav")
        playable, media_type = playable_file(path, sha256, preview_cache_dir())
    except UnreadableAudioError as error:
        raise HTTPException(422, str(error)) from error
    return FileResponse(playable, media_type=media_type)


@router.post("/{sample_id}/original")
def fetch_original(sample_id: int, database: Database, online: OnlineFiles) -> SampleDetails:
    """Download the sound's file if it is only online, so that it has a `filepath`."""
    _details_or_404(database, sample_id)
    try:
        path = online.original(database, sample_id)
    except OnlineError as error:
        raise HTTPException(502, str(error)) from error
    except OSError as error:
        raise HTTPException(507, f"The sound could not be saved: {error.strerror}") from error
    if path is None:
        raise HTTPException(404, "The sound's file could not be found.")
    return _details_or_404(database, sample_id)


@router.post("/{sample_id}/report", status_code=204)
def report_sample(sample_id: int, database: Database) -> None:
    """Open a web form about a sound of the shared library in the user's browser."""
    address = report_address(database, sample_id)
    if address is None:
        raise HTTPException(404, "This sound is not in Klank's shared library.")
    if not webbrowser.open(address):
        raise HTTPException(503, "Your browser could not be opened.")


@router.get(
    "/{sample_id}/waveform",
    response_class=Response,
    responses={200: {"content": {"application/octet-stream": {}}}},
)
def read_waveform(sample_id: int, database: Database) -> Response:
    """One byte per slice of the sound, from 0 (silent) to 255 (full volume)."""
    try:
        peaks = load_waveform(database, sample_id)
    except UnreadableAudioError as error:
        raise HTTPException(422, str(error)) from error
    if peaks is None:
        raise HTTPException(404, "The sound's file could not be found.")
    return Response(peaks, media_type="application/octet-stream")


@router.get("/{sample_id}/credits")
def list_credits(sample_id: int, database: Database) -> list[Credit]:
    """Everyone to credit for a sound. Empty means its license is unknown."""
    rows = database.execute(
        """
        SELECT title, author, source_url, license_id
        FROM sources JOIN sample_sources ON source_id = sources.id
        WHERE sample_id = ? ORDER BY sources.id
        """,
        (sample_id,),
    )
    return [Credit.model_validate(dict(row)) for row in rows]


def _ranked_page(
    database: Database,
    vectors: VectorStore,
    target: Vectors,
    query: PageOfFilters,
    leave_out: int | None = None,
) -> RankedPage:
    filters = query.filters()
    _prepare_search(database, filters)
    ranking = vectors.rank(database, target, filters)
    ranked = [sample_id for sample_id in ranking.sample_ids if sample_id != leave_out]
    page = ranked[query.offset : query.offset + query.limit]
    return RankedPage(
        total=len(ranked),
        not_analyzed=ranking.not_analyzed,
        items=[Sample.model_validate(dict(row)) for row in read_samples(database, page)],
    )


def _details_or_404(database: Database, sample_id: int) -> SampleDetails:
    rows = read_samples(database, [sample_id])
    # A sound without a location was replaced by an edited version of its file.
    if not rows or (rows[0]["filepath"] is None and not rows[0]["is_online"]):
        raise HTTPException(404, "There is no such sound.")
    tags = database.execute(
        "SELECT name FROM tags WHERE id IN (SELECT tag_id FROM sample_tags WHERE sample_id = ?)"
        " ORDER BY name",
        (sample_id,),
    )
    corrected = {
        row["field"]
        for row in database.execute(
            "SELECT field FROM user_overrides WHERE sample_id = ?", (sample_id,)
        )
    }
    collections = database.execute(
        "SELECT collection_id FROM collection_samples WHERE sample_id = ? ORDER BY collection_id",
        (sample_id,),
    )
    return SampleDetails(
        **rows[0],
        tags=[row["name"] for row in tags],
        corrected=[name for name, stored in STORED_FIELDS.items() if corrected & set(stored)],
        collections=[row["collection_id"] for row in collections],
    )


def _refuse_songs(sample: Sample) -> None:
    if sample.duration_ms > MAX_SECONDS * 1000:
        raise HTTPException(422, f"Only loops up to {MAX_SECONDS} seconds can be matched.")


def _match_label(sample: Sample, match: Match) -> str:
    """Say what changed, such as "140 BPM - Am"."""
    changes = []
    if match.speed != 1:
        changes.append(
            f"{round(sample.bpm * match.speed, 1):g} BPM"
            if sample.bpm
            else f"{match.speed:.0%} speed"
        )
    if match.semitones:
        if sample.key:
            pitches = get_args(KeyRoot)
            root, mode = sample.key.split(" ")
            moved = pitches[(pitches.index(root) + match.semitones) % 12]
            changes.append(moved + ("m" if mode == "minor" else "maj"))
        else:
            changes.append(f"{match.semitones:+} semitones")
    return " - ".join(changes) or (f"{sample.bpm:g} BPM" if sample.bpm else "copy")


def _prepare_search(database: Database, filters: Filters) -> None:
    if filters.q:
        index_outdated(database)
