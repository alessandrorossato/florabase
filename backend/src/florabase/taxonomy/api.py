import logging
from typing import Annotated, NoReturn
from uuid import UUID

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import StringConstraints
from sqlalchemy.orm import Session

from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_database_session
from florabase.enrichment_sources.registry import RunContext
from florabase.enrichment_sources.service import (
    SessionFactory,
    background_session_factory_dependency,
    cascade_after_wfo_link,
    default_background_session,
    online_transport_dependency,
    request_delay_dependency,
)
from florabase.explore.schemas import CollectionRecordCategory, RepresentationScope
from florabase.native_range_enrichment.source import WcvpSource
from florabase.taxonomy import auto_refresh, recheck, service
from florabase.taxonomy.schemas import (
    IdentityTaxonomy,
    TaxonomyLink,
    TaxonomyLinkWrite,
    TaxonomyNodeDetail,
    TaxonomyRecheckApplyRequest,
    TaxonomyRecheckApplyResponse,
    TaxonomyRecheckPreviewRequest,
    TaxonomyRecheckPreviewResponse,
    TaxonomyTree,
)
from florabase.taxonomy.source import (
    SourcePreparingError,
    SourceUnavailableError,
    WfoCandidate,
    WfoSource,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["taxonomy"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]
Categories = Annotated[list[CollectionRecordCategory] | None, Query(max_length=5)]
Search = Annotated[str, Query(max_length=200)]


def source_dependency(settings: Annotated[Settings, Depends(get_settings)]) -> WfoSource:
    return WfoSource.from_settings(settings)


def wcvp_source_dependency(settings: Annotated[Settings, Depends(get_settings)]) -> WcvpSource:
    return WcvpSource.from_settings(settings, "16")


Source = Annotated[WfoSource, Depends(source_dependency)]
WcvpDep = Annotated[WcvpSource, Depends(wcvp_source_dependency)]


def fail(error: Exception) -> NoReturn:
    if isinstance(error, SourcePreparingError):
        raise HTTPException(
            status_code=503,
            detail={"code": "taxonomy_preparing", "message": str(error)},
        ) from error
    status = (
        503
        if isinstance(error, SourceUnavailableError)
        else 409
        if isinstance(error, service.TaxonomyConflictError)
        else 404
    )
    raise HTTPException(
        status_code=status,
        detail={
            "code": "taxonomy_unavailable"
            if status == 503
            else "taxonomy_conflict"
            if status == 409
            else "taxonomy_not_found",
            "message": str(error),
        },
    ) from error


@router.get(
    "/explore/taxonomy/tree", response_model=TaxonomyTree, operation_id="getCollectionTaxonomy"
)
def tree(
    database: Database,
    _actor: Reader,
    source: Source,
    wcvp_source: WcvpDep,
    settings: Annotated[Settings, Depends(get_settings)],
    session_factory: Annotated[SessionFactory, Depends(background_session_factory_dependency)],
    background_tasks: BackgroundTasks,
    scope: RepresentationScope = "all",
    record: Categories = None,
    q: Search = "",
    include_covers: bool = False,
) -> TaxonomyTree:
    try:
        result = service.tree(
            database, source, scope=scope, record=record or (), q=q, include_covers=include_covers
        )
    except service.TaxonomyConflictError as error:
        fail(error)
    # TAXONOMY-005: after the response, in its own session, so the read can never fail on it.
    if result.source_available and not settings.demo_readonly:
        background_tasks.add_task(
            auto_refresh.run_auto_refresh, session_factory, source, wcvp_source
        )
    return result


@router.get(
    "/explore/taxonomy/nodes/{source_taxon_id}",
    response_model=TaxonomyNodeDetail,
    operation_id="getCollectionTaxonomyNode",
)
def node(
    source_taxon_id: str,
    database: Database,
    _actor: Reader,
    source: Source,
    scope: RepresentationScope = "all",
    record: Categories = None,
    q: Search = "",
) -> TaxonomyNodeDetail:
    try:
        return service.node_detail(
            service.tree(database, source, scope=scope, record=record or (), q=q), source_taxon_id
        )
    except (service.TaxonomyNotFoundError, service.TaxonomyConflictError) as error:
        fail(error)


@router.get(
    "/botanical-identities/{identity_id}/taxonomy",
    response_model=IdentityTaxonomy,
    operation_id="getIdentityTaxonomy",
)
def read(
    identity_id: UUID,
    database: Database,
    _actor: Reader,
    source: Source,
    scope: RepresentationScope = "all",
    record: Categories = None,
    q: Search = "",
) -> IdentityTaxonomy:
    try:
        return service.identity_taxonomy(database, source, identity_id, scope, record or (), q)
    except (
        service.TaxonomyNotFoundError,
        service.TaxonomyConflictError,
        SourceUnavailableError,
    ) as error:
        fail(error)


CandidateQuery = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=2, max_length=200), Query()
]


@router.get(
    "/explore/taxonomy/candidates",
    response_model=list[WfoCandidate],
    operation_id="searchWfoNames",
)
def name_candidates(_actor: Reader, source: Source, q: CandidateQuery) -> list[WfoCandidate]:
    """Search the local WFO index by name prefix before a botanical identity exists."""
    try:
        return source.search(q)
    except SourceUnavailableError as error:
        fail(error)


@router.get(
    "/botanical-identities/{identity_id}/taxonomy/candidates",
    response_model=list[WfoCandidate],
    operation_id="searchWfoTaxa",
)
def candidates(
    identity_id: UUID,
    database: Database,
    _actor: Reader,
    source: Source,
    q: CandidateQuery,
) -> list[WfoCandidate]:
    from florabase.botanical_identities.model import BotanicalIdentity

    if database.get(BotanicalIdentity, identity_id) is None:
        fail(service.TaxonomyNotFoundError("Botanical identity not found."))
    try:
        return source.search(q)
    except SourceUnavailableError as error:
        fail(error)


@router.put(
    "/botanical-identities/{identity_id}/taxonomy/link",
    response_model=TaxonomyLink,
    operation_id="confirmWfoTaxon",
)
def confirm(
    identity_id: UUID,
    payload: TaxonomyLinkWrite,
    database: Database,
    actor: Writer,
    source: Source,
    wcvp_source: WcvpDep = None,  # type: ignore[assignment]
    background_tasks: BackgroundTasks = None,  # type: ignore[assignment]
    settings: Annotated[Settings | None, Depends(get_settings)] = None,
    online_transport: Annotated[
        httpx.AsyncBaseTransport | None, Depends(online_transport_dependency)
    ] = None,
    session_factory: Annotated[
        SessionFactory | None, Depends(background_session_factory_dependency)
    ] = None,
    request_delay: Annotated[float, Depends(request_delay_dependency)] = 0.0,
) -> TaxonomyLink:
    require_owner(actor)
    try:
        link = service.confirm(database, identity_id, payload, source)
    except (
        service.TaxonomyNotFoundError,
        service.TaxonomyConflictError,
        SourceUnavailableError,
    ) as error:
        fail(error)
    if wcvp_source is not None:
        database.commit()
        try:
            context = RunContext(
                database=database,
                actor=actor,
                wfo_source=source,
                wcvp_source=wcvp_source,
                settings=settings,
                online_transport=online_transport,
                request_delay_seconds=request_delay,
            )
            cascade_after_wfo_link(
                context,
                identity_id,
                background_tasks=background_tasks,
                session_factory=session_factory or default_background_session,
            )
        except Exception:
            database.rollback()
            logger.exception("Post-WFO enrichment cascade failed for identity %s", identity_id)
    return link


@router.delete(
    "/botanical-identities/{identity_id}/taxonomy/link",
    status_code=204,
    operation_id="unlinkWfoTaxon",
)
def unlink(identity_id: UUID, version: UUID, database: Database, actor: Writer) -> None:
    require_owner(actor)
    try:
        service.unlink(database, identity_id, version)
    except (service.TaxonomyNotFoundError, service.TaxonomyConflictError) as error:
        fail(error)


@router.post(
    "/taxonomy/recheck/preview",
    response_model=TaxonomyRecheckPreviewResponse,
    operation_id="previewTaxonomyRecheck",
)
def recheck_preview(
    payload: TaxonomyRecheckPreviewRequest,
    database: Database,
    actor: Reader,
    source: Source,
    wcvp_source: WcvpDep,
    settings: Annotated[Settings, Depends(get_settings)],
) -> TaxonomyRecheckPreviewResponse:
    require_owner(actor)
    try:
        return recheck.preview_recheck(
            database,
            payload,
            source,
            wcvp_source,
            actor,
            wcvp_v15_source=WcvpSource.from_settings(settings, "15"),
        )
    except (service.TaxonomyConflictError, SourceUnavailableError) as error:
        fail(error)


@router.post(
    "/taxonomy/recheck/apply",
    response_model=TaxonomyRecheckApplyResponse,
    operation_id="applyTaxonomyRecheck",
)
def recheck_apply(
    payload: TaxonomyRecheckApplyRequest,
    database: Database,
    actor: Writer,
    source: Source,
    wcvp_source: WcvpDep,
    settings: Annotated[Settings, Depends(get_settings)],
) -> TaxonomyRecheckApplyResponse:
    require_owner(actor)
    try:
        return recheck.apply_recheck(
            database,
            payload,
            source,
            wcvp_source,
            actor,
            wcvp_v15_source=WcvpSource.from_settings(settings, "15"),
        )
    except (service.TaxonomyConflictError, SourceUnavailableError) as error:
        fail(error)
