from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid7

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import inspect as sa_inspect
from starlette.requests import Request

from florabase.auth.demo_readonly import (
    DEMO_EXTERNAL_LOOKUP_DISABLED_CODE,
    DEMO_MARKER_FILENAME,
    DEMO_MARKER_TOKEN,
    DEMO_READONLY_CODE,
    DEMO_READONLY_MESSAGE,
    DEMO_STARTUP_WARNING,
    DEMO_VISITOR_DISPLAY_NAME,
    EPHEMERAL_DEMO_SESSION_ID,
    DemoMarkerError,
    demo_thumbnail_headers,
    resolve_demo_actor,
    verify_demo_marker,
)
from florabase.auth.dependencies import require_authenticated_actor, require_csrf
from florabase.auth.model import User
from florabase.core.config import CookieMode, Environment, Settings, get_settings
from florabase.db import release_schema
from florabase.db.session import get_database_session
from florabase.external_botany.api import get_provider
from florabase.external_botany.model import ExternalProviderCache, ExternalTaxonLink
from florabase.main import create_app


def _write_demo_marker(root: Path, content: str = DEMO_MARKER_TOKEN) -> Path:
    marker = root / DEMO_MARKER_FILENAME
    marker.write_text(f"{content}\n", encoding="ascii")
    return marker


def _demo_settings(tmp_path: Path, *, demo_readonly: bool = True) -> Settings:
    return Settings.model_validate(
        {
            "environment": Environment.PRODUCTION,
            "database_url": "postgresql+psycopg://test:test@db/test",
            "canonical_origin": "https://demo.example.org",
            "cors_origins": [],
            "cookie_mode": CookieMode.SECURE,
            "attachment_storage_root": str(tmp_path),
            "references_setup": "off",
            "demo_readonly": demo_readonly,
        }
    )


def _owner_user() -> User:
    return User(
        id=uuid7(),
        login_name="golden-owner",
        display_name="Golden Owner",
        password_hash="encoded",
        enabled=True,
        owner=True,
    )


def test_demo_settings_default_off_and_marker_guard(tmp_path: Path) -> None:
    standard = _demo_settings(tmp_path, demo_readonly=False)
    assert standard.demo_readonly is False
    assert not hasattr(standard, "workers")

    # Missing marker refused.
    with pytest.raises(DemoMarkerError, match="missing demo marker"):
        verify_demo_marker(tmp_path)

    # Wrong token refused.
    _write_demo_marker(tmp_path, "wrong-token")
    with pytest.raises(DemoMarkerError, match="invalid demo marker"):
        verify_demo_marker(tmp_path)

    # Symlink marker refused.
    target = tmp_path / "real-marker"
    target.write_text(f"{DEMO_MARKER_TOKEN}\n", encoding="ascii")
    (tmp_path / DEMO_MARKER_FILENAME).unlink()
    (tmp_path / DEMO_MARKER_FILENAME).symlink_to(target)
    with pytest.raises(DemoMarkerError, match="missing demo marker"):
        verify_demo_marker(tmp_path)

    # Valid regular marker file accepted.
    (tmp_path / DEMO_MARKER_FILENAME).unlink()
    marker = _write_demo_marker(tmp_path)
    assert verify_demo_marker(tmp_path) == marker


def test_demo_lifespan_refuses_without_marker_and_warns_when_accepted(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    settings = _demo_settings(tmp_path, demo_readonly=True)
    with patch("florabase.main.get_settings", return_value=settings):
        app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings

    with (
        pytest.raises(DemoMarkerError, match="missing demo marker"),
        TestClient(app, base_url="https://demo.example.org"),
    ):
        pass

    _write_demo_marker(tmp_path)
    with TestClient(app, base_url="https://demo.example.org") as client:
        assert client.get("/api/v1/system/info").status_code == 200
    captured = capsys.readouterr()
    assert DEMO_STARTUP_WARNING in (captured.err + captured.out)


def test_uvicorn_workers_and_demo_marker_in_release_schema_serve(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert release_schema.uvicorn_workers_from_environment({}) == 1
    assert release_schema.uvicorn_workers_from_environment({"FLORABASE_WORKERS": "  "}) == 1
    assert release_schema.uvicorn_workers_from_environment({"FLORABASE_WORKERS": "4"}) == 4

    for bad in ("0", "9", "-2", "abc"):
        with pytest.raises(release_schema.SchemaError, match="FLORABASE_WORKERS"):
            release_schema.uvicorn_workers_from_environment({"FLORABASE_WORKERS": bad})

    assert release_schema.demo_readonly_from_environment({}) is False
    assert (
        release_schema.demo_readonly_from_environment({"FLORABASE_DEMO_READONLY": "false"}) is False
    )
    assert (
        release_schema.demo_readonly_from_environment({"FLORABASE_DEMO_READONLY": "true"}) is True
    )
    with pytest.raises(release_schema.SchemaError, match="FLORABASE_DEMO_READONLY"):
        release_schema.demo_readonly_from_environment({"FLORABASE_DEMO_READONLY": "maybe"})

    scripts = MagicMock()
    scripts.get_heads.return_value = ["head_rev"]
    engine = MagicMock()
    connection = MagicMock()
    engine.connect.return_value.__enter__.return_value = connection
    context = MagicMock()
    context.get_current_heads.return_value = ("head_rev",)
    exec_server = MagicMock()

    monkeypatch.setattr(
        "florabase.db.release_schema.ScriptDirectory.from_config", lambda _: scripts
    )
    monkeypatch.setattr(release_schema, "get_readiness_engine", lambda: engine)
    monkeypatch.setattr("florabase.db.release_schema.MigrationContext.configure", lambda _: context)
    monkeypatch.setattr("florabase.db.release_schema.os.execvp", exec_server)
    monkeypatch.setenv("FLORABASE_WORKERS", "3")
    monkeypatch.setenv("FLORABASE_DEMO_READONLY", "true")
    monkeypatch.setenv("FLORABASE_ATTACHMENT_STORAGE_ROOT", str(tmp_path))
    monkeypatch.setattr("sys.argv", ["release_schema", "serve"])

    # Without demo marker, serve refuses before execvp.
    assert release_schema.main() == 1
    assert "missing demo marker" in capsys.readouterr().err
    exec_server.assert_not_called()

    # With demo marker, serve logs loud warning and launches with --workers 3.
    _write_demo_marker(tmp_path)
    assert release_schema.main() == 0
    assert DEMO_STARTUP_WARNING in capsys.readouterr().err
    program, arguments = exec_server.call_args.args
    assert program == "uvicorn"
    assert "--workers" in arguments
    assert arguments[arguments.index("--workers") + 1] == "3"


def test_demo_readonly_neutral_session_empty_devices_and_thumbnail_headers(tmp_path: Path) -> None:
    _write_demo_marker(tmp_path)
    settings = _demo_settings(tmp_path, demo_readonly=True)
    owner = _owner_user()
    database = MagicMock()
    database.scalars.return_value.one_or_none.return_value = owner

    with patch("florabase.main.get_settings", return_value=settings):
        app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_database_session] = lambda: database

    with TestClient(app, base_url="https://demo.example.org") as client:
        info = client.get("/api/v1/system/info")
        assert info.status_code == 200
        assert info.json()["capabilities"] == [
            "device-auth",
            "field-capture",
            "field-capture-drafts",
            "history-dates",
            "identity-cover-copy",
            "media-hide",
            "offline-actions",
            "offline-actions-material",
            "offline-details",
            "taxon-pages",
            "schedule-routines",
            "demo-readonly",
        ]

        session = client.get("/api/v1/auth/session")
        assert session.status_code == 200
        assert session.headers["cache-control"] == "no-store"
        assert session.json() == {
            "user_id": str(EPHEMERAL_DEMO_SESSION_ID),
            "login_name": "",
            "display_name": DEMO_VISITOR_DISPLAY_NAME,
            "owner": False,
            "canonical_origin": "https://demo.example.org",
            "demo_readonly": True,
            "online_enrichment_prompt_needed": False,
        }
        assert "golden-owner" not in session.text

        devices = client.get("/api/v1/auth/device-sessions")
        assert devices.status_code == 200
        assert devices.headers["cache-control"] == "no-store"
        assert devices.json() == {"items": []}

        preflight = client.options("/api/v1/system/info")
        assert preflight.status_code != 403

    database.add.assert_not_called()
    database.commit.assert_not_called()

    demo_headers = demo_thumbnail_headers('"etag-1"', demo_readonly=True)
    assert demo_headers["Cache-Control"] == "public, max-age=86400"
    assert "Vary" not in demo_headers

    private_headers = demo_thumbnail_headers('"etag-1"', demo_readonly=False)
    assert private_headers["Cache-Control"] == "private, max-age=86400, must-revalidate"
    assert private_headers["Vary"] == "Cookie"


def test_demo_readonly_external_botany_gets_are_cache_only_and_never_call_provider(
    tmp_path: Path,
) -> None:
    _write_demo_marker(tmp_path)
    settings = _demo_settings(tmp_path, demo_readonly=True)
    owner = _owner_user()
    identity_id = uuid7()
    link = ExternalTaxonLink(
        identity_scientific_name="Aloe dichotoma",
        id=uuid7(),
        botanical_identity_id=identity_id,
        provider="gbif",
        external_id="2777724",
        scientific_name="Aloe dichotoma",
        canonical_name="Aloe dichotoma",
        rank="SPECIES",
        taxonomic_status="ACCEPTED",
    )
    database = MagicMock()
    database.scalars.return_value.one_or_none.return_value = owner
    database.get.return_value = None

    provider = MagicMock()
    provider.provider_id = "gbif"
    provider.search_payload = AsyncMock()
    provider.occurrence_count = AsyncMock()
    provider.occurrence_mvt_tile = AsyncMock()

    with patch("florabase.main.get_settings", return_value=settings):
        app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_database_session] = lambda: database
    app.dependency_overrides[get_provider] = lambda: provider

    with (
        patch("florabase.external_botany.api.get_botanical_identity", return_value=object()),
        patch("florabase.external_botany.api.get_link", return_value=link),
        TestClient(app, base_url="https://demo.example.org") as client,
    ):
        # 1. External search cache miss -> 403, no provider call, no DB write.
        search_miss = client.get(
            f"/api/v1/botanical-identities/{identity_id}/external-taxa/search?query=Aloe"
        )
        assert search_miss.status_code == 403
        assert search_miss.json()["detail"]["code"] == DEMO_EXTERNAL_LOOKUP_DISABLED_CODE
        provider.search_payload.assert_not_awaited()
        database.execute.assert_not_called()

        # 2. External search cache hit -> 200 from cache, no provider call.
        cached = ExternalProviderCache(
            provider="gbif",
            resource_key="match-v2-colxr:cached",
            fetched_at=datetime.now(UTC),
            payload={"results": []},
        )
        database.get.return_value = cached
        provider.normalize_search.return_value = []
        search_hit = client.get(
            f"/api/v1/botanical-identities/{identity_id}/external-taxa/search?query=Aloe"
        )
        assert search_hit.status_code == 200
        assert search_hit.json()["from_cache"] is True
        provider.search_payload.assert_not_awaited()

        # 3. Retired occurrence summary/tile proxies are gone; nothing reaches the provider.
        for retired in ("occurrence-map/summary", "occurrence-map/tiles/2/1/1.png"):
            gone = client.get(f"/api/v1/botanical-identities/{identity_id}/{retired}")
            assert gone.status_code == 404
        provider.occurrence_count.assert_not_awaited()
        provider.occurrence_mvt_tile.assert_not_awaited()
        assert sorted(path for path in tmp_path.rglob("*") if path.is_file()) == [
            tmp_path / DEMO_MARKER_FILENAME
        ]


def test_demo_readonly_returns_503_when_no_owner_exists() -> None:
    database = MagicMock()
    database.scalars.return_value.one_or_none.return_value = None
    with pytest.raises(HTTPException) as exc:
        resolve_demo_actor(database)
    assert exc.value.status_code == 503


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/v1/auth/login"),
        ("POST", "/api/v1/auth/password"),
        ("POST", "/api/v1/auth/csrf"),
        ("POST", "/api/v1/auth/logout"),
        ("POST", "/api/v1/auth/device-sessions"),
        ("POST", "/api/v1/plants"),
        ("PUT", "/api/v1/botanical-identities/00000000-0000-0000-0000-000000000001"),
        ("PATCH", "/api/v1/media/00000000-0000-0000-0000-000000000001"),
        ("DELETE", "/api/v1/locations/00000000-0000-0000-0000-000000000001"),
    ],
)
def test_demo_readonly_middleware_rejects_all_mutations(
    tmp_path: Path, method: str, path: str
) -> None:
    _write_demo_marker(tmp_path)
    settings = _demo_settings(tmp_path, demo_readonly=True)
    with patch("florabase.main.get_settings", return_value=settings):
        app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings

    with TestClient(app, base_url="https://demo.example.org") as client:
        response = client.request(method, path)

    assert response.status_code == 403
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "detail": {
            "code": DEMO_READONLY_CODE,
            "message": DEMO_READONLY_MESSAGE,
        }
    }


def test_demo_readonly_dependency_defense_in_depth_and_transient_session(tmp_path: Path) -> None:
    settings = _demo_settings(tmp_path, demo_readonly=True)
    owner = _owner_user()
    database = MagicMock()
    database.scalars.return_value.one_or_none.return_value = owner

    post_request = Request(
        {"type": "http", "method": "POST", "path": "/api/v1/plants", "headers": []}
    )
    with pytest.raises(HTTPException) as auth_exc:
        require_authenticated_actor(post_request, database, settings)
    assert auth_exc.value.status_code == 403
    auth_detail: object = auth_exc.value.detail
    assert auth_detail == {
        "code": DEMO_READONLY_CODE,
        "message": DEMO_READONLY_MESSAGE,
    }

    actor = resolve_demo_actor(database)
    assert sa_inspect(actor.session).transient is True  # type: ignore[attr-defined]

    get_request = Request(
        {"type": "http", "method": "GET", "path": "/api/v1/plants", "headers": []}
    )
    with pytest.raises(HTTPException) as csrf_exc:
        require_csrf(get_request, actor, settings, "fake-csrf")
    assert csrf_exc.value.status_code == 403
    csrf_detail: object = csrf_exc.value.detail
    assert csrf_detail == {
        "code": DEMO_READONLY_CODE,
        "message": DEMO_READONLY_MESSAGE,
    }

    # Verify default production mode stays untouched (401 without cookie).
    standard = _demo_settings(tmp_path, demo_readonly=False)
    with pytest.raises(HTTPException) as std_exc:
        require_authenticated_actor(get_request, database, standard)
    assert std_exc.value.status_code == 401


# DEMO-003: Exhaustive classification of every GET route on /api/v1.
# Adding a new GET route without auditing and classifying it here fails CI automatically.
DEMO_GET_ROUTE_CLASSIFICATIONS: dict[str, str] = {
    "/api/v1/acquisitions": "public_read",
    "/api/v1/acquisitions/accession-preview": "public_read",
    "/api/v1/acquisitions/{acquisition_id}": "public_read",
    "/api/v1/application-settings": "public_read",
    "/api/v1/attachments/{attachment_id}": "demo_blocked",
    "/api/v1/attachments/{attachment_id}/content": "public_read",
    "/api/v1/auth/device-sessions": "demo_empty",
    "/api/v1/auth/session": "demo_neutral_session",
    "/api/v1/auth/tokens": "demo_empty",
    "/api/v1/botanical-identities": "public_read",
    "/api/v1/botanical-identities/common-names/unlabelled": "public_read",
    "/api/v1/botanical-identities/kew-synonym-matches": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/collection": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/cover-image": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/cover-image/thumbnail": "demo_thumbnail",
    "/api/v1/botanical-identities/{botanical_identity_id}/external-taxa/search": "demo_cache_only",
    "/api/v1/botanical-identities/{botanical_identity_id}/external-taxon-link": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/occurrence-map/grid": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/profile": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/profile/enrichment/wcvp": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/profile/native-ranges": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/reconciliation": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/synonyms": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/usage": "public_read",
    "/api/v1/botanical-identities/{botanical_identity_id}/about": "public_read",
    "/api/v1/botanical-identities/{identity_id}/enrichment-sources": "public_read",
    "/api/v1/botanical-identities/{identity_id}/enrichment-sources/diagnostics": "demo_blocked",
    "/api/v1/botanical-identities/{identity_id}/native-range-enrichment/areas": "public_read",
    "/api/v1/botanical-identities/{identity_id}/native-range-enrichment/kew-data": "public_read",
    "/api/v1/botanical-identities/{identity_id}/native-range-enrichment/proposals": "public_read",
    (
        "/api/v1/botanical-identities/{identity_id}/native-range-enrichment/proposals/{proposal_id}"
    ): "public_read",
    "/api/v1/botanical-identities/{identity_id}/native-range-enrichment/source": "public_read",
    "/api/v1/botanical-identities/{identity_id}/native-range-enrichment/taxa": "public_read",
    "/api/v1/botanical-identities/{identity_id}/taxonomy": "public_read",
    "/api/v1/botanical-identities/{identity_id}/taxonomy/candidates": "public_read",
    "/api/v1/collection-photos/local/{photo_id}/thumbnail": "demo_thumbnail",
    "/api/v1/collection-records/{target_type}/{target_id}/photos": "public_read",
    "/api/v1/collection-records/{target_type}/{target_id}/primary-photo": "public_read",
    "/api/v1/crosses": "public_read",
    "/api/v1/crosses/{cross_id}": "public_read",
    "/api/v1/cutting-operations/{receipt_id}/reversal": "public_read",
    "/api/v1/dashboard": "public_read",
    "/api/v1/enrichment-sources": "public_read",
    "/api/v1/enrichment-sources/online": "public_read",
    "/api/v1/enrichment/identities": "public_read",
    "/api/v1/enrichment/review": "public_read",
    "/api/v1/events": "public_read",
    "/api/v1/events/rooting-observations": "public_read",
    "/api/v1/events/{event_id}": "public_read",
    "/api/v1/explore/native-ranges/identities": "public_read",
    "/api/v1/explore/native-ranges/identities/{identity_id}": "public_read",
    "/api/v1/explore/native-ranges/overview": "public_read",
    "/api/v1/explore/native-ranges/selection": "public_read",
    "/api/v1/explore/native-ranges/territories/identities": "public_read",
    "/api/v1/explore/species-distribution/identities": "public_read",
    "/api/v1/explore/species-distribution/identities/{identity_id}": "public_read",
    "/api/v1/explore/taxonomy/candidates": "public_read",
    "/api/v1/explore/taxonomy/nodes/{source_taxon_id}": "public_read",
    "/api/v1/explore/taxonomy/tree": "public_read",
    "/api/v1/exports/full.zip": "demo_blocked",
    "/api/v1/exports/full/summary": "demo_blocked",
    "/api/v1/exports/{kind}.csv": "demo_blocked",
    "/api/v1/external-parents": "public_read",
    "/api/v1/external-parents/{parent_id}": "public_read",
    "/api/v1/field-captures/drafts": "demo_blocked",
    "/api/v1/field-captures/drafts/{draft_id}": "demo_blocked",
    "/api/v1/geographic-places": "public_read",
    "/api/v1/geographic-places/{place_id}": "public_read",
    "/api/v1/harvest-inventory": "public_read",
    "/api/v1/harvest-inventory/{inventory_id}": "public_read",
    "/api/v1/harvest-inventory/{inventory_id}/dispositions": "public_read",
    "/api/v1/harvest-inventory/{record_id}/moves": "public_read",
    "/api/v1/harvest-seed-conversions": "public_read",
    "/api/v1/harvest-seed-conversions/{conversion_id}/reversal": "public_read",
    "/api/v1/harvests": "public_read",
    "/api/v1/harvests/{harvest_id}": "public_read",
    "/api/v1/health": "public_read",
    "/api/v1/history": "public_read",
    "/api/v1/imports/examples/{kind}.csv": "public_read",
    "/api/v1/imports/formats/{kind}": "public_read",
    "/api/v1/imports/templates/{kind}.csv": "public_read",
    "/api/v1/lineage/identities/{identity_id}/graph": "public_read",
    "/api/v1/lineage/{kind}/{item_id}": "public_read",
    "/api/v1/lineage/{kind}/{item_id}/children": "public_read",
    "/api/v1/locations": "public_read",
    "/api/v1/locations/{location_id}": "public_read",
    "/api/v1/media-assets": "public_read",
    "/api/v1/media-assets/{asset_id}": "public_read",
    "/api/v1/media-assets/{asset_id}/thumbnail": "demo_thumbnail",
    "/api/v1/media-targets/{target_type}": "public_read",
    "/api/v1/offline-actions/by-key/{key}": "demo_blocked",
    "/api/v1/offline/details": "public_read",
    "/api/v1/openapi-public.json": "public_read",
    "/api/v1/orders": "public_read",
    "/api/v1/orders/{order_id}": "public_read",
    "/api/v1/orders/{order_id}/seed-lot-choices": "public_read",
    "/api/v1/plant-groups": "public_read",
    "/api/v1/plant-groups/{plant_group_id}": "public_read",
    "/api/v1/plant-groups/{plant_group_id}/events": "public_read",
    "/api/v1/plant-groups/{plant_group_id}/lineage": "public_read",
    "/api/v1/plant-groups/{record_id}/delete-preview": "demo_blocked",
    "/api/v1/plant-groups/{record_id}/identifications": "public_read",
    "/api/v1/plant-groups/{record_id}/moves": "public_read",
    "/api/v1/plant-groups/{record_id}/pedigree": "public_read",
    "/api/v1/plant-groups/{result_id}/creation-reversal": "public_read",
    "/api/v1/plants": "public_read",
    "/api/v1/plants/{plant_id}": "public_read",
    "/api/v1/plants/{plant_id}/events": "public_read",
    "/api/v1/plants/{plant_id}/lineage": "public_read",
    "/api/v1/plants/{plant_id}/reintegration": "public_read",
    "/api/v1/plants/{record_id}/delete-preview": "demo_blocked",
    "/api/v1/plants/{record_id}/identifications": "public_read",
    "/api/v1/plants/{record_id}/moves": "public_read",
    "/api/v1/plants/{record_id}/pedigree": "public_read",
    "/api/v1/plants/{result_id}/creation-reversal": "public_read",
    "/api/v1/propagation-attempts": "public_read",
    "/api/v1/propagation-attempts/{attempt_id}": "public_read",
    "/api/v1/propagation-attempts/{attempt_id}/lineage": "public_read",
    "/api/v1/propagation-attempts/{attempt_id}/propagation-summary": "public_read",
    "/api/v1/provenance-sites": "public_read",
    "/api/v1/provenance-sites/map": "public_read",
    "/api/v1/provenance-sites/{site_id}": "public_read",
    "/api/v1/ready": "public_read",
    "/api/v1/reference-catalog/wfo/families": "public_read",
    "/api/v1/reference-catalog/wfo/families/{family_id}/genera": "public_read",
    "/api/v1/reference-catalog/wfo/genera/{genus_id}/taxa": "public_read",
    "/api/v1/reference-catalog/wfo/search": "public_read",
    "/api/v1/saved-views": "public_read",
    "/api/v1/schedule": "public_read",
    "/api/v1/schedule/expected": "public_read",
    "/api/v1/schedule/routines": "public_read",
    "/api/v1/schedule/routines/{routine_id}": "public_read",
    "/api/v1/schedule/targets/{kind}": "public_read",
    "/api/v1/schedule/targets/{kind}/{identifier}": "public_read",
    "/api/v1/schedule/{identifier}": "public_read",
    "/api/v1/search": "public_read",
    "/api/v1/seed-lots": "public_read",
    "/api/v1/seed-lots/{record_id}/delete-preview": "demo_blocked",
    "/api/v1/seed-lots/{record_id}/identifications": "public_read",
    "/api/v1/seed-lots/{record_id}/moves": "public_read",
    "/api/v1/seed-lots/{record_id}/pedigree": "public_read",
    "/api/v1/seed-lots/{seed_lot_id}": "public_read",
    "/api/v1/seed-lots/{seed_lot_id}/lineage": "public_read",
    "/api/v1/sourcing/summary": "public_read",
    "/api/v1/sowings": "public_read",
    "/api/v1/sowings/{record_id}/delete-preview": "demo_blocked",
    "/api/v1/sowings/{record_id}/moves": "public_read",
    "/api/v1/sowings/{result_id}/creation-reversal": "public_read",
    "/api/v1/sowings/{sowing_id}": "public_read",
    "/api/v1/sowings/{sowing_id}/germination": "public_read",
    "/api/v1/sowings/{sowing_id}/propagation-summary": "public_read",
    "/api/v1/suppliers": "public_read",
    "/api/v1/suppliers/{supplier_id}": "public_read",
    "/api/v1/system/info": "public_read",
    "/api/v1/system/references": "public_read",
    "/api/v1/taxa/{wfo_id}": "public_read",
    "/api/v1/towns": "public_read",
    "/api/v1/vegetative-lots": "public_read",
    "/api/v1/vegetative-lots/{lot_id}": "public_read",
    "/api/v1/vegetative-lots/{lot_id}/lineage": "public_read",
    "/api/v1/vegetative-lots/{record_id}/delete-preview": "demo_blocked",
    "/api/v1/vegetative-lots/{record_id}/identifications": "public_read",
    "/api/v1/vegetative-lots/{record_id}/moves": "public_read",
}


def test_every_get_route_is_classified_for_demo_mode(tmp_path: Path) -> None:
    """Fail CI whenever a GET route is added without a DEMO-003 classification."""
    settings = _demo_settings(tmp_path, demo_readonly=False)
    with patch("florabase.main.get_settings", return_value=settings):
        app = create_app()
    paths = app.openapi().get("paths", {})
    actual = {
        path
        for path, operations in paths.items()
        if isinstance(operations, dict) and "get" in operations and path.startswith("/api/v1")
    }
    expected = set(DEMO_GET_ROUTE_CLASSIFICATIONS)
    unclassified = sorted(actual - expected)
    stale = sorted(expected - actual)
    assert not unclassified, f"Unclassified GET routes in DEMO-003 audit: {unclassified}"
    assert not stale, f"Stale GET routes in DEMO-003 audit: {stale}"


def test_demo_blocked_get_routes_return_403(tmp_path: Path) -> None:
    """Every route classified as demo_blocked returns 403 demo_read_only in demo mode."""
    settings = _demo_settings(tmp_path, demo_readonly=True)
    _write_demo_marker(tmp_path)
    owner = _owner_user()
    database = MagicMock()
    database.scalars.return_value.one_or_none.return_value = owner

    with patch("florabase.main.get_settings", return_value=settings):
        app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_database_session] = lambda: database

    sample_id = str(uuid7())
    with TestClient(app, base_url="https://demo.example.org") as client:
        for template, classification in sorted(DEMO_GET_ROUTE_CLASSIFICATIONS.items()):
            if classification != "demo_blocked":
                continue
            path = (
                template.replace("{kind}", "plants")
                .replace("{attachment_id}", sample_id)
                .replace("{identity_id}", sample_id)
                .replace("{draft_id}", sample_id)
                .replace("{record_id}", sample_id)
            )
            response = client.get(path)
            assert response.status_code == 403, (
                f"Expected 403 for {path}, got {response.status_code}"
            )
            assert response.json()["detail"]["code"] == DEMO_READONLY_CODE, path


@pytest.mark.parametrize("demo_readonly", [True, False])
def test_thumbnail_endpoints_skip_row_locks_only_in_demo_mode(
    tmp_path: Path, demo_readonly: bool
) -> None:
    """H5: skip FOR UPDATE row locks on thumbnail GETs only in demo_readonly mode."""
    from florabase.collection_photos import api as cp_api
    from florabase.media import api as media_api
    from florabase.media import service as media_service

    settings = _demo_settings(tmp_path, demo_readonly=demo_readonly)
    asset = MagicMock(id=uuid7(), attachment_id=uuid7())
    attachment = MagicMock(
        id=asset.attachment_id, sha256="abc", storage_key="k", byte_size=10, state="active"
    )
    photo_row = MagicMock(media_asset_id=asset.id)
    storage = MagicMock()
    actor = MagicMock()

    # 1. GET /media-assets/{asset_id}/thumbnail
    db1 = MagicMock()
    db1.get.return_value = attachment
    with (
        patch.object(media_service, "require_asset", return_value=asset) as mock_req,
        patch.object(media_service, "require_active"),
        patch.object(media_service, "asset_thumbnail", return_value=b"webp"),
    ):
        resp = media_api.thumbnail(asset.id, db1, storage, actor, None, settings)
        assert resp.status_code == 200
        mock_req.assert_called_once_with(db1, asset.id, lock=not demo_readonly)

    # 2. GET /collection-photos/local/{photo_id}/thumbnail
    db2 = MagicMock()
    with (
        patch.object(cp_api, "get_local_photo", return_value=(photo_row, attachment)),
        patch("florabase.media.service.require_asset", return_value=asset) as mock_cp_req,
        patch("florabase.media.service.require_active"),
        patch("florabase.media.service.asset_thumbnail", return_value=b"webp"),
    ):
        resp = cp_api.get_collection_photo_thumbnail(uuid7(), actor, db2, storage, None, settings)
        assert resp.status_code == 200
        mock_cp_req.assert_called_once_with(db2, photo_row.media_asset_id, lock=not demo_readonly)

    # 3. GET /botanical-identities/{id}/cover-image/thumbnail
    db3 = MagicMock()
    db3.scalar.return_value = asset
    with (
        patch.object(cp_api, "local_identity_cover_attachment", return_value=attachment),
        patch("florabase.media.service.require_active"),
        patch("florabase.media.service.asset_thumbnail", return_value=b"webp"),
    ):
        resp = cp_api.get_botanical_identity_cover_thumbnail(
            uuid7(), actor, db3, storage, None, settings
        )
        assert resp.status_code == 200
        stmt = db3.scalar.call_args.args[0]
        compiled_sql = str(stmt.compile())
        if demo_readonly:
            assert "FOR UPDATE" not in compiled_sql
        else:
            assert "FOR UPDATE" in compiled_sql


@pytest.mark.parametrize("demo", [True, False])
def test_the_round_runs_with_the_server_but_not_in_the_demo(tmp_path: Path, demo: bool) -> None:
    settings = _demo_settings(tmp_path, demo_readonly=demo)
    _write_demo_marker(tmp_path)
    looking = MagicMock()
    with patch("florabase.main.get_settings", return_value=settings):
        app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    with (
        patch("florabase.main.ArticleRound", return_value=looking),
        TestClient(app, base_url="https://demo.example.org"),
    ):
        assert looking.start.called is not demo
    looking.stop.assert_called_once()
