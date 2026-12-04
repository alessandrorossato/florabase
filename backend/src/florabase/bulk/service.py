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
from florabase.moves.service import MODELS, SCOPES, MoveConflictError, Record

__all__ = ["MODELS", "SCOPES", "BulkConflictError", "Record", "apply", "preview"]


class BulkConflictError(MoveConflictError):
    """The bulk name of a Move refusal; golden plans and clients match on it."""


def _bulk(error: MoveConflictError) -> BulkConflictError:
    return BulkConflictError(error.code, error.message, error.rows)


def preview(database: Session, payload: BulkLocationPreviewRequest) -> BulkLocationPreview:
    try:
        return moves.preview(database, payload.records, payload.target_location_id)
    except MoveConflictError as error:
        raise _bulk(error) from error


def apply(
    database: Session,
    payload: BulkLocationApplyRequest,
    *,
    actor_user_id: UUID | None = None,
) -> BulkLocationResult:
    try:
        result = moves.move(
            database,
            [(row.kind, row.id, row.expected_updated_at) for row in payload.records],
            payload.target_location_id,
            occurred_on=payload.occurred_on,
            reason=None,
            actor_user_id=actor_user_id,
            expected_target_updated_at=payload.expected_target_updated_at,
        )
    except MoveConflictError as error:
        raise _bulk(error) from error
    return BulkLocationResult(
        moved_count=result.moved_count, unchanged_count=result.unchanged_count
    )
