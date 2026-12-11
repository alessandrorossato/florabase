"""Synchronous FastAPI endpoints for the local WFO reference catalogue and bulk add."""

from typing import Annotated, Literal, NoReturn

from fastapi import APIRouter, Depends, HTTPException, Query, status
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
from florabase.native_range_enrichment.source import WcvpSource
from florabase.reference_catalog import browse, bulk
from florabase.reference_catalog.cursors import InvalidCursorError
from florabase.reference_catalog.schemas import (
    BulkCatalogAddRequest,
    BulkCatalogAddResponse,
    CatalogPageResponse,
    WfoTaxonId,
)
from florabase.taxonomy.source import (
    SourcePreparingError,
    SourceUnavailableError,
    WfoSource,
)

router = APIRouter(tags=["reference catalog"])

Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]
SearchQuery = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=2, max_length=200), Query()
]
CursorParam = Annotated[str | None, Query(max_length=1024)]
LimitParam = Annotated[int, Query(ge=1, le=100)]

WfoRank = Literal[
    "species",
    "variety",
    "subspecies",
    "form",
    "genus",
    "section",
    "subvariety",
    "unranked",
    "subgenus",
    "family",
    "prole",
    "tribe",
    "subtribe",
    "series",
    "subsection",
    "subfamily",
    "subform",
    "order",
    "lusus",
    "subseries",
    "suborder",
    "subclass",
    "class",
    "supertribe",
    "phylum",
    "convar",
    "superorder",
    "subkingdom",
    "kingdom",
]


def wfo_source_dependency(settings: Annotated[Settings, Depends(get_settings)]) -> WfoSource:
    return WfoSource.from_settings(settings)


def wcvp_v16_source_dependency(
    settings: Annotated[Settings, Depends(get_settings)],
) -> WcvpSource:
    return WcvpSource.from_settings(settings, "16")


WfoDep = Annotated[WfoSource, Depends(wfo_source_dependency)]
WcvpDep = Annotated[WcvpSource, Depends(wcvp_v16_source_dependency)]


def _fail(error: Exception) -> NoReturn:
    if isinstance(error, SourcePreparingError):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "taxonomy_preparing", "message": str(error)},
        ) from error
    if isinstance(error, SourceUnavailableError):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "taxonomy_unavailable", "message": str(error)},
        ) from error
    if isinstance(error, InvalidCursorError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_cursor", "message": str(error)},
        ) from error
    if isinstance(error, browse.CatalogNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "catalog_taxon_not_found", "message": str(error)},
        ) from error
    raise error


@router.get(
    "/reference-catalog/wfo/search",
    response_model=CatalogPageResponse,
    operation_id="searchReferenceCatalogWfo",
    responses={
        status.HTTP_400_BAD_REQUEST: {"description": "Invalid pagination cursor"},
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"description": "WFO index unavailable or preparing"},
    },
)
def search_wfo_catalog(
    q: SearchQuery,
    database: Database,
    _actor: Reader,
    wfo_source: WfoDep,
    wcvp_source: WcvpDep,
    rank: WfoRank | None = None,
    include_synonyms: bool = True,
    cursor: CursorParam = None,
    limit: LimitParam = 50,
) -> CatalogPageResponse:
    try:
        return browse.search_wfo(
            database,
            wfo_source,
            wcvp_source,
            q=q,
            rank=rank,
            include_synonyms=include_synonyms,
            cursor=cursor,
            limit=limit,
        )
    except (SourceUnavailableError, InvalidCursorError) as error:
        _fail(error)


@router.get(
    "/reference-catalog/wfo/families",
    response_model=CatalogPageResponse,
    operation_id="listReferenceCatalogWfoFamilies",
    responses={
        status.HTTP_400_BAD_REQUEST: {"description": "Invalid pagination cursor"},
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"description": "WFO index unavailable or preparing"},
    },
)
def list_wfo_families(
    database: Database,
    _actor: Reader,
    wfo_source: WfoDep,
    wcvp_source: WcvpDep,
    cursor: CursorParam = None,
    limit: LimitParam = 50,
) -> CatalogPageResponse:
    try:
        return browse.list_families(
            database,
            wfo_source,
            wcvp_source,
            cursor=cursor,
            limit=limit,
        )
    except (SourceUnavailableError, InvalidCursorError) as error:
        _fail(error)


@router.get(
    "/reference-catalog/wfo/families/{family_id}/genera",
    response_model=CatalogPageResponse,
    operation_id="listReferenceCatalogWfoFamilyGenera",
    responses={
        status.HTTP_400_BAD_REQUEST: {"description": "Invalid pagination cursor"},
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_404_NOT_FOUND: {"description": "Accepted WFO family not found"},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"description": "WFO index unavailable or preparing"},
    },
)
def list_wfo_family_genera(
    family_id: WfoTaxonId,
    database: Database,
    _actor: Reader,
    wfo_source: WfoDep,
    wcvp_source: WcvpDep,
    cursor: CursorParam = None,
    limit: LimitParam = 50,
) -> CatalogPageResponse:
    try:
        return browse.list_family_genera(
            database,
            wfo_source,
            wcvp_source,
            family_id=family_id,
            cursor=cursor,
            limit=limit,
        )
    except (SourceUnavailableError, InvalidCursorError, browse.CatalogNotFoundError) as error:
        _fail(error)


@router.get(
    "/reference-catalog/wfo/genera/{genus_id}/taxa",
    response_model=CatalogPageResponse,
    operation_id="listReferenceCatalogWfoGenusTaxa",
    responses={
        status.HTTP_400_BAD_REQUEST: {"description": "Invalid pagination cursor"},
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_404_NOT_FOUND: {"description": "Accepted WFO genus not found"},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"description": "WFO index unavailable or preparing"},
    },
)
def list_wfo_genus_taxa(
    genus_id: WfoTaxonId,
    database: Database,
    _actor: Reader,
    wfo_source: WfoDep,
    wcvp_source: WcvpDep,
    rank: WfoRank | None = None,
    include_synonyms: bool = True,
    cursor: CursorParam = None,
    limit: LimitParam = 50,
) -> CatalogPageResponse:
    try:
        return browse.list_genus_taxa(
            database,
            wfo_source,
            wcvp_source,
            genus_id=genus_id,
            rank=rank,
            include_synonyms=include_synonyms,
            cursor=cursor,
            limit=limit,
        )
    except (SourceUnavailableError, InvalidCursorError, browse.CatalogNotFoundError) as error:
        _fail(error)


@router.post(
    "/botanical-identities/from-catalog",
    response_model=BulkCatalogAddResponse,
    operation_id="addBotanicalIdentitiesFromCatalog",
    responses={
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_403_FORBIDDEN: {"description": "Request forbidden"},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"description": "WFO index unavailable or preparing"},
    },
)
def add_from_catalog(
    payload: BulkCatalogAddRequest,
    actor: Writer,
    database: Database,
    wfo_source: WfoDep,
    wcvp_source: WcvpDep,
) -> BulkCatalogAddResponse:
    require_owner(actor)
    try:
        return bulk.bulk_add_from_catalog(
            database,
            payload,
            wfo_source,
            wcvp_source,
            actor_user_id=actor.user_id,
        )
    except SourceUnavailableError as error:
        _fail(error)
