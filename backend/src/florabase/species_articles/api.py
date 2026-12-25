from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_database_session
from florabase.enrichment_sources.online_client import (
    OnlineHttpClient,
    OnlineSourceUnavailableError,
)
from florabase.enrichment_sources.online_sources import ARTICLE_DELAY_FACTOR
from florabase.enrichment_sources.service import (
    online_transport_dependency,
    request_delay_dependency,
)
from florabase.species_articles.choice import ArticleChoiceError, choose_article
from florabase.species_articles.fetch import ArticleNotUsableError
from florabase.species_articles.schemas import (
    IdentityAboutResponse,
    IdentityArticlePut,
    IdentityNotesPut,
)
from florabase.species_articles.service import (
    IdentityNotFoundError,
    NotesChangedError,
    get_identity_about,
    put_identity_notes,
)

router = APIRouter(
    prefix="/botanical-identities/{botanical_identity_id}/about",
    tags=["species articles"],
)


def _identity_not_found() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={
            "code": "botanical_identity_not_found",
            "message": "Botanical identity not found",
        },
    )


@router.get(
    "",
    response_model=IdentityAboutResponse,
    operation_id="getIdentityAbout",
    responses={
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_404_NOT_FOUND: {"description": "Botanical identity not found"},
    },
)
def read(
    botanical_identity_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> IdentityAboutResponse:
    try:
        return get_identity_about(database, botanical_identity_id)
    except IdentityNotFoundError as error:
        raise _identity_not_found() from error


@router.put(
    "/article",
    response_model=IdentityAboutResponse,
    operation_id="putIdentityArticle",
    responses={
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_403_FORBIDDEN: {"description": "Request forbidden"},
        status.HTTP_404_NOT_FOUND: {"description": "Botanical identity not found"},
        status.HTTP_409_CONFLICT: {"description": "The article cannot be used"},
        status.HTTP_503_SERVICE_UNAVAILABLE: {"description": "Wikipedia did not answer"},
    },
)
def put_article(
    botanical_identity_id: UUID,
    payload: IdentityArticlePut,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    settings: Annotated[Settings, Depends(get_settings)],
    online_transport: Annotated[
        httpx.AsyncBaseTransport | None, Depends(online_transport_dependency)
    ],
    request_delay: Annotated[float, Depends(request_delay_dependency)],
) -> IdentityAboutResponse:
    require_owner(actor)
    try:
        return choose_article(
            database,
            OnlineHttpClient(
                settings, transport=online_transport, min_request_interval_seconds=request_delay
            ),
            botanical_identity_id,
            payload.language,
            payload.article,
            host_interval_seconds=request_delay * ARTICLE_DELAY_FACTOR,
        )
    except IdentityNotFoundError as error:
        raise _identity_not_found() from error
    except (ArticleChoiceError, ArticleNotUsableError) as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from error
    except OnlineSourceUnavailableError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": error.code, "message": error.message},
        ) from error


@router.put(
    "/notes",
    response_model=IdentityAboutResponse,
    operation_id="putIdentityNotes",
    responses={
        status.HTTP_401_UNAUTHORIZED: {"description": "Authentication required"},
        status.HTTP_403_FORBIDDEN: {"description": "Request forbidden"},
        status.HTTP_404_NOT_FOUND: {"description": "Botanical identity not found"},
        status.HTTP_409_CONFLICT: {"description": "The notes changed after they were read"},
    },
)
def put_notes(
    botanical_identity_id: UUID,
    payload: IdentityNotesPut,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> IdentityAboutResponse:
    require_owner(actor)
    try:
        return put_identity_notes(
            database,
            botanical_identity_id,
            payload.text,
            expected_updated_at=payload.expected_updated_at,
        )
    except IdentityNotFoundError as error:
        raise _identity_not_found() from error
    except NotesChangedError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "identity_notes_changed",
                "message": "The notes were changed after you opened them.",
            },
        ) from error
