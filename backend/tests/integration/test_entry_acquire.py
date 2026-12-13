"""ENTRY-FLOW-001: atomic acquisition endpoint PostgreSQL integration tests."""

from pathlib import Path
from typing import Any
from uuid import uuid7

import pytest
from sqlalchemy import Connection, func, select
from sqlalchemy.orm import Session
from test_taxonomy import META, SECOND, SPECIES, UNPLACED, data

from florabase.acquisitions import service as acquisitions_service
from florabase.acquisitions.model import Acquisition
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.cuttings.model import VegetativeLot
from florabase.entry import service as entry_service
from florabase.main import app
from florabase.orders.model import Order
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.suppliers.model import Supplier
from florabase.taxonomy.api import source_dependency
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.snapshot import build_index
from florabase.taxonomy.source import WfoSource

from .test_supplier_api import ORIGIN, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration
URL = "/api/v1/entry/acquire"


@pytest.fixture
def source(tmp_path: Path) -> Any:
    destination = tmp_path / "wfo.sqlite"
    build_index(destination, *data(), META)
    app.dependency_overrides[source_dependency] = lambda: WfoSource(destination)
    yield
    app.dependency_overrides.pop(source_dependency, None)


def post(browser: tuple[str, str], body: dict[str, Any]) -> tuple[int, dict[str, str], Any]:
    cookie, csrf = browser
    return request(
        "POST", URL, body=body, headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}
    )


def counts(connection: Connection) -> dict[str, int]:
    models = {
        "identities": BotanicalIdentity,
        "wfo_links": WfoLink,
        "suppliers": Supplier,
        "orders": Order,
        "acquisitions": Acquisition,
        "seed_lots": SeedLot,
        "plants": Plant,
        "plant_groups": PlantGroup,
        "vegetative_lots": VegetativeLot,
    }
    with Session(bind=connection) as db:
        return {
            name: int(db.scalar(select(func.count()).select_from(model)) or 0)
            for name, model in models.items()
        }


def test_got_seeds_creates_species_wfo_supplier_order_acquisition_and_seed_lot_atomically(
    database_connection: Connection, authenticated_browser: tuple[str, str], source: None
) -> None:
    before = counts(database_connection)
    accession = f"ACC-{uuid7().hex[:8]}"
    status, headers, body = post(
        authenticated_browser,
        {
            "identity": {
                "new": {
                    "scientific_name": "Genus species",
                    "common_names": [
                        {"name": "Test flora", "language": "en", "is_preferred": True}
                    ],
                    "wfo": {"source_taxon_id": SPECIES},
                }
            },
            "supplier": {"new": {"name": "Entry Seed Co " + uuid7().hex[:6], "kind": "seller"}},
            "order": {
                "new": {
                    "order_reference": "ORD-" + uuid7().hex[:6],
                    "ordered_on": {"precision": "day", "year": 2026, "month": 12, "day": 13},
                    "total_price": "19.90",
                    "currency": "EUR",
                }
            },
            "acquisition": {
                "new": {
                    "accession_number": accession,
                    "provenance_type": "G",
                }
            },
            "material": {
                "kind": "seed_lot",
                "label": "Packet #1",
                "source_kind": "purchased",
                "acquisition_date": {"precision": "day", "year": 2026, "month": 12, "day": 13},
                "quantity": {"kind": "seed_count", "value": "25", "is_approximate": True},
                "notes": "Fresh harvest",
            },
        },
    )
    assert status == 201, body
    assert body["record_kind"] == "seed_lot"
    assert body["identity_created"] is True
    assert body["wfo_linked"] is True
    assert body["supplier_created"] is True
    assert body["order_created"] is True
    assert body["acquisition_created"] is True
    assert headers["location"] == f"/api/v1/seed-lots/{body['record_id']}"

    after = counts(database_connection)
    assert after["identities"] == before["identities"] + 1
    assert after["wfo_links"] == before["wfo_links"] + 1
    assert after["suppliers"] == before["suppliers"] + 1
    assert after["orders"] == before["orders"] + 1
    assert after["acquisitions"] == before["acquisitions"] + 1
    assert after["seed_lots"] == before["seed_lots"] + 1

    with Session(bind=database_connection) as db:
        lot = db.get(SeedLot, body["record_id"])
        assert lot is not None
        assert str(lot.botanical_identity_id) == body["identity_id"]
        assert str(lot.supplier_id) == body["supplier_id"]
        assert str(lot.order_id) == body["order_id"]
        assert str(lot.acquisition_id) == body["acquisition_id"]
        order = db.get(Order, body["order_id"])
        assert order is not None
        assert str(order.supplier_id) == body["supplier_id"]


def test_got_plant_plant_group_and_vegetative_lot_happy_paths(
    database_connection: Connection, authenticated_browser: tuple[str, str], source: None
) -> None:
    # Plant with new species + new supplier
    plant_res = post(
        authenticated_browser,
        {
            "identity": {"new": {"scientific_name": "Plantus " + uuid7().hex[:6]}},
            "supplier": {"new": {"name": "Nursery " + uuid7().hex[:6], "kind": "nursery"}},
            "material": {
                "kind": "plant",
                "label": "Bench pot",
                "direct_origin_kind": "purchased",
            },
        },
    )
    assert plant_res[0] == 201, plant_res[2]
    assert plant_res[1]["location"] == f"/api/v1/plants/{plant_res[2]['record_id']}"
    identity_id = plant_res[2]["identity_id"]
    supplier_id = plant_res[2]["supplier_id"]

    # PlantGroup reusing identity + supplier
    group_res = post(
        authenticated_browser,
        {
            "identity": {"existing_id": identity_id},
            "supplier": {"existing_id": supplier_id},
            "material": {
                "kind": "plant_group",
                "label": "Seedling tray",
                "direct_origin_kind": "gift_exchange",
                "quantity": {"value": 8, "is_approximate": False},
            },
        },
    )
    assert group_res[0] == 201, group_res[2]
    assert group_res[2]["identity_created"] is False
    assert group_res[2]["supplier_created"] is False
    assert group_res[1]["location"] == f"/api/v1/plant-groups/{group_res[2]['record_id']}"

    # VegetativeLot with existing identity, existing supplier, new order
    cut_res = post(
        authenticated_browser,
        {
            "identity": {"existing_id": identity_id},
            "supplier": {"existing_id": supplier_id},
            "order": {"new": {"order_reference": "CUT-" + uuid7().hex[:6]}},
            "material": {
                "kind": "vegetative_lot",
                "material_type": "stem_cutting",
                "source_kind": "purchased",
                "initial_quantity": {"value": 5, "is_approximate": True},
            },
        },
    )
    assert cut_res[0] == 201, cut_res[2]
    assert cut_res[2]["order_created"] is True
    assert cut_res[1]["location"] == f"/api/v1/vegetative-lots/{cut_res[2]['record_id']}"


def test_existing_order_inherits_supplier_and_rejects_supplier_mismatch(
    database_connection: Connection, authenticated_browser: tuple[str, str], source: None
) -> None:
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}

    sup_a = request(
        "POST",
        "/api/v1/suppliers",
        body={"name": "Supplier A " + uuid7().hex[:6], "kind": "seller"},
        headers=headers,
    )[2]["id"]
    sup_b = request(
        "POST",
        "/api/v1/suppliers",
        body={"name": "Supplier B " + uuid7().hex[:6], "kind": "seller"},
        headers=headers,
    )[2]["id"]
    order_a = request(
        "POST",
        "/api/v1/orders",
        body={"supplier_id": sup_a, "order_reference": "INHERIT-1"},
        headers=headers,
    )[2]["id"]

    # Omitting supplier inherits order_a's supplier (R4)
    ok_status, _, ok_body = post(
        authenticated_browser,
        {
            "identity": {"new": {"scientific_name": "Inherit " + uuid7().hex[:6]}},
            "order": {"existing_id": order_a},
            "material": {"kind": "seed_lot", "source_kind": "purchased"},
        },
    )
    assert ok_status == 201, ok_body
    assert ok_body["supplier_id"] == sup_a
    assert ok_body["order_id"] == order_a

    # Explicit mismatched supplier -> 409 order_supplier_conflict and full rollback
    before = counts(database_connection)
    bad_status, _, bad_body = post(
        authenticated_browser,
        {
            "identity": {"new": {"scientific_name": "Mismatch " + uuid7().hex[:6]}},
            "supplier": {"existing_id": sup_b},
            "order": {"existing_id": order_a},
            "material": {"kind": "seed_lot", "source_kind": "purchased"},
        },
    )
    assert bad_status == 409, bad_body
    assert bad_body["detail"]["code"] == "order_supplier_conflict"
    assert counts(database_connection) == before


def test_error_paths_404_409_422_503_and_auth_leave_nothing_behind(
    database_connection: Connection, authenticated_browser: tuple[str, str], source: None
) -> None:
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}

    # Create a retired supplier for 409 supplier_retired
    retired_id = request(
        "POST",
        "/api/v1/suppliers",
        body={"name": "Retired " + uuid7().hex[:6], "kind": "nursery"},
        headers=headers,
    )[2]["id"]
    assert request("POST", f"/api/v1/suppliers/{retired_id}/retire", headers=headers)[0] == 200

    before = counts(database_connection)
    cases: list[tuple[dict[str, Any], int, str | None]] = [
        # 404 unknown identity
        (
            {"identity": {"existing_id": str(uuid7())}, "material": {"kind": "plant"}},
            404,
            "botanical_identity_not_found",
        ),
        # 404 unknown supplier
        (
            {
                "identity": {"new": {"scientific_name": "MissingSup " + uuid7().hex[:6]}},
                "supplier": {"existing_id": str(uuid7())},
                "material": {"kind": "seed_lot"},
            },
            404,
            "supplier_not_found",
        ),
        # 404 unknown order
        (
            {
                "identity": {"new": {"scientific_name": "MissingOrd " + uuid7().hex[:6]}},
                "order": {"existing_id": str(uuid7())},
                "material": {"kind": "seed_lot", "source_kind": "purchased"},
            },
            404,
            "order_not_found",
        ),
        # 404 unknown location rolls back new species + new supplier + new order
        (
            {
                "identity": {"new": {"scientific_name": "MissingLoc " + uuid7().hex[:6]}},
                "supplier": {"new": {"name": "TempSup " + uuid7().hex[:6], "kind": "seller"}},
                "order": {"new": {"order_reference": "TEMP-ORD"}},
                "material": {
                    "kind": "seed_lot",
                    "source_kind": "purchased",
                    "location_id": str(uuid7()),
                },
            },
            404,
            "location_not_found",
        ),
        # 404 unknown acquisition rolls back freshly created seed lot + species
        (
            {
                "identity": {"new": {"scientific_name": "MissingAcq " + uuid7().hex[:6]}},
                "acquisition": {"existing_id": str(uuid7())},
                "material": {"kind": "seed_lot"},
            },
            404,
            "acquisition_not_found",
        ),
        # 409 retired supplier when creating new order
        (
            {
                "identity": {"new": {"scientific_name": "RetiredOrd " + uuid7().hex[:6]}},
                "supplier": {"existing_id": retired_id},
                "order": {"new": {"order_reference": "RET-1"}},
                "material": {"kind": "seed_lot", "source_kind": "purchased"},
            },
            409,
            "supplier_retired",
        ),
        # 422 WFO name mismatch
        (
            {
                "identity": {
                    "new": {
                        "scientific_name": "Wrong name " + uuid7().hex[:6],
                        "wfo": {"source_taxon_id": SECOND},
                    }
                },
                "material": {"kind": "plant"},
            },
            422,
            "wfo_name_mismatch",
        ),
        # 422 unplaced WFO taxon
        (
            {
                "identity": {
                    "new": {
                        "scientific_name": "Unplaced species",
                        "wfo": {"source_taxon_id": UNPLACED},
                    }
                },
                "material": {"kind": "plant"},
            },
            422,
            "wfo_not_linkable",
        ),
    ]
    for payload, expected_status, expected_code in cases:
        status, _, body = post(authenticated_browser, payload)
        assert status == expected_status, (payload, body)
        if expected_code is not None:
            assert body["detail"]["code"] == expected_code
    assert counts(database_connection) == before

    # 401 unauthenticated and 403 missing CSRF
    sample = {"identity": {"new": {"scientific_name": "AuthTest"}}, "material": {"kind": "plant"}}
    assert request("POST", URL, body=sample)[0] == 401
    assert request("POST", URL, body=sample, headers={"cookie": cookie, "origin": ORIGIN})[0] == 403

    # 503 WFO unavailable
    app.dependency_overrides[source_dependency] = lambda: WfoSource(None)
    try:
        s503, _, b503 = post(
            authenticated_browser,
            {
                "identity": {
                    "new": {
                        "scientific_name": "Genus species",
                        "wfo": {"source_taxon_id": SPECIES},
                    }
                },
                "material": {"kind": "seed_lot"},
            },
        )
        assert s503 == 503
        assert b503["detail"]["code"] == "taxonomy_unavailable"
        assert counts(database_connection) == before
    finally:
        app.dependency_overrides.pop(source_dependency, None)


def test_forced_failure_after_seed_lot_flush_rolls_back_everything(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    source: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """When acquisition attachment fails AFTER the seed lot is flushed, nothing commits."""
    before = counts(database_connection)
    flushed_seed_lot_id: list[Any] = []

    def boom(database: Session, _kind: str, record: Any, **_kwargs: Any) -> Any:
        # Confirm the seed lot row is already flushed inside the open transaction.
        assert database.get(SeedLot, record.id) is not None
        flushed_seed_lot_id.append(record.id)
        raise entry_service.EntryError(
            409, "forced_post_flush_failure", "Simulated failure after seed lot flush"
        )

    monkeypatch.setattr(acquisitions_service, "attach_on_create", boom)

    status, _, body = post(
        authenticated_browser,
        {
            "identity": {
                "new": {
                    "scientific_name": "Genus second",
                    "wfo": {"source_taxon_id": SECOND},
                }
            },
            "supplier": {"new": {"name": "Rollback Nursery " + uuid7().hex[:6], "kind": "seller"}},
            "order": {"new": {"order_reference": "ROLLBACK-1"}},
            "acquisition": {"new": {"accession_number": "RB-" + uuid7().hex[:6]}},
            "material": {"kind": "seed_lot", "source_kind": "purchased"},
        },
    )
    assert status == 409, body
    assert body["detail"]["code"] == "forced_post_flush_failure"
    assert len(flushed_seed_lot_id) == 1
    assert counts(database_connection) == before
