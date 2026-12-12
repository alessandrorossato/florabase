"""Personal access tokens for the declared stable API (API-001, ADR 0021)."""

import logging
import secrets
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID

from sqlalchemy import Connection, Engine, func, or_, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from florabase.auth.model import LoginThrottle, PersonalAccessToken, User
from florabase.auth.security import token_digest
from florabase.auth.service import (
    LOGIN_THROTTLE_NAMESPACE,
    InvalidCredentialsError,
    _check_throttle,
    _lock_throttle_key,
    _locked_throttle,
    _record_bucket_failure,
    set_auth_timeouts,
    utc_now,
)
from florabase.core.config import Settings

logger = logging.getLogger(__name__)

TOKEN_PREFIX = "fbt_"
TOKEN_HINT_LENGTH = len(TOKEN_PREFIX) + 4
MAX_ACTIVE_TOKENS = 50
LAST_USED_RESOLUTION = timedelta(minutes=5)
FAILURE_KEY_PREFIX = "pat:"
TokenScope = Literal["read", "read_write"]


class TokenLimitError(Exception):
    pass


@dataclass(frozen=True)
class NewPersonalAccessToken:
    token: PersonalAccessToken
    secret: str = field(repr=False)


def is_personal_access_token(raw: str) -> bool:
    return raw.startswith(TOKEN_PREFIX)


def _active(token: PersonalAccessToken, now: datetime) -> bool:
    return token.revoked_at is None and (token.expires_at is None or token.expires_at > now)


def list_tokens(database: Session, user_id: UUID) -> list[PersonalAccessToken]:
    """Unrevoked tokens, expired ones included so the owner can see and remove them."""
    return list(
        database.scalars(
            select(PersonalAccessToken)
            .where(
                PersonalAccessToken.user_id == user_id,
                PersonalAccessToken.revoked_at.is_(None),
            )
            .order_by(PersonalAccessToken.created_at.desc(), PersonalAccessToken.id.desc())
        ).all()
    )


def create_token(
    database: Session,
    user_id: UUID,
    name: str,
    scope: TokenScope,
    expires_in_days: int | None,
) -> NewPersonalAccessToken:
    set_auth_timeouts(database)
    # Lock the owner row so concurrent creations cannot exceed MAX_ACTIVE_TOKENS.
    database.execute(select(User.id).where(User.id == user_id).with_for_update(key_share=True))
    now = utc_now()
    active = database.scalar(
        select(func.count())
        .select_from(PersonalAccessToken)
        .where(
            PersonalAccessToken.user_id == user_id,
            PersonalAccessToken.revoked_at.is_(None),
            or_(PersonalAccessToken.expires_at.is_(None), PersonalAccessToken.expires_at > now),
        )
    )
    if (active or 0) >= MAX_ACTIVE_TOKENS:
        raise TokenLimitError
    secret = TOKEN_PREFIX + secrets.token_urlsafe(32)
    token = PersonalAccessToken(
        user_id=user_id,
        name=name,
        scope=scope,
        token_digest=token_digest(secret),
        token_hint=secret[:TOKEN_HINT_LENGTH],
        created_at=now,
        expires_at=None if expires_in_days is None else now + timedelta(days=expires_in_days),
    )
    database.add(token)
    database.flush()
    logger.info("personal_access_token_created token_id=%s scope=%s", token.id, scope)
    return NewPersonalAccessToken(token=token, secret=secret)


def revoke_token(database: Session, user_id: UUID, token_id: UUID) -> bool:
    set_auth_timeouts(database)
    token = database.scalars(
        select(PersonalAccessToken)
        .where(
            PersonalAccessToken.id == token_id,
            PersonalAccessToken.user_id == user_id,
            PersonalAccessToken.revoked_at.is_(None),
        )
        .with_for_update()
    ).one_or_none()
    if token is None:
        return False
    token.revoked_at = utc_now()
    logger.info("personal_access_token_revoked token_id=%s", token.id)
    return True


def revoke_all_tokens(database: Session, user_id: UUID, now: datetime | None = None) -> int:
    result = database.execute(
        update(PersonalAccessToken)
        .where(
            PersonalAccessToken.user_id == user_id,
            PersonalAccessToken.revoked_at.is_(None),
        )
        .values(revoked_at=now or utc_now())
        .execution_options(synchronize_session=False)
    )
    return int(getattr(result, "rowcount", 0) or 0)


def resolve_token(database: Session, raw: str) -> tuple[User, PersonalAccessToken]:
    now = utc_now()
    token = database.scalars(
        select(PersonalAccessToken).where(PersonalAccessToken.token_digest == token_digest(raw))
    ).one_or_none()
    if token is None or not _active(token, now) or not token.user.enabled or not token.user.owner:
        raise InvalidCredentialsError
    return token.user, token


def _side_session(database: Session) -> Session:
    bind = database.get_bind()
    if not isinstance(bind, Engine | Connection):
        raise SQLAlchemyError("no database bind for a side transaction")
    return Session(bind)


def record_token_use(database: Session, token: PersonalAccessToken) -> None:
    """Refresh last_used_at at most every LAST_USED_RESOLUTION, outside the request transaction.

    A short separate transaction keeps the token row out of the request's locks; a concurrent
    refresh holding the row is skipped rather than waited for.

    shortcut: the side transaction borrows a second pooled connection at most once per token
    every 5 minutes; a burst of first uses can wait on the pool. Move it to a background task
    if token clients ever run many parallel requests.
    """
    now = utc_now()
    if token.last_used_at is not None and token.last_used_at > now - LAST_USED_RESOLUTION:
        return
    try:
        with _side_session(database) as side, side.begin():
            locked = (
                select(PersonalAccessToken.id)
                .where(PersonalAccessToken.id == token.id)
                .with_for_update(skip_locked=True)
                .scalar_subquery()
            )
            side.execute(
                update(PersonalAccessToken)
                .where(
                    PersonalAccessToken.id == locked,
                    or_(
                        PersonalAccessToken.last_used_at.is_(None),
                        PersonalAccessToken.last_used_at <= now - LAST_USED_RESOLUTION,
                    ),
                )
                .values(last_used_at=now)
                .execution_options(synchronize_session=False)
            )
    except SQLAlchemyError:
        logger.warning("personal_access_token_last_used_skipped token_id=%s", token.id)


def failure_key(client_host: str | None) -> str:
    return f"{FAILURE_KEY_PREFIX}{client_host or 'unknown'}"[:64]


def check_token_throttle(database: Session, key: str) -> None:
    """Raise LoginThrottledError while this client is backing off after failed token lookups."""
    _check_throttle(database.get(LoginThrottle, key), utc_now())


def record_token_failure(database: Session, key: str, settings: Settings) -> None:
    """Persist a failed lookup on the request's own connection and commit it.

    Nothing else has run in the request transaction yet, and a second pooled connection per
    failing request would let a flood of bad tokens exhaust the pool.
    """
    try:
        database.rollback()
        set_auth_timeouts(database)
        _lock_throttle_key(database, LOGIN_THROTTLE_NAMESPACE, key)
        throttle = _locked_throttle(database, key)
        _record_bucket_failure(database, key, throttle, utc_now(), settings)
        database.commit()
    except SQLAlchemyError:
        database.rollback()
        logger.warning("personal_access_token_failure_not_recorded")
