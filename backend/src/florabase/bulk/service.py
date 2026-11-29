"""Bulk location keeps its preview/apply contract and delegates to the unified Move (MOVE-001)."""

from uuid import UUID

from sqlalchemy.orm import Session

from florabase.bulk.schemas import (
    BulkLocationApplyRequest,
    BulkLocationPreview,
    BulkLocationPreviewRequest,
    BulkLocationResult,
)
from florabase.moves import service as moves
from florabase.moves.service import MODELS, SCOPES, Record
from florabase.moves.service import MoveConflictError as BulkConflictError

__all__ = ["MODELS", "SCOPES", "BulkConflictError", "Record", "apply", "preview"]


def preview(database: Session, payload: BulkLocationPreviewRequest) -> BulkLocationPreview:
    return moves.preview(database, payload.records, payload.target_location_id)


def apply(
    database: Session,
    payload: BulkLocationApplyRequest,
    *,
    actor_user_id: UUID | None = None,
) -> BulkLocationResult:
    result = moves.move(
        database,
        [(row.kind, row.id, row.expected_updated_at) for row in payload.records],
        payload.target_location_id,
        occurred_on=payload.occurred_on,
        reason=None,
        actor_user_id=actor_user_id,
        expected_target_updated_at=payload.expected_target_updated_at,
    )
    return BulkLocationResult(
        moved_count=result.moved_count, unchanged_count=result.unchanged_count
    )
