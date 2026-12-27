from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor, require_authenticated_actor
from florabase.db.session import get_database_session
from florabase.history.schemas import (
    HistoryCategory,
    HistoryEntryType,
    HistoryResponse,
    HistoryScope,
    HistorySubjectKind,
)
from florabase.history.service import attach_photos, list_history

router = APIRouter(prefix="/history", tags=["collection"])


@router.get("", response_model=HistoryResponse, operation_id="listHistory")
def read_history(
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    category: Annotated[list[HistoryCategory] | None, Query(max_length=6)] = None,
    subject_kind: Annotated[list[HistorySubjectKind] | None, Query(max_length=9)] = None,
    year: Annotated[int | None, Query(ge=1, le=9999)] = None,
    occurred_from: Annotated[date | None, Query()] = None,
    occurred_to: Annotated[date | None, Query()] = None,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    q: Annotated[str, Query(max_length=200)] = "",
    scope: HistoryScope = HistoryScope.ALL,
    entry_type: Annotated[list[HistoryEntryType] | None, Query(max_length=4)] = None,
) -> HistoryResponse:
    response = list_history(
        database,
        categories=tuple(dict.fromkeys(category or [])),
        subject_kind=tuple(dict.fromkeys(subject_kind or [])),
        year=year,
        occurred_from=occurred_from,
        occurred_to=occurred_to,
        offset=offset,
        limit=limit,
        q=q,
        scope=scope,
        entry_types=tuple(dict.fromkeys(entry_type or [])),
    )
    return attach_photos(database, response)
