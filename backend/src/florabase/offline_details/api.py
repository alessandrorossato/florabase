"""HTTP endpoint behind the copy a phone keeps of the collection (OFFLINE-PACK-001)."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor, require_authenticated_actor
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_database_session
from florabase.offline_details import service
from florabase.offline_details.schemas import DetailKind, OfflineDetailsPage

router = APIRouter(prefix="/offline", tags=["offline copy"])


# API tokens do not reach it: it is not one of the stable operations.
@router.get(
    "/details",
    response_model=OfflineDetailsPage,
    operation_id="listOfflineDetails",
)
def list_details(
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    settings: Annotated[Settings, Depends(get_settings)],
    kind: DetailKind,
    after: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 100,
) -> OfflineDetailsPage:
    """The parts of each record's page that the collection lists do not carry, by record id."""
    return service.details_page(database, kind, after, limit, settings.botanical_cache_ttl_seconds)
