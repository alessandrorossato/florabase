"""HTTP endpoints for actions recorded on a device (OFFLINE-ACTIONS-001)."""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from sqlalchemy.exc import DataError, IntegrityError, OperationalError
from sqlalchemy.orm import Session

from florabase.auth.demo_readonly import raise_demo_readonly
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_database_session
from florabase.offline_actions import service
from florabase.offline_actions.schemas import OfflineActionRequest, OfflineActionResponse

router = APIRouter(prefix="/offline-actions", tags=["offline actions"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]


def _error(error: service.OfflineActionError) -> HTTPException:
    detail: dict[str, object] = {"code": error.code, "message": error.message}
    if error.skipped:
        detail["skipped"] = [row.model_dump(mode="json") for row in error.skipped]
    if error.records:
        detail["records"] = [row.model_dump(mode="json") for row in error.records]
    for key, value in error.extra:
        detail[key] = value
    return HTTPException(error.status, detail)


@router.post(
    "",
    response_model=OfflineActionResponse,
    operation_id="submitOfflineAction",
    responses={
        409: {"description": "Key used with another action, or the action no longer applies"},
        410: {"description": "The record or planned activity was deleted"},
        503: {"description": "Another change was in the way; send the same key again"},
    },
)
def submit(
    payload: OfflineActionRequest,
    response: Response,
    actor: Writer,
    database: Database,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> OfflineActionResponse:
    require_owner(actor)
    try:
        result = service.submit(database, actor.user_id, idempotency_key, payload)
    except service.OfflineActionError as error:
        raise _error(error) from error
    except DataError as error:
        raise HTTPException(
            422,
            {
                "code": "value_out_of_range",
                "message": "A value in this entry is out of the allowed range.",
            },
        ) from error
    except (IntegrityError, OperationalError) as error:
        # A deadlock, or a record deleted at this very moment: sending again gives the real answer.
        raise HTTPException(
            503,
            {"code": "try_again", "message": "Another change was in the way. Try again."},
            headers={"Retry-After": "2"},
        ) from error
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result


@router.get(
    "/by-key/{key}",
    response_model=OfflineActionResponse,
    operation_id="getOfflineActionByKey",
    responses={404: {"description": "No action was accepted with this key"}},
)
def by_key(
    key: str,
    actor: Reader,
    database: Database,
    settings: Annotated[Settings, Depends(get_settings)],
) -> OfflineActionResponse:
    if settings.demo_readonly:
        raise_demo_readonly()
    require_owner(actor)
    try:
        return service.find(database, actor.user_id, key)
    except service.OfflineActionError as error:
        raise _error(error) from error
