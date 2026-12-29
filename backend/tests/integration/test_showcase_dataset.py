"""DEMO-002: the showcase dataset fills one empty disposable copy, or changes nothing."""

import asyncio
import json
import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid7

import httpx
import pytest
from PIL import Image
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from florabase.core.config import Settings, get_settings
from florabase.external_botany.provider import EMPTY_MVT_LAYER_ERROR, GBIF_COL_XR_CHECKLIST_KEY

sys.path.insert(0, "/review")
plan = pytest.importorskip("showcase_plan", reason="available in integration runner only")
pytestmark = pytest.mark.integration
SEARCH_PATH = "test_showcase_dataset"
SCRIPTS = Path(plan.__file__).parent
COPY = "golden_showcase"
MEDIA = Path("/tmp/florabase-golden") / COPY
ANCHOR = "2028-02-29"
TABLES = {
    "botanical_identities": "identities",
    "locations": "locations",
    "suppliers": "suppliers",
    "orders": "orders",
    "provenance_sites": "sites",
    "acquisitions": "acquisitions",
    "sowings": "sowings",
    "plant_groups": "groups",
    "plants": "plants",
    "vegetative_lots": "cutting_lots",
    "propagation_attempts": "attempts",
    "crosses": "crosses",
    "harvests": "harvests",
}


def run(script: str, *arguments: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPTS / script), *arguments, "--copy", COPY],
        env=dict(os.environ),
        capture_output=True,
        text=True,
        timeout=600,
        check=False,
    )


def query(statement: str) -> Any:
    url = make_url(get_settings().database_url).set(database=COPY)
    engine = create_engine(url)
    try:
        with engine.connect() as connection:
            return connection.scalar(text(statement))
    finally:
        engine.dispose()


def media_files() -> list[Path]:
    return [path for path in MEDIA.rglob("*") if path.is_file()]


@pytest.fixture(scope="module")
def pack(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """A complete pack of tiny images carrying a position that must not survive."""
    root = tmp_path_factory.mktemp("pack")
    exif = Image.Exif()
    exif.get_ifd(0x8825)[1] = "N"
    for number, photo in enumerate(plan.load_photos()):
        Image.new("RGB", (64, 48), (number, 120, 60)).save(root / f"{photo['id']}.jpg", exif=exif)
    return root


@pytest.fixture(scope="module", autouse=True)
def empty_copy(request: pytest.FixtureRequest) -> Iterator[None]:
    """Only `make showcase-dataset-check` names this file; the full suite skips it."""
    if not any(SEARCH_PATH in str(item) for item in request.config.invocation_params.args):
        pytest.skip("The showcase dataset runs only when this module is selected explicitly")
    created = run("golden_dataset.py", "create-copy")
    assert created.returncode == 0, created.stderr
    yield
    retired = run("golden_dataset.py", "retire-copy")
    assert retired.returncode == 0, retired.stderr


# Tests run in file order on one copy: refusals first, while it is still empty.


def test_incomplete_pack_is_refused_before_any_write(tmp_path: Path) -> None:
    result = run("showcase_dataset.py", "generate", "--photos", str(tmp_path))
    assert result.returncode == 1
    assert "is missing or unreadable" in result.stderr
    assert query("SELECT count(*) FROM users") == 0
    assert media_files() == []


def test_failure_before_the_commit_keeps_nothing(pack: Path) -> None:
    result = run("showcase_dataset.py", "generate", "--photos", str(pack), "--fail-at", "end")
    assert result.returncode == 1
    assert "Injected failure" in result.stderr
    for table in ("users", "botanical_identities", "plants", "media_assets", "attachments"):
        assert query(f"SELECT count(*) FROM {table}") == 0, table
    assert media_files() == []


def test_leap_day_generation_matches_the_content(pack: Path, tmp_path: Path) -> None:
    content, photos = plan.load_content(), plan.load_photos()
    gbif_pack_path = tmp_path / "gbif-pack.json"
    gbif_pack_path.write_text(
        json.dumps(
            {
                "schema_version": 1,
                "source": "GBIF",
                "attribution": "GBIF test attribution",
                "fetched_at": "2026-12-23T00:00:00+00:00",
                "checklist_key": "7ddf754f-d193-4cc9-b351-99906754a03b",
                "items": [
                    {
                        "scientific_name": "Aloe vera",
                        "external_id": "C46V",
                        "canonical_name": "Aloe vera",
                        "rank": "SPECIES",
                        "taxonomic_status": "ACCEPTED",
                        "total_matching_records": 4200,
                        "eligible_mapped_records": 3100,
                        "resolution": 512,
                        "cell_count": 2,
                        "bounds": [-20.0, -35.0, 60.0, 45.0],
                        "cells": {"1": [10, 20], "2": [], "3": [], "4": [], "5": []},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    arguments = (
        "generate",
        "--photos",
        str(pack),
        "--gbif-pack",
        str(gbif_pack_path),
        "--anchor",
        ANCHOR,
    )
    result = run("showcase_dataset.py", *arguments)
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)
    assert payload["local_photos"] == len(photos)
    assert payload["gbif_grids"] == 1
    assert query("SELECT count(*) FROM external_taxon_links WHERE provider = 'gbif'") == 1
    assert query("SELECT count(*) FROM occurrence_density_grids WHERE provider = 'gbif'") == 1
    # Frozen texts, saved the way the application saves them, and the version they come from.
    articles = plan.load_articles()
    assert payload["articles"] == len(articles["articles"])
    assert query("SELECT count(*) FROM identity_articles") == len(articles["articles"])
    taxon_articles = articles.get("taxon_articles", [])
    assert query("SELECT count(*) FROM taxon_articles") == len(taxon_articles)
    assert query(
        "SELECT count(*) FROM species_articles WHERE licence_label = 'CC BY-SA 4.0'"
        " AND source_url LIKE 'https://en.wikipedia.org/wiki/%' AND revision_id > 0"
    ) == len(articles["articles"]) + len(taxon_articles)
    assert query("SELECT count(*) FROM taxon_summaries") == len(articles["taxa"])
    assert not query("SELECT online_enrichment_enabled FROM application_settings")
    for table, kind in TABLES.items():
        assert query(f"SELECT count(*) FROM {table}") == len(content[kind]), table
    assert query("SELECT count(*) FROM seed_lots") == len(plan.index(content)["seed_lots"])
    assert query("SELECT count(*) FROM identity_notes") == len(content["identity_notes"])
    assert query("SELECT count(*) FROM saved_views") == len(content["saved_views"])
    expected_material_moves = sum(
        1
        for row in content["moves"]
        for target_kind, _ in row["targets"]
        if target_kind in {"seed_lots", "sowings", "cutting_lots"}
    )
    assert query("SELECT count(*) FROM material_movements") == expected_material_moves
    assert query("SELECT count(*) FROM event_measurement_corrections") == 2
    assert query("SELECT count(*) FROM schedule_routines") >= 3
    assert query("SELECT count(*) FROM media_assets WHERE hidden_from_gallery = true") == sum(
        bool(photo.get("hidden_from_gallery")) for photo in photos
    )
    # Verify logical digest and Showcase verification states (all 4 outcomes).
    ledger_path = MEDIA / ".golden-dataset.json"
    ledger = json.loads(ledger_path.read_text(encoding="utf-8"))
    assert ledger["content_sha256"]
    ds = pytest.importorskip("showcase_dataset")
    url = make_url(get_settings().database_url).set(database=COPY)
    engine = create_engine(url)
    try:
        with Session(engine) as db:
            # 1. Exact baseline.
            report = ds.verify_showcase(db, MEDIA)
            assert report["state"] == "baseline-verified", report

            # 2. Invariant to owner credential updates (login, display name, password, changed_at).
            db.execute(
                text(
                    "UPDATE users SET login_name = 'private-owner', display_name = 'Private', "
                    "password_hash = 'replaced-hash', password_changed_at = now()"
                )
            )
            assert ds.verify_showcase(db, MEDIA)["state"] == "baseline-verified"

            # 3. Valid operator edit -> invariant-valid-baseline-modified.
            db.execute(
                text(
                    "UPDATE plants SET label = 'Edited in DEV' "
                    "WHERE id = (SELECT min(id::text)::uuid FROM plants)"
                )
            )
            assert ds.verify_showcase(db, MEDIA)["state"] == "invariant-valid-baseline-modified"

            # 4. Domain damage (disabled owner) -> domain-invalid.
            db.execute(text("UPDATE users SET enabled = false"))
            assert ds.verify_showcase(db, MEDIA)["state"] == "domain-invalid"
            db.rollback()

            # 5. Media damage (orphan file in objects/) -> domain-invalid.
            orphan = MEDIA / "objects" / "zz" / ("0" * 32)
            orphan.parent.mkdir(parents=True, exist_ok=True)
            orphan.write_bytes(b"orphan")
            try:
                assert ds.verify_showcase(db, MEDIA)["state"] == "domain-invalid"
            finally:
                orphan.unlink()

            # 6. Stale plan_sha256 -> baseline-unavailable.
            original_ledger = ledger_path.read_text(encoding="utf-8")
            try:
                stale = dict(ledger)
                stale["plan_sha256"] = "0" * 64
                ledger_path.write_text(json.dumps(stale), encoding="utf-8")
                assert ds.verify_showcase(db, MEDIA)["state"] == "baseline-unavailable"
            finally:
                ledger_path.write_text(original_ledger, encoding="utf-8")
    finally:
        engine.dispose()
    # Outcomes the application derives rather than copies.
    assert query("SELECT count(*) FROM plants WHERE lifecycle = 'dead'") == sum(
        row.get("lifecycle") == "dead" for row in content["plants"]
    )
    assert query("SELECT count(*) FROM acquisitions WHERE accession_number IS NULL") == 0
    assert query("SELECT count(*) FROM events WHERE occurred_on_year > 2028") == 0
    assert query("SELECT count(*) FROM auth_sessions") == 0
    # Every photo keeps its credits and has a local copy without the embedded position.
    assert query(
        "SELECT count(*) FROM media_assets WHERE kind = 'external' AND attribution <> ''"
        " AND licence_label <> '' AND source_url LIKE 'https://commons.wikimedia.org/%'"
        " AND attachment_id IS NOT NULL"
    ) == len(photos)
    for path in media_files():
        if path.suffix != ".json":
            assert b"Exif" not in path.read_bytes()[:64]

    # The same request again reports the existing dataset; anything else would refuse.
    again = run("showcase_dataset.py", *arguments)
    assert again.returncode == 0, again.stderr
    assert query("SELECT count(*) FROM plants") == len(content["plants"])


def test_populated_target_is_refused() -> None:
    (MEDIA / ".golden-dataset.json").unlink()
    result = run("showcase_dataset.py", "generate")
    assert result.returncode == 1
    assert "no data changed" in result.stderr
    assert query("SELECT count(*) FROM users") == 1


def test_demo_target_guards_refuse_unsafe_targets(tmp_path: Path) -> None:
    """DEMO-003 R1: --demo-target must refuse missing opt-in, live/prod DBs, and wrong media."""
    base_url = make_url(get_settings().database_url)
    cases: list[tuple[str, dict[str, str], str]] = [
        (
            "missing_opt_in",
            {
                "FLORABASE_DEMO_PROVISION": "0",
                "FLORABASE_DATABASE_URL": base_url.set(
                    database="florabase_demo_next"
                ).render_as_string(hide_password=False),
                "FLORABASE_ATTACHMENT_STORAGE_ROOT": str(tmp_path / "media.next"),
            },
            "FLORABASE_DEMO_PROVISION=1",
        ),
        (
            "demo_readonly_enabled",
            {
                "FLORABASE_DEMO_PROVISION": "1",
                "FLORABASE_DEMO_READONLY": "true",
                "FLORABASE_DATABASE_URL": base_url.set(
                    database="florabase_demo_next"
                ).render_as_string(hide_password=False),
                "FLORABASE_ATTACHMENT_STORAGE_ROOT": str(tmp_path / "media.next"),
            },
            "FLORABASE_DEMO_READONLY must be false",
        ),
        (
            "live_demo_db_refused",
            {
                "FLORABASE_DEMO_PROVISION": "1",
                "FLORABASE_DEMO_READONLY": "false",
                "FLORABASE_DATABASE_URL": base_url.set(database="florabase_demo").render_as_string(
                    hide_password=False
                ),
                "FLORABASE_ATTACHMENT_STORAGE_ROOT": str(tmp_path / "media.next"),
            },
            "florabase_demo_next",
        ),
        (
            "prod_db_refused",
            {
                "FLORABASE_DEMO_PROVISION": "1",
                "FLORABASE_DEMO_READONLY": "false",
                "FLORABASE_DATABASE_URL": base_url.set(database="florabase").render_as_string(
                    hide_password=False
                ),
                "FLORABASE_ATTACHMENT_STORAGE_ROOT": str(tmp_path / "media.next"),
            },
            "florabase_demo_next",
        ),
        (
            "wrong_media_dir_refused",
            {
                "FLORABASE_DEMO_PROVISION": "1",
                "FLORABASE_DEMO_READONLY": "false",
                "FLORABASE_DATABASE_URL": base_url.set(
                    database="florabase_demo_next"
                ).render_as_string(hide_password=False),
                "FLORABASE_ATTACHMENT_STORAGE_ROOT": str(tmp_path / "media"),
            },
            "media.next",
        ),
    ]
    for label, overrides, expected in cases:
        env = dict(os.environ)
        env.update(overrides)
        result = subprocess.run(
            [sys.executable, str(SCRIPTS / "showcase_dataset.py"), "generate", "--demo-target"],
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        assert result.returncode == 1, f"{label}: expected refusal, got {result.returncode}"
        assert expected in result.stderr, f"{label}: {result.stderr!r}"


def test_gbif_pack_fetch_uses_v2_col_xr_and_rejects_bad_tiles(tmp_path: Path) -> None:
    """DEMO-003 B1: offline mocked-transport test for CoL XR v2 match, key reuse, and 400 checks."""
    gbif_pack_mod = pytest.importorskip("showcase_gbif_pack")

    mvt_fixture = (
        Path(__file__).resolve().parents[1]
        / "fixtures"
        / "gbif"
        / "welwitschia_mirabilis_1_1_1.mvt"
    ).read_bytes()
    seen_requests: list[httpx.Request] = []

    async def no_sleep(_: float) -> None:
        return None

    def make_transport(*, bad_400: bool = False, match_type: str = "EXACT") -> httpx.MockTransport:
        def handler(request: httpx.Request) -> httpx.Response:
            seen_requests.append(request)
            ua = request.headers.get("User-Agent", "")
            assert "https://github.com/" in ua
            assert "@" not in ua
            if request.url.path == "/v2/species/match":
                assert request.url.params.get("scientificName") == "Aloe vera"
                assert request.url.params.get("checklistKey") == GBIF_COL_XR_CHECKLIST_KEY
                return httpx.Response(
                    200,
                    json={
                        "usage": {
                            "key": "C46V",
                            "name": "Aloe vera (L.) Burm.f.",
                            "canonicalName": "Aloe vera",
                            "rank": "SPECIES",
                            "status": "ACCEPTED",
                        },
                        "diagnostics": {"matchType": match_type, "confidence": 99},
                    },
                )
            if request.url.path == "/v1/occurrence/search":
                assert request.url.params.get("taxon_key") == "C46V"
                assert request.url.params.get("checklistKey") == GBIF_COL_XR_CHECKLIST_KEY
                return httpx.Response(200, json={"count": 4200})
            if request.url.path.startswith("/v2/map/occurrence/adhoc/"):
                assert request.url.params.get("taxonKey") == "C46V"
                assert request.url.params.get("checklistKey") == GBIF_COL_XR_CHECKLIST_KEY
                # Tiles are descended from zoom 2 to zoom 4; only one branch holds occurrences.
                if request.url.path.endswith(("/2/2/2.mvt", "/3/4/4.mvt", "/4/8/8.mvt")):
                    return httpx.Response(200, content=mvt_fixture)
                if request.url.path.endswith("/2/0/0.mvt"):
                    if bad_400:
                        return httpx.Response(400, content=b"Invalid taxonKey parameter")
                    return httpx.Response(400, content=EMPTY_MVT_LAYER_ERROR.encode("utf-8"))
                return httpx.Response(204)
            raise AssertionError(f"Unexpected request: {request.url}")

        return httpx.MockTransport(handler)

    # 1. Happy path: v2 CoL XR match -> C46V sent to occurrence & MVT calls, valid pack written.
    out_ok = tmp_path / "ok.json"
    pack = asyncio.run(
        gbif_pack_mod.fetch_pack(
            out_ok, names=["Aloe vera"], transport=make_transport(), sleep=no_sleep
        )
    )
    assert out_ok.is_file()
    assert pack["items"][0]["external_id"] == "C46V"
    assert pack["items"][0]["cell_count"] > 0
    assert any(r.url.path == "/v2/species/match" for r in seen_requests)
    assert not any(r.url.path == "/v1/species/match" for r in seen_requests)
    tile_paths = [r.url.path for r in seen_requests if "/map/occurrence/adhoc/" in r.url.path]
    assert any(path.endswith("/4/8/8.mvt") for path in tile_paths)
    assert len(tile_paths) == 16 + 4 + 4

    # 2. Unexpected HTTP 400 on a tile fails and writes no output file.
    out_bad_400 = tmp_path / "bad400.json"
    with pytest.raises(gbif_pack_mod.GbifPackError, match="ProviderResponseError"):
        asyncio.run(
            gbif_pack_mod.fetch_pack(
                out_bad_400,
                names=["Aloe vera"],
                transport=make_transport(bad_400=True),
                sleep=no_sleep,
            )
        )
    assert not out_bad_400.exists()

    # 3. Non-EXACT match fails and writes no output file.
    out_fuzzy = tmp_path / "fuzzy.json"
    with pytest.raises(gbif_pack_mod.GbifPackError):
        asyncio.run(
            gbif_pack_mod.fetch_pack(
                out_fuzzy,
                names=["Aloe vera"],
                transport=make_transport(match_type="FUZZY"),
                sleep=no_sleep,
            )
        )
    assert not out_fuzzy.exists()


def test_demo_target_gbif_pack_requires_complete_species_match() -> None:
    """DEMO-003 B2: --demo-target rejects incomplete GBIF packs before inserting rows."""
    gbif_pack_mod = pytest.importorskip("showcase_gbif_pack")

    db = MagicMock()
    partial_pack = {
        "schema_version": 1,
        "source": "GBIF",
        "attribution": "GBIF test",
        "fetched_at": "2026-12-23T00:00:00+00:00",
        "checklist_key": GBIF_COL_XR_CHECKLIST_KEY,
        "items": [
            {
                "scientific_name": "Aloe vera",
                "external_id": "C46V",
                "canonical_name": "Aloe vera",
                "rank": "SPECIES",
                "taxonomic_status": "ACCEPTED",
                "total_matching_records": 100,
                "eligible_mapped_records": 80,
                "resolution": 512,
                "cell_count": 1,
                "bounds": [0.0, 0.0, 1.0, 1.0],
                "cells": {"1": [10], "2": [], "3": [], "4": [], "5": []},
            }
        ],
    }
    identities = {"Aloe vera": uuid7(), "Ficus carica": uuid7()}
    with pytest.raises(gbif_pack_mod.GbifPackError, match="Ficus carica"):
        gbif_pack_mod.import_gbif_pack(db, identities, partial_pack, require_complete=True)
    db.execute.assert_not_called()


def test_local_reference_enrichment_checks(tmp_path: Path) -> None:
    """DEMO-003 B3: unconfigured returns not_configured; missing/failed local refs fail."""
    ds = pytest.importorskip("showcase_dataset")

    unconfigured_settings = Settings(
        _env_file=None,
        wfo_snapshot_path=None,
        wcvp_snapshot_path=None,
        wcvp_v16_snapshot_path=None,
    )
    client = MagicMock()
    assert (
        ds._enrich_local_references(client, unconfigured_settings, [str(uuid7())], demo_target=True)
        == "not_configured"
    )

    configured_settings = Settings(
        _env_file=None,
        wfo_snapshot_path=tmp_path / "missing-wfo.sqlite",
        wcvp_v16_snapshot_path=tmp_path / "missing-wcvp.sqlite",
    )
    sources_resp = MagicMock(status_code=200)
    sources_resp.json.return_value = [
        {"key": "wfo", "kind": "local", "availability": "dataset_missing"},
        {"key": "wcvp", "kind": "local", "availability": "ready"},
    ]
    client.get.return_value = sources_resp
    with pytest.raises(ds.ShowcaseError, match="wfo"):
        ds._enrich_local_references(client, configured_settings, [str(uuid7())], demo_target=True)

    # Ready sources but /enrichment/run reports failed > 0 -> must fail.
    sources_resp.json.return_value = [
        {"key": "wfo", "kind": "local", "availability": "ready"},
        {"key": "wcvp", "kind": "local", "availability": "ready"},
    ]
    run_resp = MagicMock(status_code=200)
    run_resp.json.return_value = {
        "requested": 1,
        "linked": 0,
        "needs_review": 0,
        "not_found": 0,
        "unavailable": 0,
        "failed": 1,
        "results": [
            {"identity_id": str(uuid7()), "outcome": "failed", "sources": {"wfo": "failed"}}
        ],
    }
    client.post.return_value = run_resp
    with pytest.raises(ds.ShowcaseError, match="failed=1"):
        ds._enrich_local_references(client, configured_settings, [str(uuid7())], demo_target=True)
