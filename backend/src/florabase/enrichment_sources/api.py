from typing import Annotated, NoReturn
from uuid import UUID

import httpx
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from sqlalchemy.orm import Session

from florabase.api.pagination import PAGINATED_LIST, PageCursor, PageLimit, paginate
from florabase.attachments.api import get_attachment_storage
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.demo_readonly import raise_demo_readonly
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.botanical_identities.api import wcvp_v16_source_dependency, wfo_source_dependency
from florabase.collection_photos.service import CollectionPhotoError
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_database_session
from florabase.enrichment_sources import diagnostics, service
from florabase.enrichment_sources.online_client import DEFAULT_REQUEST_DELAY_SECONDS
from florabase.enrichment_sources.registry import RunContext
from florabase.enrichment_sources.schemas import (
    BulkEnrichmentRunRequest,
    BulkEnrichmentRunResponse,
    EnrichmentFilterStatus,
    EnrichmentIdentityRow,
    EnrichmentReviewItem,
    EnrichmentSort,
    IdentityEnrichmentDiagnosticsResponse,
    IdentitySourcesResponse,
    IdentitySourceWrite,
    OnlineEnrichmentPromptWrite,
    OnlineEnrichmentSettings,
    OnlineEnrichmentSettingsWrite,
    SourceSetting,
    SourceSettingWrite,
)
from florabase.native_range_enrichment.source import WcvpSource
from florabase.species_articles.service import RECENT
from florabase.taxonomy.source import WfoSource

router = APIRouter(tags=["enrichment sources"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]
WfoDep = Annotated[WfoSource, Depends(wfo_source_dependency)]
WcvpDep = Annotated[WcvpSource, Depends(wcvp_v16_source_dependency)]
SettingsDep = Annotated[Settings, Depends(get_settings)]
StorageDep = Annotated[AttachmentStorage, Depends(get_attachment_storage)]


online_transport_dependency = service.online_transport_dependency
background_session_factory_dependency = service.background_session_factory_dependency
request_delay_dependency = service.request_delay_dependency

TransportDep = Annotated[httpx.AsyncBaseTransport | None, Depends(online_transport_dependency)]
BgSessionFactoryDep = Annotated[
    service.SessionFactory, Depends(background_session_factory_dependency)
]
DelayDep = Annotated[float, Depends(request_delay_dependency)]

_ERRORS: dict[int | str, dict[str, object]] = {
    status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
    status.HTTP_403_FORBIDDEN: {"description": "Request forbidden"},
    status.HTTP_404_NOT_FOUND: {"description": "Source or botanical identity not found"},
}
_PAGINATED_WITH_TOTAL: dict[int | str, dict[str, object]] = {
    **_ERRORS,
    200: {
        "headers": {
            **PAGINATED_LIST[200]["headers"],
            "X-Total-Count": {
                "description": "Total number of matching rows across all pages.",
                "schema": {"type": "integer"},
            },
        }
    },
}


def _not_found(error: service.SourceNotFoundError) -> NoReturn:
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "enrichment_source_not_found", "message": "Not found"},
    ) from error


def _invalid_source(error: service.InvalidSourceError) -> NoReturn:
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": "invalid_enrichment_source", "message": f"Unknown source: {error}"},
    ) from error


def _context(
    database: Session,
    actor: AuthenticatedActor,
    wfo: WfoSource,
    wcvp: WcvpSource,
    *,
    settings: Settings | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    delay: float = DEFAULT_REQUEST_DELAY_SECONDS,
) -> RunContext:
    return RunContext(
        database=database,
        actor=actor,
        wfo_source=wfo,
        wcvp_source=wcvp,
        settings=settings,
        online_transport=transport,
        request_delay_seconds=delay,
    )


@router.get(
    "/enrichment-sources",
    response_model=list[SourceSetting],
    operation_id="listEnrichmentSources",
    responses=_ERRORS,
)
def list_sources(
    actor: Reader, database: Database, wfo: WfoDep, wcvp: WcvpDep
) -> list[SourceSetting]:
    return service.source_settings(_context(database, actor, wfo, wcvp))


@router.get(
    "/enrichment-sources/online",
    response_model=OnlineEnrichmentSettings,
    operation_id="getOnlineEnrichmentSettings",
    responses=_ERRORS,
)
def get_online_settings(actor: Reader, database: Database) -> OnlineEnrichmentSettings:
    del actor
    return service.online_enrichment_settings(database)


@router.put(
    "/enrichment-sources/online",
    response_model=OnlineEnrichmentSettings,
    operation_id="updateOnlineEnrichmentSettings",
    responses=_ERRORS,
)
def update_online_settings(
    payload: OnlineEnrichmentSettingsWrite,
    actor: Writer,
    database: Database,
) -> OnlineEnrichmentSettings:
    require_owner(actor)
    return service.update_online_enrichment_settings(database, payload)


@router.post(
    "/enrichment-sources/online/prompt",
    response_model=OnlineEnrichmentSettings,
    operation_id="answerOnlineEnrichmentPrompt",
    responses=_ERRORS,
)
def answer_online_prompt(
    payload: OnlineEnrichmentPromptWrite,
    actor: Writer,
    database: Database,
) -> OnlineEnrichmentSettings:
    require_owner(actor)
    return service.answer_online_enrichment_prompt(database, payload.enabled)


@router.put(
    "/enrichment-sources/{key}",
    response_model=list[SourceSetting],
    operation_id="setEnrichmentSourceEnabled",
    responses=_ERRORS,
)
def set_enabled(
    key: str,
    payload: SourceSettingWrite,
    actor: Writer,
    database: Database,
    wfo: WfoDep,
    wcvp: WcvpDep,
) -> list[SourceSetting]:
    require_owner(actor)
    try:
        service.set_source_enabled(database, key, payload.enabled)
    except service.SourceNotFoundError as error:
        _not_found(error)
    return service.source_settings(_context(database, actor, wfo, wcvp))


@router.get(
    "/botanical-identities/{identity_id}/enrichment-sources",
    response_model=IdentitySourcesResponse,
    operation_id="getIdentityEnrichmentSources",
    responses=_ERRORS,
)
def identity_sources(
    identity_id: UUID, actor: Reader, database: Database, wfo: WfoDep, wcvp: WcvpDep
) -> IdentitySourcesResponse:
    try:
        return service.identity_sources(_context(database, actor, wfo, wcvp), identity_id)
    except service.SourceNotFoundError as error:
        _not_found(error)


@router.get(
    "/botanical-identities/{identity_id}/enrichment-sources/diagnostics",
    response_model=IdentityEnrichmentDiagnosticsResponse,
    operation_id="getIdentityEnrichmentDiagnostics",
    responses=_ERRORS,
)
def identity_diagnostics(
    identity_id: UUID,
    actor: Reader,
    database: Database,
    wfo: WfoDep,
    wcvp: WcvpDep,
    settings: Annotated[Settings | None, Depends(get_settings)] = None,
) -> IdentityEnrichmentDiagnosticsResponse:
    if settings is not None and settings.demo_readonly:
        raise_demo_readonly()
    require_owner(actor)
    try:
        return diagnostics.build_identity_diagnostics(
            _context(database, actor, wfo, wcvp), identity_id
        )
    except service.SourceNotFoundError as error:
        _not_found(error)


@router.post(
    "/botanical-identities/{identity_id}/enrichment-sources/{key}/retry",
    response_model=IdentitySourcesResponse,
    operation_id="retryIdentityEnrichmentSource",
    responses={
        **_ERRORS,
        status.HTTP_409_CONFLICT: {"description": "Source is disabled or excluded"},
    },
)
def retry_source(
    identity_id: UUID,
    key: str,
    actor: Writer,
    database: Database,
    wfo: WfoDep,
    wcvp: WcvpDep,
    background_tasks: BackgroundTasks,
    settings: SettingsDep,
    online_transport: TransportDep,
    session_factory: BgSessionFactoryDep,
    request_delay: DelayDep,
) -> IdentitySourcesResponse:
    require_owner(actor)
    context = _context(
        database,
        actor,
        wfo,
        wcvp,
        settings=settings,
        transport=online_transport,
        delay=request_delay,
    )
    try:
        return service.retry_identity_source(
            context,
            identity_id,
            key,
            background_tasks=background_tasks,
            session_factory=session_factory,
        )
    except service.SourceNotFoundError as error:
        _not_found(error)
    except service.SourceRetryBlockedError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from error


@router.post(
    "/botanical-identities/{identity_id}/enrichment-sources/refresh",
    response_model=IdentitySourcesResponse,
    operation_id="refreshIdentityEnrichmentSources",
    responses=_ERRORS,
)
def refresh(
    identity_id: UUID,
    actor: Writer,
    database: Database,
    wfo: WfoDep,
    wcvp: WcvpDep,
    background_tasks: BackgroundTasks,
    settings: SettingsDep,
    online_transport: TransportDep,
    session_factory: BgSessionFactoryDep,
    request_delay: DelayDep,
) -> IdentitySourcesResponse:
    require_owner(actor)
    context = _context(
        database,
        actor,
        wfo,
        wcvp,
        settings=settings,
        transport=online_transport,
        delay=request_delay,
    )
    try:
        service.identity_sources(context, identity_id)
        service.run_sources(context, identity_id, kinds=("local",))
        scheduled = service.schedule_online_sources(
            background_tasks,
            context,
            identity_id,
            session_factory=session_factory,
            article_max_age=RECENT,
        )
        return service.identity_sources(context, identity_id, online_pending_override=scheduled)
    except service.SourceNotFoundError as error:
        _not_found(error)


@router.post(
    "/botanical-identities/{identity_id}/enrichment-sources/commons/accept",
    response_model=IdentitySourcesResponse,
    operation_id="acceptCommonsPhotoSuggestion",
    responses=_ERRORS,
)
def accept_commons_photo(
    identity_id: UUID,
    actor: Writer,
    database: Database,
    storage: StorageDep,
    wfo: WfoDep,
    wcvp: WcvpDep,
) -> IdentitySourcesResponse:
    require_owner(actor)
    try:
        service.accept_commons_photo_suggestion(database, storage, identity_id)
        return service.identity_sources(_context(database, actor, wfo, wcvp), identity_id)
    except service.SourceNotFoundError as error:
        _not_found(error)
    except (service.PhotoSuggestionConflictError, CollectionPhotoError) as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "photo_suggestion_conflict", "message": str(error)},
        ) from error


@router.post(
    "/botanical-identities/{identity_id}/enrichment-sources/commons/dismiss",
    response_model=IdentitySourcesResponse,
    operation_id="dismissCommonsPhotoSuggestion",
    responses=_ERRORS,
)
def dismiss_commons_photo(
    identity_id: UUID,
    actor: Writer,
    database: Database,
    wfo: WfoDep,
    wcvp: WcvpDep,
) -> IdentitySourcesResponse:
    require_owner(actor)
    try:
        service.dismiss_commons_photo_suggestion(database, identity_id)
        return service.identity_sources(_context(database, actor, wfo, wcvp), identity_id)
    except service.SourceNotFoundError as error:
        _not_found(error)


@router.put(
    "/botanical-identities/{identity_id}/enrichment-sources/{key}",
    response_model=IdentitySourcesResponse,
    operation_id="setIdentityEnrichmentSourceExcluded",
    responses=_ERRORS,
)
def set_excluded(
    identity_id: UUID,
    key: str,
    payload: IdentitySourceWrite,
    actor: Writer,
    database: Database,
    wfo: WfoDep,
    wcvp: WcvpDep,
) -> IdentitySourcesResponse:
    require_owner(actor)
    context = _context(database, actor, wfo, wcvp)
    try:
        service.identity_sources(context, identity_id)
        service.set_excluded(database, identity_id, key, payload.excluded)
        return service.identity_sources(context, identity_id)
    except service.SourceNotFoundError as error:
        _not_found(error)


@router.get(
    "/enrichment/identities",
    response_model=list[EnrichmentIdentityRow],
    operation_id="listEnrichmentIdentities",
    responses=_PAGINATED_WITH_TOTAL,
)
def list_enrichment_identities(
    request: Request,
    response: Response,
    actor: Reader,
    database: Database,
    source: Annotated[str | None, Query(max_length=32)] = None,
    status_filter: Annotated[EnrichmentFilterStatus | None, Query(alias="status")] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    sort: EnrichmentSort = "name",
    limit: PageLimit = None,
    cursor: PageCursor = None,
) -> list[EnrichmentIdentityRow]:
    del actor
    try:
        rows = service.list_enrichment_identities(
            database,
            source=source,
            status=status_filter,
            q=q,
            sort=sort,
        )
    except service.InvalidSourceError as error:
        _invalid_source(error)
    response.headers["X-Total-Count"] = str(len(rows))
    return paginate(rows, request, response, limit, cursor)


@router.post(
    "/enrichment/run",
    response_model=BulkEnrichmentRunResponse,
    operation_id="runBulkEnrichment",
    responses=_ERRORS,
)
def run_bulk_enrichment(
    payload: BulkEnrichmentRunRequest,
    actor: Writer,
    database: Database,
    wfo: WfoDep,
    wcvp: WcvpDep,
    background_tasks: BackgroundTasks,
    settings: SettingsDep,
    online_transport: TransportDep,
    session_factory: BgSessionFactoryDep,
    request_delay: DelayDep,
) -> BulkEnrichmentRunResponse:
    require_owner(actor)
    context = _context(
        database,
        actor,
        wfo,
        wcvp,
        settings=settings,
        transport=online_transport,
        delay=request_delay,
    )
    return service.run_bulk_enrichment(
        context,
        payload.identity_ids,
        background_tasks=background_tasks,
        session_factory=session_factory,
    )


@router.get(
    "/enrichment/review",
    response_model=list[EnrichmentReviewItem],
    operation_id="listEnrichmentReview",
    responses=_PAGINATED_WITH_TOTAL,
)
def list_enrichment_review(
    request: Request,
    response: Response,
    actor: Reader,
    database: Database,
    source: Annotated[str | None, Query(max_length=32)] = None,
    limit: PageLimit = None,
    cursor: PageCursor = None,
) -> list[EnrichmentReviewItem]:
    del actor
    try:
        items = service.list_enrichment_review(database, source=source)
    except service.InvalidSourceError as error:
        _invalid_source(error)
    response.headers["X-Total-Count"] = str(len(items))
    return paginate(items, request, response, limit, cursor)
