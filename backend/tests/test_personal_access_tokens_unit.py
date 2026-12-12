"""Unit coverage for personal access token helpers (API-001); PostgreSQL paths: integration."""

from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import pytest
from sqlalchemy.exc import SQLAlchemyError

from florabase.auth import tokens
from florabase.auth.model import PersonalAccessToken
from florabase.auth.security import token_digest
from florabase.auth.service import InvalidCredentialsError, utc_now


def test_prefix_and_failure_key() -> None:
    assert tokens.is_personal_access_token("fbt_abc")
    assert not tokens.is_personal_access_token("session")
    assert tokens.failure_key(None) == "pat:unknown"
    assert len(tokens.failure_key("x" * 200)) == 64


def test_create_token_stores_only_the_digest_and_enforces_the_limit() -> None:
    database = MagicMock()
    database.scalar.return_value = 0
    created = tokens.create_token(database, uuid4(), "script", "read", 30)
    assert created.secret.startswith("fbt_")
    assert created.token.token_digest == token_digest(created.secret)
    assert created.token.token_hint == created.secret[: tokens.TOKEN_HINT_LENGTH]
    assert created.token.expires_at is not None
    assert created.secret not in repr(created)
    database.add.assert_called_once_with(created.token)

    database.scalar.return_value = tokens.MAX_ACTIVE_TOKENS
    with pytest.raises(tokens.TokenLimitError):
        tokens.create_token(database, uuid4(), "script", "read", None)


def test_revoke_token_and_revoke_all() -> None:
    database = MagicMock()
    database.scalars.return_value.one_or_none.return_value = None
    assert tokens.revoke_token(database, uuid4(), uuid4()) is False
    token = SimpleNamespace(id=uuid4(), revoked_at=None)
    database.scalars.return_value.one_or_none.return_value = token
    assert tokens.revoke_token(database, uuid4(), token.id) is True
    assert token.revoked_at is not None

    database.execute.return_value = SimpleNamespace(rowcount=3)
    assert tokens.revoke_all_tokens(database, uuid4()) == 3
    database.scalars.return_value.all.return_value = [token]
    assert tokens.list_tokens(database, uuid4()) == [token]


def test_resolve_token_refuses_inactive_tokens_and_non_owners() -> None:
    now = utc_now()
    owner = SimpleNamespace(enabled=True, owner=True)
    database = MagicMock()

    def resolve(token: object) -> object:
        database.scalars.return_value.one_or_none.return_value = token
        return tokens.resolve_token(database, "fbt_secret")

    good = SimpleNamespace(revoked_at=None, expires_at=None, user=owner)
    assert resolve(good) == (owner, good)
    for bad in (
        None,
        SimpleNamespace(revoked_at=now, expires_at=None, user=owner),
        SimpleNamespace(revoked_at=None, expires_at=now - timedelta(seconds=1), user=owner),
        SimpleNamespace(
            revoked_at=None, expires_at=None, user=SimpleNamespace(enabled=False, owner=True)
        ),
        SimpleNamespace(
            revoked_at=None, expires_at=None, user=SimpleNamespace(enabled=True, owner=False)
        ),
    ):
        with pytest.raises(InvalidCredentialsError):
            resolve(bad)


def test_record_token_use_skips_recent_use_and_survives_database_errors() -> None:
    database = MagicMock()
    recent = PersonalAccessToken(id=uuid4(), last_used_at=utc_now())
    tokens.record_token_use(database, recent)
    database.get_bind.assert_not_called()

    stale = PersonalAccessToken(id=uuid4(), last_used_at=None)
    database.get_bind.return_value = object()  # not an Engine/Connection
    tokens.record_token_use(database, stale)  # logged, not raised

    side = MagicMock()
    with patch.object(tokens, "_side_session", return_value=side):
        tokens.record_token_use(database, stale)
    side.__enter__.return_value.execute.assert_called_once()


def test_record_token_failure_commits_or_rolls_back() -> None:
    database = MagicMock()
    with (
        patch.object(tokens, "_lock_throttle_key"),
        patch.object(tokens, "_locked_throttle", return_value=None),
        patch.object(tokens, "_record_bucket_failure") as record,
    ):
        tokens.record_token_failure(database, "pat:1.2.3.4", MagicMock())
        record.assert_called_once()
        database.commit.assert_called_once()

        record.side_effect = SQLAlchemyError("down")
        database.reset_mock()
        tokens.record_token_failure(database, "pat:1.2.3.4", MagicMock())
        database.commit.assert_not_called()
        assert database.rollback.call_count == 2

    database = MagicMock()
    database.get.return_value = None
    tokens.check_token_throttle(database, "pat:1.2.3.4")
