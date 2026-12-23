"""DEMO-002: the showcase dataset fills one empty disposable copy, or changes nothing."""

import json
import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from PIL import Image
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from florabase.core.config import get_settings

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
                        "external_id": "2777724",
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
    for table, kind in TABLES.items():
        assert query(f"SELECT count(*) FROM {table}") == len(content[kind]), table
    assert query("SELECT count(*) FROM seed_lots") == len(plan.index(content)["seed_lots"])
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
