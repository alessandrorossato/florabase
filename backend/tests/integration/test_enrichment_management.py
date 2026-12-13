"""PostgreSQL integration tests for the cross-identity enrichment page (ENRICHMENT-007)."""

from __future__ import annotations

import asyncio
import csv
import io
import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID, uuid7

import httpx
import pytest
from sqlalchemy import Connection, event, select
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor, require_authenticated_actor
from florabase.auth.model import AuthSession
from florabase.botanical_identities import api as identities_api
from florabase.botanical_identities.model import BotanicalIdentity, BotanicalIdentityCommonName
from florabase.enrichment_sources import registry
from florabase.enrichment_sources import service as enrichment_service
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.import_export.service import IMPORT_COLUMNS
from florabase.main import app
from florabase.native_range_enrichment.snapshot import NAMES_FIELDS
from florabase.native_range_enrichment.snapshot import build_index as build_wcvp_index
from florabase.native_range_enrichment.source import DEFAULT_VERSION, SourceMetadata, WcvpSource
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .test_supplier_api import ORIGIN
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration


def request(
    method: str,
    path: str,
    *,
    body: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, dict[str, str], Any]:
    async def send() -> tuple[int, dict[str, str], Any]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url=ORIGIN) as client:
            response = await client.request(method, path, json=body, headers=headers)
            parsed = response.json() if response.content else None
            return response.status_code, dict(response.headers), parsed

    result = asyncio.run(send())
    enrichment_service.wait_for_online_worker_idle()
    return result


FAMILY = "wfo-4000005001"
GENUS = "wfo-4000005002"
SP_PLAIN = "wfo-0000005001"
SP_SECOND = "wfo-0000005002"
SP_TWIN_A = "wfo-0000005003"
SP_TWIN_B = "wfo-0000005004"


def _local_sources(tmp_path: Path) -> tuple[WfoSource, WcvpSource]:
    taxa = [
        (ROOT, "Plantae", "", "kingdom", CODE),
        (FAMILY, "Sapindaceae", "Juss.", "family", ROOT),
        (GENUS, "Acer", "L.", "genus", FAMILY),
        (SP_PLAIN, "Acer palmatum", "Thunb.", "species", GENUS),
        (SP_SECOND, "Acer rubrum", "L.", "species", GENUS),
        (SP_TWIN_A, "Acer ambiguum", "L.", "species", GENUS),
        (SP_TWIN_B, "Acer ambiguum", "Mill.", "species", GENUS),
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
            "plant_name_id": "5001",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": "Acer palmatum",
            "taxon_authors": "Thunb.",
            "accepted_plant_name_id": "5001",
            "powo_id": "powo-5001",
            "reviewed": "Y",
        },
        dict.fromkeys(NAMES_FIELDS, "")
        | {
            "plant_name_id": "5002",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": "Acer rubrum",
            "taxon_authors": "L.",
            "accepted_plant_name_id": "5002",
            "powo_id": "powo-5002",
            "reviewed": "Y",
        },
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


def _csv_identities(rows: list[dict[str, str]]) -> bytes:
    output = io.StringIO(newline="")
    writer = csv.DictWriter(
        output, fieldnames=IMPORT_COLUMNS["botanical-identities"], lineterminator="\n"
    )
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue().encode("utf-8")


@pytest.fixture
def env(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    tmp_path: Path,
) -> Iterator[dict[str, Any]]:
    wfo, wcvp = _local_sources(tmp_path)
    online_requests: list[httpx.Request] = []

    def online_handler(req: httpx.Request) -> httpx.Response:
        online_requests.append(req)
        host = req.url.host
        if host == "api.gbif.org":
            return _json_response(
                {
                    "usage": {
                        "key": "3189863",
                        "name": "Acer palmatum Thunb.",
                        "canonicalName": "Acer palmatum",
                        "rank": "SPECIES",
                    },
                    "classification": [{"rank": "KINGDOM", "name": "Plantae"}],
                    "diagnostics": {"matchType": "EXACT", "status": "ACCEPTED"},
                }
            )
        return _json_response({"results": {"bindings": []}})

    transport = httpx.MockTransport(online_handler)

    @contextmanager
    def bg_session() -> Iterator[Session]:
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
            try:
                yield db
                db.commit()
            except Exception:
                db.rollback()
                raise

    overrides: dict[Callable[..., Any], Callable[..., Any]] = {
        identities_api.wfo_source_dependency: lambda: wfo,
        identities_api.wcvp_v16_source_dependency: lambda: wcvp,
        taxonomy_api.source_dependency: lambda: wfo,
        enrichment_service.online_transport_dependency: lambda: transport,
        enrichment_service.background_session_factory_dependency: lambda: bg_session,
        enrichment_service.request_delay_dependency: lambda: 0.0,
    }
    app.dependency_overrides.update(overrides)
    cookie, csrf = authenticated_browser
    try:
        yield {
            "read": {"cookie": cookie, "origin": ORIGIN},
            "write": {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
            "online_requests": online_requests,
        }
    finally:
        enrichment_service.wait_for_online_worker_idle()
        for dep in overrides:
            app.dependency_overrides.pop(dep, None)


def _create_identity(write: dict[str, str], name: str, common_name: str | None = None) -> str:
    payload: dict[str, Any] = {"scientific_name": name}
    if common_name:
        payload["common_name"] = common_name
    status, _, body = request("POST", "/api/v1/botanical-identities", body=payload, headers=write)
    assert status == 201, body
    return str(body["id"])


def test_list_filters_search_sort_and_pagination(
    database_connection: Connection, env: dict[str, Any]
) -> None:
    read, write = env["read"], env["write"]
    linked_id = _create_identity(write, "Acer palmatum", common_name="Japanese maple")
    review_id = _create_identity(write, "Acer ambiguum")
    not_found_id = _create_identity(write, "Acer nonexistent")

    # Insert one identity directly with zero source rows to represent never_checked,
    # and mark one identity as excluded for WFO.
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        unchecked = BotanicalIdentity(scientific_name="Betula pendula", common_name="Silver birch")
        db.add(unchecked)
        db.flush()
        unchecked_id = str(unchecked.id)
        db.add(
            BotanicalIdentityCommonName(
                botanical_identity_id=unchecked.id,
                name="Warty birch",
                language="en",
                is_preferred=False,
                source="operator",
            )
        )
        db.commit()

    # Exclude WFO on not_found_id
    status, _, _ = request(
        "PUT",
        f"/api/v1/botanical-identities/{not_found_id}/enrichment-sources/wfo",
        body={"excluded": True},
        headers=write,
    )
    assert status == 200

    # Full list paginated (limit=2)
    status, hdrs, page1 = request(
        "GET", "/api/v1/enrichment/identities?limit=2&sort=name", headers=read
    )
    assert status == 200
    assert hdrs["x-total-count"] == "4"
    assert len(page1) == 2
    assert "x-next-cursor" in hdrs

    status, hdrs2, page2 = request(
        "GET",
        f"/api/v1/enrichment/identities?limit=2&sort=name&cursor={hdrs['x-next-cursor']}",
        headers=read,
    )
    assert status == 200
    assert len(page2) == 2
    assert "x-next-cursor" not in hdrs2
    assert [row["display_label"] for row in page1 + page2] == [
        "Acer ambiguum",
        "Acer nonexistent",
        "Acer palmatum",
        "Betula pendula",
    ]

    # Filter: status=linked & source=wfo
    status, _, rows = request(
        "GET", "/api/v1/enrichment/identities?source=wfo&status=linked", headers=read
    )
    assert status == 200
    assert [row["id"] for row in rows] == [linked_id]
    assert rows[0]["sources"]["wfo"]["status"] == "linked"
    assert rows[0]["sources"]["gbif"]["status"] == "never_checked"

    # Filter: status=needs_review
    status, _, rows = request(
        "GET", "/api/v1/enrichment/identities?status=needs_review", headers=read
    )
    assert status == 200
    assert [row["id"] for row in rows] == [review_id]

    # Filter: status=excluded & source=wfo
    status, _, rows = request(
        "GET", "/api/v1/enrichment/identities?source=wfo&status=excluded", headers=read
    )
    assert status == 200
    assert [row["id"] for row in rows] == [not_found_id]
    assert rows[0]["sources"]["wfo"]["excluded"] is True

    # Filter: status=never_checked (active local sources are wfo and wcvp)
    status, _, rows = request(
        "GET", "/api/v1/enrichment/identities?status=never_checked", headers=read
    )
    assert status == 200
    assert [row["id"] for row in rows] == [unchecked_id]

    # Search q across common name
    status, _, rows = request("GET", "/api/v1/enrichment/identities?q=Warty", headers=read)
    assert status == 200
    assert [row["id"] for row in rows] == [unchecked_id]

    # Sort by last_checked (unchecked with NULL checked_at sorts last)
    status, _, rows = request(
        "GET", "/api/v1/enrichment/identities?sort=last_checked", headers=read
    )
    assert status == 200
    assert rows[-1]["id"] == unchecked_id

    # Invalid source -> 422
    status, _, _ = request("GET", "/api/v1/enrichment/identities?source=bogus", headers=read)
    assert status == 422


def test_list_identities_no_n_plus_one_with_200_identities(
    database_connection: Connection, env: dict[str, Any]
) -> None:
    read = env["read"]
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        now = datetime.now(UTC)
        identities = [
            BotanicalIdentity(scientific_name=f"Quercus species{idx:03d}") for idx in range(200)
        ]
        db.add_all(identities)
        db.flush()
        for idx, ident in enumerate(identities):
            if idx % 2 == 0:
                db.add(
                    EnrichmentSourceState(
                        identity_id=ident.id,
                        source_key="wfo",
                        status="linked",
                        checked_at=now,
                    )
                )
        db.commit()

    executed_sql: list[str] = []

    def count_queries(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        if statement.lstrip().upper().startswith("SELECT"):
            executed_sql.append(statement)

    event.listen(database_connection.engine, "before_cursor_execute", count_queries)
    try:
        status, hdrs, page = request("GET", "/api/v1/enrichment/identities?limit=50", headers=read)
    finally:
        event.remove(database_connection.engine, "before_cursor_execute", count_queries)

    assert status == 200
    assert hdrs["x-total-count"] == "200"
    assert len(page) == 50
    assert "x-next-cursor" in hdrs
    # Auth session lookup + ApplicationSettings + 1 single aggregated identities query (never O(N)).
    assert len(executed_sql) <= 6, f"Expected constant query count, saw {len(executed_sql)}"


def test_bulk_run_limits_owner_gate_isolation_switches_and_exclusions(
    database_connection: Connection,
    env: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    read, write = env["read"], env["write"]

    # 0 ids -> 422
    status, _, _ = request(
        "POST", "/api/v1/enrichment/run", body={"identity_ids": []}, headers=write
    )
    assert status == 422

    # 101 ids -> 422
    status, _, _ = request(
        "POST",
        "/api/v1/enrichment/run",
        body={"identity_ids": [str(uuid7()) for _ in range(101)]},
        headers=write,
    )
    assert status == 422

    # 100 ids -> 200 (all missing -> skipped)
    status, _, body = request(
        "POST",
        "/api/v1/enrichment/run",
        body={"identity_ids": [str(uuid7()) for _ in range(100)]},
        headers=write,
    )
    assert status == 200, body
    assert body["requested"] == 100
    assert body["skipped"] == 100

    # Create identities with no prior source rows
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        id_ok = BotanicalIdentity(scientific_name="Acer palmatum")
        id_fail = BotanicalIdentity(scientific_name="Acer rubrum")
        id_excluded = BotanicalIdentity(
            scientific_name="Acer palmatum", cultivar_name="Atropurpureum"
        )
        id_target = BotanicalIdentity(scientific_name="Acer target")
        db.add_all([id_ok, id_fail, id_excluded, id_target])
        db.flush()
        id_merged = BotanicalIdentity(
            scientific_name="Acer merged",
            merged_into_id=id_target.id,
            merged_at=datetime.now(UTC),
        )
        db.add(id_merged)
        db.flush()
        for key in ("wfo", "wcvp"):
            db.add(EnrichmentSourceState(identity_id=id_excluded.id, source_key=key, excluded=True))
        db.commit()
        ids = {
            "ok": str(id_ok.id),
            "fail": str(id_fail.id),
            "excluded": str(id_excluded.id),
            "merged": str(id_merged.id),
        }

    # Non-owner cannot run bulk enrichment (403), but can read list & review (200)
    non_owner = AuthenticatedActor(
        user_id=uuid7(),
        login_name="viewer",
        display_name="Viewer",
        owner=False,
        session=AuthSession(id=uuid7()),
        transport="bearer",
    )
    app.dependency_overrides[require_authenticated_actor] = lambda: non_owner
    try:
        assert request("GET", "/api/v1/enrichment/identities", headers=read)[0] == 200
        assert request("GET", "/api/v1/enrichment/review", headers=read)[0] == 200
        assert (
            request(
                "POST",
                "/api/v1/enrichment/run",
                body={"identity_ids": [ids["ok"]]},
                headers=write,
            )[0]
            == 403
        )
    finally:
        app.dependency_overrides.pop(require_authenticated_actor, None)

    # Disable WCVP globally so only WFO runs; make WFO raise on id_fail to verify isolation.
    assert (
        request("PUT", "/api/v1/enrichment-sources/wcvp", body={"enabled": False}, headers=write)[0]
        == 200
    )
    wfo_source = next(s for s in registry.SOURCES if s.key == "wfo")
    original_run = wfo_source.run

    def flaky_wfo_run(context: registry.RunContext, identity_id: UUID) -> Any:
        if str(identity_id) == ids["fail"]:
            raise RuntimeError("simulated source crash")
        return original_run(context, identity_id)

    monkeypatch.setattr(wfo_source, "run", flaky_wfo_run)

    status, _, body = request(
        "POST",
        "/api/v1/enrichment/run",
        body={"identity_ids": [ids["fail"], ids["ok"], ids["excluded"], ids["merged"]]},
        headers=write,
    )
    assert status == 200, body
    assert body["failed"] == 1
    assert body["linked"] == 1
    assert body["skipped"] == 2
    by_id = {entry["identity_id"]: entry for entry in body["results"]}
    assert by_id[ids["fail"]]["outcome"] == "failed"
    assert by_id[ids["ok"]]["outcome"] == "linked"
    assert by_id[ids["ok"]]["sources"] == {"wfo": "linked"}  # wcvp stayed disabled
    assert by_id[ids["excluded"]]["skip_reason"] == "excluded"
    assert by_id[ids["merged"]]["skip_reason"] == "merged"


def test_review_endpoint_includes_wfo_and_commons_suggestions(
    database_connection: Connection, env: dict[str, Any]
) -> None:
    read, write = env["read"], env["write"]
    review_id = _create_identity(write, "Acer ambiguum")
    photo_id = _create_identity(write, "Acer palmatum")

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        db.add(
            EnrichmentSourceState(
                identity_id=UUID(photo_id),
                source_key="commons",
                status="needs_review",
                reason_code="photo_suggestion",
                reason="Wikimedia Commons photo waiting for approval.",
                checked_at=datetime.now(UTC),
                details={
                    "file_title": "File:Acer palmatum.jpg",
                    "image_url": "https://upload.wikimedia.org/acer.jpg",
                    "file_page_url": "https://commons.wikimedia.org/wiki/File:Acer_palmatum.jpg",
                    "thumbnail_url": "https://upload.wikimedia.org/thumb/acer.jpg",
                    "author": "Alice",
                    "licence_label": "CC BY-SA 4.0",
                    "licence_url": "https://creativecommons.org/licenses/by-sa/4.0/",
                    "attribution": "Alice (CC BY-SA 4.0)",
                },
            )
        )
        db.commit()

    status, hdrs, items = request("GET", "/api/v1/enrichment/review?limit=1", headers=read)
    assert status == 200
    assert hdrs["x-total-count"] == "2"
    assert len(items) == 1
    assert "x-next-cursor" in hdrs

    status, _, commons_items = request(
        "GET", "/api/v1/enrichment/review?source=commons", headers=read
    )
    assert status == 200
    assert len(commons_items) == 1
    assert commons_items[0]["identity_id"] == photo_id
    assert commons_items[0]["photo_suggestion"]["thumbnail_url"] == (
        "https://upload.wikimedia.org/thumb/acer.jpg"
    )

    status, _, wfo_items = request("GET", "/api/v1/enrichment/review?source=wfo", headers=read)
    assert status == 200
    assert [item["identity_id"] for item in wfo_items] == [review_id]

    # Excluding WFO removes it from the review queue
    assert (
        request(
            "PUT",
            f"/api/v1/botanical-identities/{review_id}/enrichment-sources/wfo",
            body={"excluded": True},
            headers=write,
        )[0]
        == 200
    )
    status, _, wfo_items_after = request(
        "GET", "/api/v1/enrichment/review?source=wfo", headers=read
    )
    assert status == 200
    assert wfo_items_after == []


def test_quick_add_and_csv_import_never_checked_then_bulk_run(
    database_connection: Connection, env: dict[str, Any]
) -> None:
    read, write = env["read"], env["write"]

    # 1. Create identity via Quick Add (no WFO link chosen -> no enrichment states)
    status, _, qa_body = request(
        "POST",
        "/api/v1/quick-add/plant",
        body={
            "identity": {"new": {"scientific_name": "Acer palmatum"}},
            "label": "Patio maple",
            "direct_origin_kind": "purchased",
            "collection_entry_date": {"precision": "day", "year": 2026, "month": 12, "day": 13},
        },
        headers=write,
    )
    assert status == 201, qa_body
    quick_add_id = str(qa_body["identity_id"])

    # 2. Create identity via CSV import (botanical-identities)
    csv_bytes = _csv_identities([{"scientific_name": "Acer rubrum", "common_name": "Red maple"}])

    async def run_csv_import() -> None:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url=ORIGIN) as client:
            preview = await client.post(
                "/api/v1/imports/botanical-identities/preview",
                content=csv_bytes,
                headers=read,
            )
            assert preview.status_code == 200, preview.text
            token = preview.json()["confirmation_token"]
            applied = await client.post(
                "/api/v1/imports/botanical-identities/apply",
                content=csv_bytes,
                headers={**write, "X-Import-Confirmation": token},
            )
            assert applied.status_code == 200, applied.text
            assert applied.json()["created"] == 1

    asyncio.run(run_csv_import())

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        csv_identity = db.scalar(
            select(BotanicalIdentity).where(BotanicalIdentity.scientific_name == "Acer rubrum")
        )
        assert csv_identity is not None
        csv_id = str(csv_identity.id)

    # Both show up under status=never_checked with never_checked cells
    status, _, unchecked = request(
        "GET", "/api/v1/enrichment/identities?status=never_checked", headers=read
    )
    assert status == 200
    assert {row["id"] for row in unchecked} == {quick_add_id, csv_id}
    for row in unchecked:
        assert row["sources"]["wfo"]["status"] == "never_checked"
        assert row["sources"]["wcvp"]["status"] == "never_checked"

    # Bulk run moves both to their real states
    status, _, run_body = request(
        "POST",
        "/api/v1/enrichment/run",
        body={"identity_ids": [quick_add_id, csv_id]},
        headers=write,
    )
    assert status == 200, run_body
    assert run_body["linked"] == 2
    assert run_body["failed"] == 0

    # Neither is never_checked anymore; both are linked on WFO and WCVP
    status, _, unchecked_after = request(
        "GET", "/api/v1/enrichment/identities?status=never_checked", headers=read
    )
    assert status == 200
    assert unchecked_after == []

    status, _, all_rows = request("GET", "/api/v1/enrichment/identities", headers=read)
    assert status == 200
    assert len(all_rows) == 2
    for row in all_rows:
        assert row["sources"]["wfo"]["status"] == "linked"
        assert row["sources"]["wcvp"]["status"] == "linked"
