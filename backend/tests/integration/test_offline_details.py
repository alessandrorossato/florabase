"""OFFLINE-PACK-001: what a phone keeps is exactly what the record's own page would have read."""

from collections.abc import Iterator
from typing import Any, get_args

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session

from florabase.acquisitions.schemas import AcquisitionCreate
from florabase.acquisitions.service import create_acquisition, link
from florabase.auth.dependencies import require_authenticated_actor
from florabase.db.session import get_database_session
from florabase.main import app
from florabase.offline_details.schemas import DetailKind
from florabase.seed_lots.model import SeedLot

from .test_golden_dataset import copy_url, run, succeed

pytestmark = pytest.mark.integration
COPY = "golden_offline"
MOST_DETAIL_READS = 16


@pytest.fixture(scope="module")
def golden_copy() -> Iterator[str]:
    """Every kind of record with its history, from the reviewed golden scenarios."""
    succeed("create-copy", "--copy", COPY)
    try:
        # The smoke profile has no cuttings.
        succeed("generate", "--profile", "comprehensive", "--copy", COPY)
        yield COPY
    finally:
        assert run("retire-copy", "--copy", COPY).returncode == 0


RECORD_PATHS = {
    "plant": "plants",
    "plant_group": "plant-groups",
    "seed_lot": "seed-lots",
    "sowing": "sowings",
    "vegetative_lot": "vegetative-lots",
    "propagation_attempt": "propagation-attempts",
    "botanical_identity": "botanical-identities",
    "supplier": "suppliers",
    "order": "orders",
    "acquisition": "acquisitions",
}
# Each part of a record's details and the read of the record's own page that it stands for.
OWN_READS = {
    "photos": "/api/v1/collection-records/{kind}/{id}/photos",
    "primary_photo": "/api/v1/collection-records/{kind}/{id}/primary-photo",
    "moves": "{record}/moves",
    "identifications": "{record}/identifications",
    "germination": "{record}/germination",
    "propagation": "{record}/propagation-summary",
    "detail": "{record}",
    "names": "{record}/synonyms",
    "profile": "{record}/profile",
    "native_ranges": "{record}/profile/native-ranges",
    "about": "{record}/about",
    "external_taxon_link": "{record}/external-taxon-link",
    "cover": "{record}/cover-image",
}


@pytest.fixture
def golden_api(golden_copy: str) -> Iterator[tuple[TestClient, list[str]]]:
    engine = create_engine(copy_url(golden_copy))
    statements: list[str] = []
    event.listen(engine, "before_cursor_execute", lambda *call: statements.append(call[2]))
    with engine.connect() as connection:

        def database() -> Iterator[Session]:
            with Session(bind=connection, join_transaction_mode="create_savepoint") as session:
                yield session

        # The golden scenarios have no acquisition: one with material and one without.
        for session in database():
            lot = session.scalars(
                select(SeedLot).where(
                    SeedLot.producer_plant_id.is_(None),
                    SeedLot.producer_plant_group_id.is_(None),
                )
            ).first()
            assert lot is not None
            for collector in ("A. Collector", None):
                acquisition = create_acquisition(
                    session, AcquisitionCreate(collector=collector), actor_user_id=None
                )
                if collector:
                    link(session, acquisition.id, "seed_lot", lot.id)
            session.commit()
        statements.clear()

        app.dependency_overrides[get_database_session] = database
        app.dependency_overrides[require_authenticated_actor] = lambda: None
        try:
            yield TestClient(app), statements
        finally:
            app.dependency_overrides.clear()
            connection.rollback()
    engine.dispose()


@pytest.mark.parametrize("kind", get_args(DetailKind))
def test_offline_details_are_what_each_record_answers_on_its_own(
    golden_api: tuple[TestClient, list[str]], kind: str
) -> None:
    client, _statements = golden_api

    def read_all(limit: int) -> list[dict[str, Any]]:
        found: list[dict[str, Any]] = []
        query: dict[str, str | int] = {"kind": kind, "limit": limit}
        while True:
            response = client.get("/api/v1/offline/details", params=query)
            assert response.status_code == 200, response.text
            assert len(response.json()["items"]) <= limit
            found.extend(response.json()["items"])
            if response.json()["next_after"] is None:
                return found
            query["after"] = response.json()["next_after"]

    whole = read_all(100)
    assert whole
    items = {item["id"]: item for item in whole}
    assert list(items) == sorted(items)

    for record_id, item in items.items():
        for part, answer in item.items():
            if part in {"id", "kind", "cover_hash"}:
                continue
            if kind == "order":
                # Its own page reads the lots 50 at a time.
                answer = answer | {"seed_lots_limit": 50, "vegetative_lots_limit": 50}
                assert len(answer["seed_lots"]) <= 50
            record = f"/api/v1/{RECORD_PATHS.get(kind)}/{record_id}"
            response = client.get(OWN_READS[part].format(kind=kind, id=record_id, record=record))
            if part == "profile" and answer is None:
                assert response.json()["detail"]["code"] == "botanical_profile_not_found"
                continue
            assert response.status_code == 200, (part, response.text)
            assert answer == response.json(), (part, record_id)

    # Read again a few at a time: nothing is missed or repeated between two pages.
    assert read_all(7) == whole


@pytest.mark.parametrize("kind", get_args(DetailKind))
def test_offline_details_cost_the_same_for_one_record_or_all(
    golden_api: tuple[TestClient, list[str]], kind: str
) -> None:
    client, statements = golden_api
    counts = []
    for limit in (1, 100):
        statements.clear()
        assert client.get(f"/api/v1/offline/details?kind={kind}&limit={limit}").status_code == 200
        counts.append(len([item for item in statements if item.startswith("SELECT")]))
    # A read is skipped when no record of the page needs it, never repeated for each record.
    assert counts[1] <= MOST_DETAIL_READS, counts
    assert counts[1] - counts[0] <= 2, counts
