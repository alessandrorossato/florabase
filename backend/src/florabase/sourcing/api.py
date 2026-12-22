"""Sourcing overview API endpoint (ORDER-002)."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor, require_authenticated_actor
from florabase.db.session import get_database_session
from florabase.sourcing import service
from florabase.sourcing.schemas import SourcingSummaryResponse

router = APIRouter(prefix="/sourcing", tags=["sourcing"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]


@router.get("/summary", response_model=SourcingSummaryResponse, operation_id="getSourcingSummary")
def read_summary(
    _actor: Reader,
    database: Database,
    year: Annotated[int | None, Query(ge=1, le=9999)] = None,
) -> SourcingSummaryResponse:
    return service.get_sourcing_summary(database, year=year)
