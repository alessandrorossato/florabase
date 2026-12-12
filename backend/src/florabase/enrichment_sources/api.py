from typing import Annotated, NoReturn
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.botanical_identities.api import wcvp_v16_source_dependency, wfo_source_dependency
from florabase.db.session import get_database_session
from florabase.enrichment_sources import service
from florabase.enrichment_sources.registry import RunContext
from florabase.enrichment_sources.schemas import (
    IdentitySourcesResponse,
    IdentitySourceWrite,
    SourceSetting,
    SourceSettingWrite,
)
from florabase.native_range_enrichment.source import WcvpSource
from florabase.taxonomy.source import WfoSource

router = APIRouter(tags=["enrichment sources"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]
WfoDep = Annotated[WfoSource, Depends(wfo_source_dependency)]
WcvpDep = Annotated[WcvpSource, Depends(wcvp_v16_source_dependency)]
_ERRORS: dict[int | str, dict[str, object]] = {
    status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
    status.HTTP_403_FORBIDDEN: {"description": "Request forbidden"},
    status.HTTP_404_NOT_FOUND: {"description": "Source or botanical identity not found"},
}


def _not_found(error: service.SourceNotFoundError) -> NoReturn:
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "enrichment_source_not_found", "message": "Not found"},
    ) from error


@router.get(
    "/enrichment-sources",
    response_model=list[SourceSetting],
    operation_id="listEnrichmentSources",
    responses=_ERRORS,
)
def list_sources(
    actor: Reader, database: Database, wfo: WfoDep, wcvp: WcvpDep
) -> list[SourceSetting]:
    return service.source_settings(RunContext(database, actor, wfo, wcvp))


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
    return service.source_settings(RunContext(database, actor, wfo, wcvp))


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
        return service.identity_sources(RunContext(database, actor, wfo, wcvp), identity_id)
    except service.SourceNotFoundError as error:
        _not_found(error)


@router.post(
    "/botanical-identities/{identity_id}/enrichment-sources/refresh",
    response_model=IdentitySourcesResponse,
    operation_id="refreshIdentityEnrichmentSources",
    responses=_ERRORS,
)
def refresh(
    identity_id: UUID, actor: Writer, database: Database, wfo: WfoDep, wcvp: WcvpDep
) -> IdentitySourcesResponse:
    require_owner(actor)
    context = RunContext(database, actor, wfo, wcvp)
    try:
        service.identity_sources(context, identity_id)
        service.run_sources(context, identity_id)
        return service.identity_sources(context, identity_id)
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
    context = RunContext(database, actor, wfo, wcvp)
    try:
        service.identity_sources(context, identity_id)
        service.set_excluded(database, identity_id, key, payload.excluded)
        return service.identity_sources(context, identity_id)
    except service.SourceNotFoundError as error:
        _not_found(error)
