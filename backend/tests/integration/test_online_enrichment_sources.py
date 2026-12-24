"""PostgreSQL integration tests for online enrichment sources and owner switch (ENRICHMENT-006)."""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import UUID, uuid7

import httpx
import pytest
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from florabase.application_settings.model import ApplicationSettings
from florabase.attachments.api import get_attachment_storage
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.dependencies import AuthenticatedActor, require_authenticated_actor
from florabase.auth.model import AuthSession
from florabase.botanical_identities import api as identities_api
from florabase.botanical_identities.model import BotanicalIdentityCommonName
from florabase.botanical_profiles.model import (
    BotanicalProfile,
    BotanicalProfileFieldApplication,
    BotanicalProfileFieldAttribution,
)
from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset
from florabase.core.outbound import online_user_agent
from florabase.enrichment_sources import service as enrichment_service
from florabase.external_botany.model import ExternalTaxonLink
from florabase.main import app
from florabase.native_range_enrichment.snapshot import NAMES_FIELDS
from florabase.native_range_enrichment.snapshot import build_index as build_wcvp_index
from florabase.native_range_enrichment.source import DEFAULT_VERSION, SourceMetadata, WcvpSource
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .test_supplier_api import ORIGIN
from .test_supplier_api import authenticated_browser as authenticated_browser
from .test_supplier_api import request as _raw_request


def request(
    method: str,
    path: str,
    *,
    body: Mapping[str, object] | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], Any]:
    result = _raw_request(method, path, body=body, headers=headers)
    enrichment_service.wait_for_online_worker_idle()
    return result


pytestmark = pytest.mark.integration

FAMILY = "wfo-4000004001"
GENUS = "wfo-4000004002"
SP_PALMATUM = "wfo-0000004001"


def _local_sources(tmp_path: Path) -> tuple[WfoSource, WcvpSource]:
    taxa = [
        (ROOT, "Plantae", "", "kingdom", CODE),
        (FAMILY, "Sapindaceae", "Juss.", "family", ROOT),
        (GENUS, "Acer", "L.", "genus", FAMILY),
        (SP_PALMATUM, "Acer palmatum", "Thunb.", "species", GENUS),
    ]
    names = [
        {"ID": ident, "scientificName": name, "authorship": author, "rank": rank}
        for ident, name, author, rank, _parent in taxa
    ]
    concepts = [
        {"ID": ident, "nameID": ident, "parentID": parent}
        for ident, _name, _author, _rank, parent in taxa
    ]
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(wfo_path, names, concepts, [], WfoMetadata(retrieved_at="2026-10-09T14:48:29Z"))
    wcvp_rows = [
        dict.fromkeys(NAMES_FIELDS, "")
        | {
            "plant_name_id": "4001",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": "Acer palmatum",
            "taxon_authors": "Thunb.",
            "accepted_plant_name_id": "4001",
            "powo_id": "powo-4001",
            "reviewed": "Y",
        }
    ]
    wcvp_path = tmp_path / "wcvp_v16.sqlite"
    build_wcvp_index(
        wcvp_path,
        wcvp_rows,
        [],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T14:48:29Z"),
    )
    return WfoSource(wfo_path), WcvpSource(wcvp_path, DEFAULT_VERSION, require_seal=False)


def _json_response(payload: object, *, status: int = 200) -> httpx.Response:
    return httpx.Response(
        status,
        content=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )


def _failing_transport() -> httpx.MockTransport:
    def fail(req: httpx.Request) -> httpx.Response:
        raise AssertionError(f"Outbound HTTP request must not occur: {req.method} {req.url}")

    return httpx.MockTransport(fail)


def _full_online_transport(
    requests_log: list[httpx.Request],
    *,
    fail_gbif_status: int | None = None,
) -> httpx.MockTransport:
    def handler(req: httpx.Request) -> httpx.Response:
        requests_log.append(req)
        host = req.url.host
        if host == "api.gbif.org":
            if fail_gbif_status is not None:
                return httpx.Response(fail_gbif_status)
            return _json_response(
                {
                    "usage": {
                        "key": "3189863",
                        "name": "Acer palmatum Thunb.",
                        "canonicalName": "Acer palmatum",
                        "authorship": "Thunb.",
                        "rank": "SPECIES",
                        "status": "ACCEPTED",
                    },
                    "classification": [
                        {"rank": "KINGDOM", "name": "Plantae"},
                        {"rank": "FAMILY", "name": "Sapindaceae"},
                        {"rank": "GENUS", "name": "Acer"},
                    ],
                    "diagnostics": {"matchType": "EXACT", "confidence": 99},
                }
            )
        if host == "www.wikidata.org":
            assert req.headers.get("user-agent") == online_user_agent("enrichment")
            if req.url.params.get("action") == "query":
                return _json_response({"query": {"search": [{"title": "Q161364"}]}})
            return _json_response(
                {
                    "entities": {
                        "Q161364": {
                            "id": "Q161364",
                            "labels": {
                                "en": {"language": "en", "value": "Japanese maple"},
                                "it": {"language": "it", "value": "Acero giapponese"},
                            },
                            "claims": {
                                "P1843": [
                                    {
                                        "rank": "normal",
                                        "mainsnak": {
                                            "snaktype": "value",
                                            "datavalue": {
                                                "type": "monolingualtext",
                                                "value": {
                                                    "language": "en",
                                                    "text": "Japanese maple",
                                                },
                                            },
                                        },
                                    }
                                ],
                                "P18": [
                                    {
                                        "rank": "normal",
                                        "mainsnak": {
                                            "snaktype": "value",
                                            "datavalue": {
                                                "type": "string",
                                                "value": "Acer_palmatum_autumn.jpg",
                                            },
                                        },
                                    }
                                ],
                            },
                            "sitelinks": {
                                "enwiki": {"site": "enwiki", "title": "Acer palmatum"},
                            },
                        }
                    }
                }
            )
        if host == "en.wikipedia.org":
            assert req.headers.get("user-agent") == online_user_agent("enrichment")
            if req.url.path == "/w/api.php":
                page = {
                    "pageid": 4242,
                    "title": "Acer palmatum",
                    "revisions": [{"revid": 987654321, "timestamp": "2026-11-02T08:15:00Z"}],
                    "extract": "Acer palmatum is a tree.",
                }
                return _json_response({"query": {"pages": [page]}})
            return _json_response(
                {
                    "type": "standard",
                    "title": "Acer palmatum",
                    "titles": {"normalized": "Acer palmatum"},
                    "pageid": 4242,
                    "revision": "987654321",
                    "extract": "Acer palmatum is a deciduous shrub or small tree native to Japan.",
                    "content_urls": {
                        "desktop": {"page": "https://en.wikipedia.org/wiki/Acer_palmatum"}
                    },
                }
            )
        if host == "commons.wikimedia.org":
            assert req.headers.get("user-agent") == online_user_agent("enrichment")
            return _json_response(
                {
                    "query": {
                        "pages": {
                            "55": {
                                "title": "File:Acer palmatum autumn.jpg",
                                "imageinfo": [
                                    {
                                        "url": "https://upload.wikimedia.org/wikipedia/commons/a/a1/Acer_palmatum_autumn.jpg",
                                        "thumburl": "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Acer_palmatum_autumn.jpg/320px-Acer_palmatum_autumn.jpg",
                                        "descriptionurl": "https://commons.wikimedia.org/wiki/File:Acer_palmatum_autumn.jpg",
                                        "extmetadata": {
                                            "Artist": {"value": "Jane Botanist"},
                                            "LicenseShortName": {"value": "CC BY-SA 4.0"},
                                            "LicenseUrl": {
                                                "value": "https://creativecommons.org/licenses/by-sa/4.0"
                                            },
                                        },
                                    }
                                ],
                            }
                        }
                    }
                }
            )
        raise AssertionError(f"Unexpected host: {req.url}")

    return httpx.MockTransport(handler)


@contextmanager
def _override_online(
    database_connection: Connection,
    tmp_path: Path,
    transport: httpx.AsyncBaseTransport,
    bg_sessions_opened: list[Session],
) -> Iterator[None]:
    wfo, wcvp = _local_sources(tmp_path)
    attachments_dir = tmp_path / "attachments"
    attachments_dir.mkdir(parents=True, exist_ok=True)
    storage = AttachmentStorage(attachments_dir, max_bytes=1024 * 1024)

    @contextmanager
    def bg_session_factory() -> Iterator[Session]:
        with Session(
            bind=database_connection, join_transaction_mode="create_savepoint"
        ) as bg_session:
            bg_sessions_opened.append(bg_session)
            try:
                yield bg_session
                bg_session.commit()
            except Exception:
                bg_session.rollback()
                raise

    overrides: dict[Any, Any] = {
        identities_api.wfo_source_dependency: lambda: wfo,
        identities_api.wcvp_v16_source_dependency: lambda: wcvp,
        taxonomy_api.source_dependency: lambda: wfo,
        enrichment_service.online_transport_dependency: lambda: transport,
        enrichment_service.background_session_factory_dependency: lambda: bg_session_factory,
        enrichment_service.request_delay_dependency: lambda: 0.0,
        get_attachment_storage: lambda: storage,
    }
    app.dependency_overrides.update(overrides)
    try:
        yield
    finally:
        enrichment_service.wait_for_online_worker_idle()
        for dep in overrides:
            app.dependency_overrides.pop(dep, None)


def test_switch_off_by_default_makes_zero_outbound_requests(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    tmp_path: Path,
) -> None:
    cookie, csrf = authenticated_browser
    read = {"cookie": cookie, "origin": ORIGIN}
    write = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}
    bg_sessions: list[Session] = []

    with _override_online(database_connection, tmp_path, _failing_transport(), bg_sessions):
        status, _, online = request("GET", "/api/v1/enrichment-sources/online", headers=read)
        assert status == 200
        assert online["enabled"] is False
        assert online["languages"] == ["en"]

        status, _, created = request(
            "POST",
            "/api/v1/botanical-identities",
            body={"scientific_name": "Acer palmatum"},
            headers=write,
        )
        assert status == 201, created
        identity_id = str(created["id"])

        status, _, refreshed = request(
            "POST",
            f"/api/v1/botanical-identities/{identity_id}/enrichment-sources/refresh",
            headers=write,
        )
        assert status == 200, refreshed
        assert refreshed["online_pending"] is False
        by_key = {item["key"]: item for item in refreshed["sources"]}
        assert by_key["wfo"]["status"] == "linked"
        for key in ("gbif", "wikidata", "wikipedia", "commons"):
            assert by_key[key]["availability"] == "online_disabled"
            assert by_key[key]["status"] is None

    assert bg_sessions == []


def test_switch_on_runs_all_online_sources_preserves_user_data_and_handles_commons(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    tmp_path: Path,
) -> None:
    cookie, csrf = authenticated_browser
    read = {"cookie": cookie, "origin": ORIGIN}
    write = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}
    bg_sessions: list[Session] = []
    requests_log: list[httpx.Request] = []

    with _override_online(
        database_connection, tmp_path, _full_online_transport(requests_log), bg_sessions
    ):
        # Create an identity while the switch is still OFF (never run online).
        status, _, never_run = request(
            "POST",
            "/api/v1/botanical-identities",
            body={"scientific_name": "Ginkgo biloba"},
            headers=write,
        )
        assert status == 201, never_run
        never_run_id = UUID(str(never_run["id"]))

        status, _, updated = request(
            "PUT",
            "/api/v1/enrichment-sources/online",
            body={"enabled": True, "languages": ["en", "it"]},
            headers=write,
        )
        assert status == 200, updated
        assert updated["enabled"] is True
        assert updated["languages"] == ["en", "it"]
        assert updated["prompted_at"] is not None

        # A never-run identity must NOT appear pending once the owner switch is turned on.
        status, _, never_run_states = request(
            "GET",
            f"/api/v1/botanical-identities/{never_run_id}/enrichment-sources",
            headers=read,
        )
        assert status == 200, never_run_states
        assert never_run_states["online_pending"] is False
        for item in never_run_states["sources"]:
            if item["kind"] == "online":
                assert item["pending"] is False
                assert item["status"] is None

        status, _, created = request(
            "POST",
            "/api/v1/botanical-identities",
            body={"scientific_name": "Acer palmatum"},
            headers=write,
        )
        assert status == 201, created
        identity_id = UUID(str(created["id"]))

        # Background task ran in its own independent DB session.
        assert len(bg_sessions) == 1

        status, _, states_body = request(
            "GET",
            f"/api/v1/botanical-identities/{identity_id}/enrichment-sources",
            headers=read,
        )
        assert status == 200, states_body
        # After a finished background run, online_pending is False and no source is pending.
        assert states_body["online_pending"] is False
        assert all(item["pending"] is False for item in states_body["sources"])
        by_key = {item["key"]: item for item in states_body["sources"]}
        assert by_key["gbif"]["status"] == "linked"
        assert by_key["wikidata"]["status"] == "linked"
        assert by_key["wikipedia"]["status"] == "linked"
        assert by_key["commons"]["status"] == "needs_review"
        assert by_key["commons"]["reason_code"] == "photo_suggestion"
        assert by_key["commons"]["photo_suggestion"]["author"] == "Jane Botanist"
        assert by_key["commons"]["photo_suggestion"]["licence_label"] == "CC BY-SA 4.0"

        with Session(bind=database_connection) as session:
            # GBIF linked for occurrence map.
            gbif_link = session.scalar(
                select(ExternalTaxonLink).where(
                    ExternalTaxonLink.botanical_identity_id == identity_id
                )
            )
            assert gbif_link is not None
            assert gbif_link.external_id == "3189863"

            # Wikidata added missing common names in en and it with source='wikidata'.
            cnames = list(
                session.scalars(
                    select(BotanicalIdentityCommonName).where(
                        BotanicalIdentityCommonName.botanical_identity_id == identity_id
                    )
                )
            )
            assert {(c.language, c.name, c.source) for c in cnames} == {
                ("en", "Japanese maple", "wikidata"),
                ("it", "Acero giapponese", "wikidata"),
            }

            # Wikipedia filled empty description with CC BY-SA 4.0 attribution.
            profile = session.get(BotanicalProfile, identity_id)
            assert profile is not None
            assert profile.description is not None
            assert "deciduous shrub" in profile.description
            attr = session.get(BotanicalProfileFieldAttribution, (identity_id, "description"))
            assert attr is not None
            application = session.get(BotanicalProfileFieldApplication, attr.application_id)
            assert application is not None
            assert application.provider == "wikipedia"
            assert application.licence_label == "CC BY-SA 4.0"
            assert application.attribution_text == "From the Wikipedia article 'Acer palmatum'"
            assert application.source_version == "987654321"
            assert application.language == "en"

            # Commons did NOT attach automatically.
            assert (
                session.scalar(
                    select(BotanicalIdentityCoverImage).where(
                        BotanicalIdentityCoverImage.botanical_identity_id == identity_id
                    )
                )
                is None
            )

        # Pressing "Add as photo" attaches the external cover image with attribution & licence.
        status, _, accepted = request(
            "POST",
            f"/api/v1/botanical-identities/{identity_id}/enrichment-sources/commons/accept",
            headers=write,
        )
        assert status == 200, accepted
        assert accepted["online_pending"] is False
        commons_after = next(item for item in accepted["sources"] if item["key"] == "commons")
        assert commons_after["pending"] is False
        assert commons_after["status"] == "linked"
        assert commons_after["photo_suggestion"] is None
        assert commons_after["media_asset_id"] is not None

        with Session(bind=database_connection) as session:
            cover = session.scalar(
                select(BotanicalIdentityCoverImage).where(
                    BotanicalIdentityCoverImage.botanical_identity_id == identity_id
                )
            )
            assert cover is not None
            asset = session.get(MediaAsset, cover.media_asset_id)
            assert asset is not None
            assert asset.kind == "external"
            assert asset.licence_label == "CC BY-SA 4.0"
            assert "Jane Botanist" in (asset.attribution or "")

        # Existing user values (common name & description) are never overwritten on refresh.
        status, _, custom = request(
            "POST",
            "/api/v1/botanical-identities",
            body={
                "scientific_name": "Acer palmatum",
                "cultivar_name": "Bloodgood",
                "common_names": [{"name": "My Red Maple", "language": "en", "is_preferred": True}],
            },
            headers=write,
        )
        assert status == 201, custom
        custom_id = UUID(str(custom["id"]))
        # Dismiss Commons suggestion on the second identity.
        status, _, dismissed = request(
            "POST",
            f"/api/v1/botanical-identities/{custom_id}/enrichment-sources/commons/dismiss",
            headers=write,
        )
        assert status == 200, dismissed
        assert dismissed["online_pending"] is False
        commons_dismissed = next(item for item in dismissed["sources"] if item["key"] == "commons")
        assert commons_dismissed["pending"] is False
        assert commons_dismissed["status"] is None
        assert commons_dismissed["reason_code"] == "photo_dismissed"
        assert commons_dismissed["photo_suggestion"] is None

        # Reloading after dismiss stays not-pending (never stuck in Checking...).
        status, _, reloaded = request(
            "GET",
            f"/api/v1/botanical-identities/{custom_id}/enrichment-sources",
            headers=read,
        )
        assert status == 200, reloaded
        assert reloaded["online_pending"] is False

        # Refreshing after dismiss keeps the same file dismissed instead of re-suggesting it.
        status, _, refreshed = request(
            "POST",
            f"/api/v1/botanical-identities/{custom_id}/enrichment-sources/refresh",
            headers=write,
        )
        assert status == 200, refreshed
        status, _, after_refresh = request(
            "GET",
            f"/api/v1/botanical-identities/{custom_id}/enrichment-sources",
            headers=read,
        )
        assert status == 200, after_refresh
        assert after_refresh["online_pending"] is False
        commons_after_refresh = next(
            item for item in after_refresh["sources"] if item["key"] == "commons"
        )
        assert commons_after_refresh["pending"] is False
        assert commons_after_refresh["status"] is None
        assert commons_after_refresh["reason_code"] == "photo_dismissed"
        assert commons_after_refresh["photo_suggestion"] is None

        with Session(bind=database_connection) as session:
            en_names = [
                c.name
                for c in session.scalars(
                    select(BotanicalIdentityCommonName).where(
                        BotanicalIdentityCommonName.botanical_identity_id == custom_id,
                        BotanicalIdentityCommonName.language == "en",
                    )
                )
            ]
            assert en_names == ["My Red Maple"]

        # Accepting a Commons suggestion when the user already added a cover returns 409.
        from florabase.attachments.storage import AttachmentStorage
        from florabase.collection_photos.schemas import ExternalCoverWrite
        from florabase.collection_photos.service import set_external_identity_cover

        status, _, conflict_identity = request(
            "POST",
            "/api/v1/botanical-identities",
            body={"scientific_name": "Acer palmatum", "cultivar_name": "Atropurpureum"},
            headers=write,
        )
        assert status == 201, conflict_identity
        conflict_id = UUID(str(conflict_identity["id"]))
        with Session(bind=database_connection) as session:
            set_external_identity_cover(
                session,
                AttachmentStorage(tmp_path),
                conflict_id,
                ExternalCoverWrite(
                    image_url="https://upload.wikimedia.org/wikipedia/commons/user-photo.jpg",
                    source_url="https://commons.wikimedia.org/wiki/File:User_photo.jpg",
                    attribution="Owner photo",
                    licence_label="CC0",
                    privacy_acknowledged=True,
                ),
            )
            session.commit()
        status, _, conflict_resp = request(
            "POST",
            f"/api/v1/botanical-identities/{conflict_id}/enrichment-sources/commons/accept",
            headers=write,
        )
        assert status == 409, conflict_resp
        assert "already has a cover photo" in str(conflict_resp["detail"]["message"])
        with Session(bind=database_connection) as session:
            existing_cover = session.scalar(
                select(BotanicalIdentityCoverImage).where(
                    BotanicalIdentityCoverImage.botanical_identity_id == conflict_id
                )
            )
            assert existing_cover is not None
            existing_asset = session.get(MediaAsset, existing_cover.media_asset_id)
            assert existing_asset is not None
            assert existing_asset.attribution == "Owner photo"


def test_source_failure_429_still_allows_next_online_sources_to_run(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    tmp_path: Path,
) -> None:
    cookie, csrf = authenticated_browser
    read = {"cookie": cookie, "origin": ORIGIN}
    write = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}
    bg_sessions: list[Session] = []
    requests_log: list[httpx.Request] = []

    with _override_online(
        database_connection,
        tmp_path,
        _full_online_transport(requests_log, fail_gbif_status=429),
        bg_sessions,
    ):
        request(
            "PUT",
            "/api/v1/enrichment-sources/online",
            body={"enabled": True},
            headers=write,
        )
        status, _, created = request(
            "POST",
            "/api/v1/botanical-identities",
            body={"scientific_name": "Acer palmatum"},
            headers=write,
        )
        assert status == 201
        identity_id = str(created["id"])
        status, _, states_body = request(
            "GET",
            f"/api/v1/botanical-identities/{identity_id}/enrichment-sources",
            headers=read,
        )
        assert status == 200
        by_key = {item["key"]: item for item in states_body["sources"]}
        assert by_key["gbif"]["status"] == "unavailable"
        assert by_key["gbif"]["reason_code"] == "rate_limited"
        # Wikidata still runs via WFO P7715, followed by Wikipedia and Commons.
        assert by_key["wikidata"]["status"] == "linked"
        assert by_key["wikipedia"]["status"] == "linked"
        assert by_key["commons"]["status"] == "needs_review"


def test_one_time_prompt_owner_only_and_persists_both_answers(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
) -> None:
    cookie, csrf = authenticated_browser
    read = {"cookie": cookie, "origin": ORIGIN}
    write = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}

    # Owner initially sees online_enrichment_prompt_needed=True.
    status, _, session_body = request("GET", "/api/v1/auth/session", headers=read)
    assert status == 200
    assert session_body["owner"] is True
    assert session_body["online_enrichment_prompt_needed"] is True

    # Non-owner member never sees the prompt and gets 403 on prompt answer.
    member_actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="member-reader",
        display_name="Member",
        owner=False,
        session=AuthSession(id=uuid7()),
        transport="bearer",
    )
    app.dependency_overrides[require_authenticated_actor] = lambda: member_actor
    try:
        status, _, member_sess = request("GET", "/api/v1/auth/session")
        assert status == 200
        assert member_sess["owner"] is False
        assert member_sess["online_enrichment_prompt_needed"] is False

        status, _, _ = request(
            "POST",
            "/api/v1/enrichment-sources/online/prompt",
            body={"enabled": True},
        )
        assert status == 403
    finally:
        app.dependency_overrides.pop(require_authenticated_actor, None)

    # Owner answers "Not now" -> stores timestamp, enabled stays False, prompt no longer needed.
    status, _, answered = request(
        "POST",
        "/api/v1/enrichment-sources/online/prompt",
        body={"enabled": False},
        headers=write,
    )
    assert status == 200
    assert answered["enabled"] is False
    assert answered["prompted_at"] is not None

    status, _, session_after = request("GET", "/api/v1/auth/session", headers=read)
    assert status == 200
    assert session_after["online_enrichment_prompt_needed"] is False

    # Reset and answer "Turn on" -> stores timestamp and enables online enrichment.
    with Session(bind=database_connection) as db:
        row = db.get(ApplicationSettings, 1)
        assert row is not None
        row.online_enrichment_prompted_at = None
        db.commit()

    status, _, turned_on = request(
        "POST",
        "/api/v1/enrichment-sources/online/prompt",
        body={"enabled": True},
        headers=write,
    )
    assert status == 200
    assert turned_on["enabled"] is True
    assert turned_on["prompted_at"] is not None
    assert (
        request("GET", "/api/v1/auth/session", headers=read)[2]["online_enrichment_prompt_needed"]
        is False
    )
