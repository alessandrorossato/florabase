import asyncio
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid7

import pytest
from fastapi import HTTPException, Response

from florabase.auth.dependencies import AuthenticatedActor
from florabase.core.config import CookieMode, Environment, Settings
from florabase.external_botany.api import (
    _provider_http_error,
    _require_identity,
    clear_occurrence_grid,
    confirm,
    read_link,
    read_occurrence_grid,
    refresh,
    refresh_occurrence_grid,
    remove_link,
    search,
)
from florabase.external_botany.occurrence_grid import OnlineSourcesDisabledError
from florabase.external_botany.provider import (
    ProviderError,
    ProviderNotFoundError,
    ProviderRateLimitedError,
    ProviderResponseError,
)
from florabase.external_botany.schemas import (
    ExternalTaxonLinkCreate,
    OccurrenceDensityGridResponse,
    TaxonSearchResponse,
)


def settings() -> Settings:
    return Settings(
        _env_file=None,
        environment=Environment.TEST,
        database_url="postgresql+psycopg://test:test@db/test",
        cookie_mode=CookieMode.SECURE,
        cors_origins=[],
        canonical_origin=None,
    )


def actor() -> MagicMock:
    result = MagicMock(spec=AuthenticatedActor)
    result.owner = True
    return result


def test_identity_requirement_and_provider_error_mapping() -> None:
    database = MagicMock()
    identity_id = uuid7()
    with patch("florabase.external_botany.api.get_botanical_identity", return_value=object()):
        _require_identity(database, identity_id)

    with (
        patch("florabase.external_botany.api.get_botanical_identity", return_value=None),
        pytest.raises(HTTPException) as missing,
    ):
        _require_identity(database, identity_id)
    assert missing.value.status_code == 404

    for error, expected_status in (
        (ProviderNotFoundError(), 404),
        (ProviderResponseError(), 502),
        (ProviderRateLimitedError(), 503),
        (ProviderError(), 503),
    ):
        mapped = _provider_http_error(error)
        assert mapped.status_code == expected_status
        assert isinstance(mapped.detail, dict)
        assert mapped.detail["code"] == error.code


def test_search_normalizes_query_and_translates_provider_failure() -> None:
    database = MagicMock()
    provider = MagicMock()
    identity_id = uuid7()
    expected = TaxonSearchResponse(
        provider="gbif",
        query="Acacia acuminata",
        fetched_at="2026-09-09T12:00:00Z",
        from_cache=False,
        stale=False,
        candidates=[],
    )
    with (
        patch("florabase.external_botany.api._require_identity"),
        patch(
            "florabase.external_botany.api.search_taxa",
            AsyncMock(return_value=expected),
        ) as lookup,
    ):
        result = asyncio.run(
            search(identity_id, "  Acacia   acuminata ", actor(), database, provider, settings())
        )
    assert result is expected
    assert lookup.await_args is not None
    assert lookup.await_args.args[2] == "Acacia acuminata"

    with (
        patch("florabase.external_botany.api._require_identity"),
        pytest.raises(HTTPException) as blank,
    ):
        asyncio.run(search(identity_id, "   ", actor(), database, provider, settings()))
    assert blank.value.status_code == 422

    with (
        patch("florabase.external_botany.api._require_identity"),
        patch(
            "florabase.external_botany.api.search_taxa",
            AsyncMock(side_effect=ProviderError("offline")),
        ),
        pytest.raises(HTTPException) as unavailable,
    ):
        asyncio.run(search(identity_id, "Acacia", actor(), database, provider, settings()))
    assert unavailable.value.status_code == 503


def test_read_confirm_refresh_and_remove_link_outcomes() -> None:
    database = MagicMock()
    provider = MagicMock()
    identity_id = uuid7()
    linked = object()
    response = MagicMock()

    with (
        patch("florabase.external_botany.api._require_identity"),
        patch("florabase.external_botany.api.get_link", return_value=None),
    ):
        assert read_link(identity_id, actor(), database, settings()) is None
    with (
        patch("florabase.external_botany.api._require_identity"),
        patch("florabase.external_botany.api.get_link", return_value=linked),
        patch("florabase.external_botany.api.link_response", return_value=response),
    ):
        assert read_link(identity_id, actor(), database, settings()) is response

    with (
        patch("florabase.external_botany.api._require_identity"),
        patch("florabase.external_botany.api.confirm_link", AsyncMock(return_value=linked)),
        patch("florabase.external_botany.api.link_response", return_value=response),
    ):
        result = asyncio.run(
            confirm(
                identity_id,
                ExternalTaxonLinkCreate(external_id="BSJCX", scientific_name="Acacia acuminata"),
                actor(),
                database,
                provider,
                settings(),
            )
        )
    assert result is response

    with (
        patch("florabase.external_botany.api._require_identity"),
        patch(
            "florabase.external_botany.api.confirm_link",
            AsyncMock(side_effect=ProviderNotFoundError()),
        ),
        pytest.raises(HTTPException) as not_found,
    ):
        asyncio.run(
            confirm(
                identity_id,
                ExternalTaxonLinkCreate(external_id="gone", scientific_name="Acacia acuminata"),
                actor(),
                database,
                provider,
                settings(),
            )
        )
    assert not_found.value.status_code == 404

    with (
        patch("florabase.external_botany.api._require_identity"),
        patch("florabase.external_botany.api.get_link", return_value=None),
        pytest.raises(HTTPException) as missing_link,
    ):
        asyncio.run(refresh(identity_id, actor(), database, provider, settings()))
    assert missing_link.value.status_code == 404

    with (
        patch("florabase.external_botany.api._require_identity"),
        patch("florabase.external_botany.api.get_link", return_value=linked),
        patch("florabase.external_botany.api.refresh_link", AsyncMock(return_value=linked)),
        patch("florabase.external_botany.api.link_response", return_value=response),
    ):
        assert (
            asyncio.run(refresh(identity_id, actor(), database, provider, settings())) is response
        )

    with (
        patch("florabase.external_botany.api._require_identity"),
        patch("florabase.external_botany.api.unlink", return_value=False),
        pytest.raises(HTTPException) as absent,
    ):
        remove_link(identity_id, actor(), database)
    assert absent.value.status_code == 404

    with (
        patch("florabase.external_botany.api._require_identity"),
        patch("florabase.external_botany.api.unlink", return_value=True),
    ):
        removed = remove_link(identity_id, actor(), database)
    assert removed.status_code == 204


def test_occurrence_grid_requires_confirmed_link_without_provider_query() -> None:
    identity_id = uuid7()
    database = MagicMock()
    provider = MagicMock()
    with (
        patch("florabase.external_botany.api._require_identity"),
        patch("florabase.external_botany.api.get_link", return_value=None),
        pytest.raises(HTTPException) as missing,
    ):
        asyncio.run(refresh_occurrence_grid(identity_id, actor(), database, provider, settings()))
    assert missing.value.status_code == 409
    provider.occurrence_count.assert_not_called()
    provider.occurrence_mvt_tile.assert_not_called()


def test_occurrence_grid_handlers_are_local_explicit_and_owner_guarded() -> None:
    identity_id, database = uuid7(), MagicMock()
    linked = MagicMock(external_id="Q2M4")
    grid = OccurrenceDensityGridResponse(online_sources_enabled=True)
    response = Response()
    with (
        patch("florabase.external_botany.api._require_occurrence_link", return_value=linked),
        patch("florabase.external_botany.api.occurrence_grid.read", return_value=grid) as read,
    ):
        assert (
            read_occurrence_grid(identity_id, actor(), database, response, include_cells=False)
            is grid
        )
    assert response.headers["cache-control"] == "private, no-store"
    read.assert_called_once_with(database, linked, include_cells=False)

    provider = MagicMock()
    with (
        patch("florabase.external_botany.api._require_occurrence_link", return_value=linked),
        patch(
            "florabase.external_botany.api.occurrence_grid.refresh",
            AsyncMock(return_value=grid),
        ) as refresh_grid,
    ):
        assert (
            asyncio.run(
                refresh_occurrence_grid(identity_id, actor(), database, provider, settings())
            )
            is grid
        )
    refresh_grid.assert_awaited_once_with(database, provider, linked)

    for error, expected_status, expected_code in (
        (ProviderRateLimitedError(), 503, "provider_rate_limited"),
        (OnlineSourcesDisabledError("off"), 409, "online_sources_disabled"),
    ):
        with (
            patch("florabase.external_botany.api._require_occurrence_link", return_value=linked),
            patch(
                "florabase.external_botany.api.occurrence_grid.refresh",
                AsyncMock(side_effect=error),
            ),
            pytest.raises(HTTPException) as failed,
        ):
            asyncio.run(
                refresh_occurrence_grid(identity_id, actor(), database, provider, settings())
            )
        assert failed.value.status_code == expected_status
        assert isinstance(failed.value.detail, dict)
        assert failed.value.detail["code"] == expected_code

    demo = settings().model_copy(update={"demo_readonly": True})
    with (
        patch("florabase.external_botany.api.occurrence_grid.refresh") as refresh_grid,
        pytest.raises(HTTPException) as demo_refused,
    ):
        asyncio.run(refresh_occurrence_grid(identity_id, actor(), database, provider, demo))
    assert demo_refused.value.status_code == 403
    refresh_grid.assert_not_called()

    with (
        patch("florabase.external_botany.api._require_occurrence_link", return_value=linked),
        patch("florabase.external_botany.api.occurrence_grid.clear") as clear_grid,
    ):
        assert clear_occurrence_grid(identity_id, actor(), database).status_code == 204
    clear_grid.assert_called_once_with(database, linked)
