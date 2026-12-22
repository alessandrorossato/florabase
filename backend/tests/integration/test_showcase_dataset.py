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


def test_leap_day_generation_matches_the_content(pack: Path) -> None:
    content, photos = plan.load_content(), plan.load_photos()
    arguments = ("generate", "--photos", str(pack), "--anchor", ANCHOR)
    result = run("showcase_dataset.py", *arguments)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["local_photos"] == len(photos)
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
