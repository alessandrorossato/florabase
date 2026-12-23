from typing import Annotated

from fastapi import APIRouter, Depends, Query

from florabase.auth.dependencies import AuthenticatedActor, require_authenticated_actor
from florabase.town_search.schemas import TownSearchResponse
from florabase.town_search.service import search_towns

router = APIRouter(prefix="/towns", tags=["geographic-places"])


@router.get("", response_model=TownSearchResponse, operation_id="searchTowns")
def read_towns(
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    q: Annotated[str, Query(max_length=120)] = "",
    limit: Annotated[int, Query(ge=1, le=20)] = 8,
) -> TownSearchResponse:
    """Towns by name from the bundled list. Nothing leaves this server."""
    return search_towns(q, limit)
