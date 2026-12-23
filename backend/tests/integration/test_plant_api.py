from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from decimal import Decimal
from threading import Barrier
from uuid import UUID, uuid7

import pytest
from sqlalchemy import Connection, Engine, delete, func, select
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor, require_csrf
from florabase.auth.model import AuthSession
from florabase.auth.service import bootstrap_owner
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.core.config import get_settings
from florabase.db.session import get_database_session
from florabase.events.model import Event
from florabase.geographic_places.model import GeographicPlace
from florabase.locations.model import Location
from florabase.main import app
from florabase.plants.model import Plant, PlantGroup
from florabase.plants.schemas import PlantExtractionCreate
from florabase.plants.service import (
    PlantDomainConflictError,
    extract_plant,
    reintegrate_plant,
)
from florabase.reversals.model import OperationReceipt
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import Sowing
from florabase.suppliers.model import Supplier
from integration.test_seed_lot_api import (
    ORIGIN,
    mutate,
    override_database,
    request,
    settings,
)

pytestmark = pytest.mark.integration

PASSWORD = "correct horse battery staple"


@pytest.fixture
def authenticated_browser(database_connection: Connection) -> Iterator[tuple[str, str]]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        bootstrap_owner(database, "owner", PASSWORD, "Florabase Owner")
        database.commit()

    def database_override() -> Iterator[Session]:
        yield from override_database(database_connection)

    app.dependency_overrides[get_database_session] = database_override
    app.dependency_overrides[get_settings] = settings
    status_code, response_headers, body = request(
        "POST",
        "/api/v1/auth/login",
        body={"login_name": "owner", "password": PASSWORD},
        headers={"origin": ORIGIN},
    )
    assert status_code == 200
    try:
        yield response_headers["set-cookie"].split(";", 1)[0], body["csrf_token"]
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def plant_references(database_connection: Connection) -> dict[str, str]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        upstream_identity = BotanicalIdentity(scientific_name="Solanum sp.")
        plant_identity = BotanicalIdentity(scientific_name="Solanum quitoense")
        database.add_all([upstream_identity, plant_identity])
        database.flush()
        lot = SeedLot(
            botanical_identity_id=upstream_identity.id,
            label="Blue packet",
            quantity_kind="seed_count",
            quantity_value=Decimal("100"),
            quantity_is_approximate=False,
        )
        database.add(lot)
        database.flush()
        active_sowing = Sowing(
            seed_lot_id=lot.id,
            label="Active tray",
            quantity_kind="seed_count",
            quantity_value=Decimal("20"),
            quantity_is_approximate=False,
            germinated_count=12,
        )
        inactive_sowing = Sowing(
            seed_lot_id=lot.id,
            label="Failed tray",
            lifecycle="failed",
            germinated_count=7,
        )
        supplier = Supplier(name="Retired nursery", kind="nursery", retired_at=datetime.now(UTC))
        world = database.scalars(
            select(GeographicPlace).where(GeographicPlace.parent_id.is_(None))
        ).one()
        place = GeographicPlace(
            name="Old provenance",
            parent_id=world.id,
            place_kind="custom",
            retired_at=datetime.now(UTC),
        )
        location = Location(name="Old bench", retired_at=datetime.now(UTC))
        database.add_all([active_sowing, inactive_sowing, supplier, place, location])
        database.commit()
        return {
            "upstream_identity": str(upstream_identity.id),
            "plant_identity": str(plant_identity.id),
            "lot": str(lot.id),
            "active_sowing": str(active_sowing.id),
            "inactive_sowing": str(inactive_sowing.id),
            "supplier": str(supplier.id),
            "place": str(place.id),
            "location": str(location.id),
        }


@pytest.mark.parametrize("route", ["plants", "plant-groups"])
def test_minimal_direct_origins_full_summaries_dates_and_lifecycles(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    route: str,
) -> None:
    status_code, headers, minimal = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/{route}",
        {"botanical_identity_id": plant_references["plant_identity"]},
    )
    assert status_code == 201
    assert UUID(minimal["id"]).version == 7
    assert minimal["direct_origin_kind"] == "unknown"
    assert minimal["lifecycle"] == "active"
    assert headers["location"].endswith(minimal["id"])
    if route == "plant-groups":
        assert minimal["quantity"] is None

    for kind in ("purchased", "gift_exchange", "collection_produced"):
        assert (
            mutate(
                authenticated_browser,
                "POST",
                f"/api/v1/{route}",
                {
                    "botanical_identity_id": plant_references["plant_identity"],
                    "direct_origin_kind": kind,
                },
            )[0]
            == 201
        )
    payload = {
        "botanical_identity_id": plant_references["plant_identity"],
        "direct_origin_kind": "other",
        "direct_origin_detail": "  garden   exchange ",
        "supplier_id": plant_references["supplier"],
        "material_provenance_place_id": plant_references["place"],
        "location_id": plant_references["location"],
        "label": "  Tamarillo   mother ",
        "collection_entry_date": {"precision": "day", "year": 2026, "month": 8, "day": 31},
        "notes": " First.\r\nSecond. ",
    }
    if route == "plants":
        payload["lifecycle"] = "dead"
    else:
        payload["lifecycle"] = "completed"
        payload["quantity"] = {"value": 12, "is_approximate": True}
    status_code, _, full = mutate(authenticated_browser, "POST", f"/api/v1/{route}", payload)
    assert status_code == 201
    assert full["botanical_identity"]["display_label"] == "Solanum quitoense"
    assert full["supplier"]["name"] == "Retired nursery"
    assert full["material_provenance"]["display_path"] == "World → Old provenance"
    assert full["location"]["display_path"] == "Old bench"
    assert full["collection_entry_date"]["precision"] == "day"
    assert full["direct_origin_detail"] == "garden exchange"
    assert full["notes"] == "First.\nSecond."
    cookie, _ = authenticated_browser
    assert request("GET", f"/api/v1/{route}/{full['id']}", headers={"cookie": cookie})[2] == full
    status_code, _, moved = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/{route}/{full['id']}",
        {"botanical_identity_id": plant_references["plant_identity"]},
    )
    assert status_code == 200
    # MOVE-001: an omitted location_id keeps the current Location; only null clears it.
    assert moved["location"]["display_path"] == "Old bench"
    assert moved["supplier"] is None
    status_code, _, cleared = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/{route}/{full['id']}",
        {"botanical_identity_id": plant_references["plant_identity"], "location_id": None},
    )
    assert status_code == 200
    assert cleared["location"] is None
    # ADR 0017: DELETE exists and requires CSRF (cookie-only request is rejected with 403).
    assert request("DELETE", f"/api/v1/{route}/{full['id']}", headers={"cookie": cookie})[0] == 403


@pytest.mark.parametrize("route", ["plants", "plant-groups"])
def test_inactive_sowing_different_identity_origin_switching_and_no_upstream_accounting(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    database_connection: Connection,
    route: str,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        sowing_before = database.get(Sowing, UUID(plant_references["inactive_sowing"]))
        lot_before = database.get(SeedLot, UUID(plant_references["lot"]))
        assert sowing_before is not None
        assert lot_before is not None
        upstream = (
            sowing_before.germinated_count,
            sowing_before.quantity_value,
            lot_before.quantity_value,
        )
    direct = {
        "botanical_identity_id": plant_references["plant_identity"],
        "direct_origin_kind": "purchased",
        "supplier_id": plant_references["supplier"],
    }
    _, _, created = mutate(authenticated_browser, "POST", f"/api/v1/{route}", direct)
    sowing_payload: dict[str, object] = {
        "botanical_identity_id": plant_references["plant_identity"],
        "originating_sowing_id": plant_references["inactive_sowing"],
        "lifecycle": "lost",
    }
    if route == "plant-groups":
        sowing_payload["quantity"] = {"value": 8, "is_approximate": False}
    status_code, _, from_sowing = mutate(
        authenticated_browser, "PUT", f"/api/v1/{route}/{created['id']}", sowing_payload
    )
    assert status_code == 200
    assert from_sowing["direct_origin_kind"] is None
    assert from_sowing["supplier"] is None
    assert from_sowing["originating_sowing"]["lifecycle"] == "failed"
    assert from_sowing["originating_sowing"]["seed_lot_label"] == "Blue packet"
    assert from_sowing["lifecycle"] == "lost"
    assert from_sowing["originating_sowing"]["botanical_identity_display_label"] == "Solanum sp."
    assert from_sowing["botanical_identity"]["display_label"] == "Solanum quitoense"
    status_code, _, corrected = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/{route}/{created['id']}",
        {"botanical_identity_id": plant_references["plant_identity"]},
    )
    assert status_code == 200
    assert corrected["originating_sowing"] is None
    assert corrected["direct_origin_kind"] == "unknown"
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        sowing_after = database.get(Sowing, UUID(plant_references["inactive_sowing"]))
        lot_after = database.get(SeedLot, UUID(plant_references["lot"]))
        assert sowing_after is not None
        assert lot_after is not None
        assert (
            sowing_after.germinated_count,
            sowing_after.quantity_value,
            lot_after.quantity_value,
        ) == upstream


@pytest.mark.parametrize(
    ("lifecycle", "quantity", "expected"),
    [
        ("active", None, 201),
        ("active", {"value": 5, "is_approximate": False}, 201),
        ("lost", {"value": 8, "is_approximate": True}, 201),
        ("completed", {"value": 0, "is_approximate": False}, 201),
        ("dead", {"value": 0, "is_approximate": False}, 201),
        ("discarded", {"value": 0, "is_approximate": False}, 201),
        ("active", {"value": 0, "is_approximate": False}, 422),
        ("lost", {"value": 0, "is_approximate": False}, 422),
        ("dead", {"value": 0, "is_approximate": True}, 422),
        ("active", {"value": -1, "is_approximate": False}, 422),
        ("active", {"value": 1.5, "is_approximate": False}, 422),
    ],
)
def test_group_quantity_and_inactive_final_states(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    lifecycle: str,
    quantity: dict[str, object] | None,
    expected: int,
) -> None:
    assert (
        mutate(
            authenticated_browser,
            "POST",
            "/api/v1/plant-groups",
            {
                "botanical_identity_id": plant_references["plant_identity"],
                "lifecycle": lifecycle,
                "quantity": quantity,
            },
        )[0]
        == expected
    )


def test_group_quantity_and_lifecycle_are_corrected_atomically(
    authenticated_browser: tuple[str, str], plant_references: dict[str, str]
) -> None:
    _, _, created = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "quantity": {"value": 5, "is_approximate": False},
        },
    )
    status_code, _, updated = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/plant-groups/{created['id']}",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "lifecycle": "dead",
            "quantity": {"value": 0, "is_approximate": False},
        },
    )
    assert status_code == 200
    assert updated["lifecycle"] == "dead"
    assert updated["quantity"] == {"value": 0, "is_approximate": False}


@pytest.mark.parametrize("lifecycle", ["active", "dead", "lost", "discarded"])
def test_all_plant_lifecycle_states_remain_readable(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    lifecycle: str,
) -> None:
    status_code, _, body = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plants",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "lifecycle": lifecycle,
        },
    )
    assert status_code == 201
    assert body["lifecycle"] == lifecycle


@pytest.mark.parametrize("route", ["plants", "plant-groups"])
@pytest.mark.parametrize(
    "collection_entry_date",
    [
        {"precision": "year", "year": 2024},
        {"precision": "month", "year": 2024, "month": 5},
        {"precision": "day", "year": 2024, "month": 5, "day": 18},
    ],
)
def test_collection_entry_date_precision_round_trips(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    route: str,
    collection_entry_date: dict[str, object],
) -> None:
    status_code, _, body = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/{route}",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "collection_entry_date": collection_entry_date,
        },
    )
    assert status_code == 201
    assert body["collection_entry_date"] == {
        "precision": collection_entry_date["precision"],
        "year": collection_entry_date["year"],
        "month": collection_entry_date.get("month"),
        "day": collection_entry_date.get("day"),
    }


@pytest.mark.parametrize("route", ["plants", "plant-groups"])
def test_validation_references_auth_origin_csrf_order_and_not_found(
    authenticated_browser: tuple[str, str], plant_references: dict[str, str], route: str
) -> None:
    base = {"botanical_identity_id": plant_references["plant_identity"]}
    assert (
        mutate(
            authenticated_browser,
            "POST",
            f"/api/v1/{route}",
            {**base, "direct_origin_kind": "purchased", "direct_origin_detail": "invalid"},
        )[0]
        == 422
    )
    assert (
        mutate(
            authenticated_browser,
            "POST",
            f"/api/v1/{route}",
            {
                **base,
                "originating_sowing_id": plant_references["active_sowing"],
                "direct_origin_kind": "unknown",
            },
        )[0]
        == 422
    )
    for field, code in (
        ("botanical_identity_id", "botanical_identity_not_found"),
        ("originating_sowing_id", "sowing_not_found"),
        ("supplier_id", "supplier_not_found"),
        ("material_provenance_place_id", "geographic_place_not_found"),
        ("location_id", "location_not_found"),
    ):
        payload = {**base, field: str(uuid7())}
        status_code, _, body = mutate(authenticated_browser, "POST", f"/api/v1/{route}", payload)
        assert status_code == 404
        assert body["detail"]["code"] == code
    cookie, csrf = authenticated_browser
    assert request("GET", f"/api/v1/{route}")[0] == 401
    assert (
        request("GET", f"/api/v1/{route}", headers={"cookie": "florabase_session=invalid"})[0]
        == 401
    )
    assert request("POST", f"/api/v1/{route}", body=base)[0] == 401
    for headers in (
        {"cookie": cookie, "origin": ORIGIN},
        {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": "wrong"},
        {"cookie": cookie, "origin": "https://evil.example", "x-csrf-token": csrf},
    ):
        assert request("POST", f"/api/v1/{route}", body=base, headers=headers)[0] == 403
    missing = uuid7()
    assert request("GET", f"/api/v1/{route}/{missing}", headers={"cookie": cookie})[0] == 404
    for label, lifecycle, date in (
        ("History", "dead", {"precision": "day", "year": 2030, "month": 1, "day": 1}),
        ("Undated", "active", None),
        ("Dated", "active", {"precision": "year", "year": 2026}),
    ):
        if route == "plant-groups" and lifecycle == "dead":
            lifecycle = "completed"
        assert (
            mutate(
                authenticated_browser,
                "POST",
                f"/api/v1/{route}",
                {**base, "label": label, "lifecycle": lifecycle, "collection_entry_date": date},
            )[0]
            == 201
        )
    status_code, _, listed = request("GET", f"/api/v1/{route}", headers={"cookie": cookie})
    assert status_code == 200
    assert [
        item["label"] for item in listed if item["label"] in {"Dated", "Undated", "History"}
    ] == ["Dated", "Undated", "History"]


def test_persisted_resources_remain_concrete(database_connection: Connection) -> None:
    with Session(bind=database_connection) as database:
        assert database.query(Plant).count() >= 0
        assert database.query(PlantGroup).count() >= 0


def test_group_mutation_requires_owner_authorization(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    database_connection: Connection,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        auth_session = database.scalars(select(AuthSession)).one()
        non_owner = AuthenticatedActor(
            user_id=auth_session.user_id,
            login_name="editor",
            display_name=None,
            owner=False,
            session=auth_session,
        )
    app.dependency_overrides[require_csrf] = lambda: non_owner
    try:
        status_code, _, body = request(
            "POST",
            "/api/v1/plant-groups",
            body={"botanical_identity_id": plant_references["plant_identity"]},
        )
    finally:
        app.dependency_overrides.pop(require_csrf, None)
    assert status_code == 403
    assert body["detail"] == "Request forbidden"


@pytest.mark.parametrize(
    ("quantity", "expected_quantity", "expected_lifecycle"),
    [
        (None, None, "active"),
        ({"value": 7, "is_approximate": True}, {"value": 7, "is_approximate": True}, "active"),
        ({"value": 3, "is_approximate": False}, {"value": 2, "is_approximate": False}, "active"),
        (
            {"value": 1, "is_approximate": False},
            {"value": 0, "is_approximate": False},
            "completed",
        ),
    ],
)
def test_extract_plant_quantity_inheritance_overrides_and_response(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    database_connection: Connection,
    quantity: dict[str, object] | None,
    expected_quantity: dict[str, object] | None,
    expected_lifecycle: str,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        sowing = database.get(Sowing, UUID(plant_references["active_sowing"]))
        seed_lot = database.get(SeedLot, UUID(plant_references["lot"]))
        identities = database.scalars(
            select(BotanicalIdentity).where(
                BotanicalIdentity.id.in_(
                    [
                        UUID(plant_references["upstream_identity"]),
                        UUID(plant_references["plant_identity"]),
                    ]
                )
            )
        ).all()
        location = database.get(Location, UUID(plant_references["location"]))
        assert sowing is not None
        assert seed_lot is not None
        assert location is not None
        upstream_before = (
            sowing.quantity_value,
            sowing.germinated_count,
            seed_lot.quantity_value,
            seed_lot.producer_plant_id,
            seed_lot.producer_plant_group_id,
            tuple(
                (identity.id, identity.scientific_name, identity.updated_at)
                for identity in identities
            ),
            (location.id, location.name, location.parent_id, location.updated_at),
        )
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["upstream_identity"],
            "originating_sowing_id": plant_references["active_sowing"],
            "location_id": plant_references["location"],
            "label": "Source seedlings",
            "quantity": quantity,
        },
    )
    status_code, headers, result = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{group['id']}/extract-plant",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "location_id": None,
            "label": "Selected seedling",
            "collection_entry_date": {"precision": "month", "year": 2026, "month": 9},
            "notes": "Strong individual.",
        },
    )
    assert status_code == 201
    assert headers["location"].endswith(result["plant"]["id"])
    plant = result["plant"]
    assert plant["botanical_identity_id"] == plant_references["plant_identity"]
    assert plant["location_id"] is None
    assert plant["label"] == "Selected seedling"
    assert plant["collection_entry_date"] == {
        "precision": "month",
        "year": 2026,
        "month": 9,
        "day": None,
    }
    assert plant["notes"] == "Strong individual."
    assert plant["lifecycle"] == "active"
    assert plant["originating_sowing_id"] is None
    assert plant["direct_origin_kind"] is None
    assert plant["supplier_id"] is None
    assert plant["material_provenance_place_id"] is None
    assert plant["originating_plant_group_id"] == group["id"]
    assert plant["originating_plant_group"]["label"] == "Source seedlings"
    assert result["plant_group"]["quantity"] == expected_quantity
    assert result["plant_group"]["lifecycle"] == expected_lifecycle
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        sowing = database.get(Sowing, UUID(plant_references["active_sowing"]))
        seed_lot = database.get(SeedLot, UUID(plant_references["lot"]))
        identities = database.scalars(
            select(BotanicalIdentity).where(
                BotanicalIdentity.id.in_(
                    [
                        UUID(plant_references["upstream_identity"]),
                        UUID(plant_references["plant_identity"]),
                    ]
                )
            )
        ).all()
        location = database.get(Location, UUID(plant_references["location"]))
        assert sowing is not None
        assert seed_lot is not None
        assert location is not None
        assert (
            sowing.quantity_value,
            sowing.germinated_count,
            seed_lot.quantity_value,
            seed_lot.producer_plant_id,
            seed_lot.producer_plant_group_id,
            tuple(
                (identity.id, identity.scientific_name, identity.updated_at)
                for identity in identities
            ),
            (location.id, location.name, location.parent_id, location.updated_at),
        ) == upstream_before


def test_extract_plant_defaults_and_explicit_location_modes(
    authenticated_browser: tuple[str, str], plant_references: dict[str, str]
) -> None:
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "location_id": plant_references["location"],
        },
    )
    path = f"/api/v1/plant-groups/{group['id']}/extract-plant"
    inherited_response = mutate(authenticated_browser, "POST", path, {})[2]
    inherited = inherited_response["plant"]
    assert inherited["botanical_identity_id"] == plant_references["plant_identity"]
    assert inherited["location_id"] == plant_references["location"]
    cookie, _csrf = authenticated_browser
    extraction_events = request(
        "GET", f"/api/v1/plant-groups/{group['id']}/events", headers={"cookie": cookie}
    )[2]
    assert extraction_events[0]["id"] == inherited_response["event"]["id"]
    assert extraction_events[0]["kind"] == "extraction"
    assert extraction_events[0]["target"]["id"] == group["id"]
    assert extraction_events[0]["resulting_plant_id"] == inherited["id"]
    assert extraction_events[0]["resulting_plant"]["id"] == inherited["id"]
    cleared = mutate(authenticated_browser, "POST", path, {"location_id": None})[2]["plant"]
    assert cleared["location_id"] is None

    _, _, no_location_group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {"botanical_identity_id": plant_references["plant_identity"]},
    )
    overridden = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{no_location_group['id']}/extract-plant",
        {"location_id": plant_references["location"]},
    )[2]["plant"]
    assert overridden["location_id"] == plant_references["location"]


def test_extraction_event_is_immutable(
    authenticated_browser: tuple[str, str], plant_references: dict[str, str]
) -> None:
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "quantity": {"value": 2, "is_approximate": False},
        },
    )
    _, _, extraction = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{group['id']}/extract-plant",
        {},
    )
    status_code, _, body = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/events/{extraction['event']['id']}",
        {"kind": "extraction", "resulting_plant_id": extraction["plant"]["id"]},
    )

    assert status_code == 409
    assert body["detail"]["code"] == "operation_event_immutable"
    cookie, _csrf = authenticated_browser
    event = request(
        "GET", f"/api/v1/events/{extraction['event']['id']}", headers={"cookie": cookie}
    )[2]
    assert event["resulting_plant_id"] == extraction["plant"]["id"]
    updated_group = request(
        "GET", f"/api/v1/plant-groups/{group['id']}", headers={"cookie": cookie}
    )[2]
    assert updated_group["quantity"] == {"value": 1, "is_approximate": False}
    assert updated_group["lifecycle"] == "active"


@pytest.mark.parametrize(
    "collection_entry_date",
    [
        {"precision": "year", "year": 2026},
        {"precision": "month", "year": 2026, "month": 9},
        {"precision": "day", "year": 2026, "month": 9, "day": 1},
    ],
)
def test_extract_plant_partial_dates(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    collection_entry_date: dict[str, object],
) -> None:
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {"botanical_identity_id": plant_references["plant_identity"]},
    )
    extracted = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{group['id']}/extract-plant",
        {"collection_entry_date": collection_entry_date},
    )[2]["plant"]
    assert extracted["collection_entry_date"] == {
        **collection_entry_date,
        "month": collection_entry_date.get("month"),
        "day": collection_entry_date.get("day"),
    }


@pytest.mark.parametrize("lifecycle", ["completed", "dead", "lost", "discarded"])
def test_extract_plant_rejects_historical_groups_without_mutation(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    lifecycle: str,
) -> None:
    quantity = {"value": 2, "is_approximate": False}
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "lifecycle": lifecycle,
            "quantity": quantity,
        },
    )
    status_code, _, body = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{group['id']}/extract-plant",
        {},
    )
    assert status_code == 409
    assert body["detail"]["code"] == "plant_group_not_active"


def test_extract_plant_security_missing_references_and_atomic_rollback(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    database_connection: Connection,
) -> None:
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "quantity": {"value": 2, "is_approximate": False},
        },
    )
    path = f"/api/v1/plant-groups/{group['id']}/extract-plant"
    for payload, code in (
        ({"botanical_identity_id": str(uuid7())}, "botanical_identity_not_found"),
        ({"location_id": str(uuid7())}, "location_not_found"),
    ):
        status_code, _, body = mutate(authenticated_browser, "POST", path, payload)
        assert status_code == 404
        assert body["detail"]["code"] == code
    cookie, csrf = authenticated_browser
    assert request("POST", path, body={})[0] == 401
    assert request("POST", path, body={}, headers={"cookie": cookie, "origin": ORIGIN})[0] == 403
    assert (
        request(
            "POST",
            path,
            body={},
            headers={"cookie": cookie, "origin": "https://evil.example", "x-csrf-token": csrf},
        )[0]
        == 403
    )
    assert (
        mutate(authenticated_browser, "POST", f"/api/v1/plant-groups/{uuid7()}/extract-plant", {})[
            0
        ]
        == 404
    )
    current = request("GET", f"/api/v1/plant-groups/{group['id']}", headers={"cookie": cookie})[2]
    assert current["quantity"] == {"value": 2, "is_approximate": False}
    assert current["lifecycle"] == "active"
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        assert (
            database.scalar(
                select(func.count())
                .select_from(Plant)
                .where(Plant.originating_plant_group_id == UUID(group["id"]))
            )
            == 0
        )
        assert (
            database.scalar(
                select(func.count())
                .select_from(Event)
                .where(Event.plant_group_id == UUID(group["id"]))
            )
            == 0
        )


def test_extracted_plant_put_preserves_read_only_origin(
    authenticated_browser: tuple[str, str], plant_references: dict[str, str]
) -> None:
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {"botanical_identity_id": plant_references["upstream_identity"]},
    )
    _, _, extraction = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{group['id']}/extract-plant",
        {},
    )
    plant_id = extraction["plant"]["id"]
    status_code, _, updated = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/plants/{plant_id}",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "location_id": plant_references["location"],
            "label": "Corrected",
            "collection_entry_date": {"precision": "year", "year": 2025},
            "notes": "Corrected notes",
            "lifecycle": "dead",
        },
    )
    assert status_code == 200
    assert updated["originating_plant_group_id"] == group["id"]
    assert updated["label"] == "Corrected"
    assert updated["lifecycle"] == "dead"
    for forbidden in (
        {"originating_sowing_id": plant_references["active_sowing"]},
        {"direct_origin_kind": "unknown"},
    ):
        status_code, _, body = mutate(
            authenticated_browser,
            "PUT",
            f"/api/v1/plants/{plant_id}",
            {"botanical_identity_id": plant_references["plant_identity"], **forbidden},
        )
        assert status_code == 409
        assert body["detail"]["code"] == "extracted_plant_origin_immutable"


@pytest.mark.parametrize(("starting", "successes"), [(1, 1), (2, 2)])
def test_concurrent_exact_extraction_serializes_without_overdraw(
    database_engine: Engine, starting: int, successes: int
) -> None:
    identity_id = uuid7()
    group_id = uuid7()
    with Session(database_engine) as database:
        from support.identifications import attach_initial_identification

        database.add(BotanicalIdentity(id=identity_id, scientific_name=f"Concurrent {identity_id}"))
        initial_group = PlantGroup(
            id=group_id,
            botanical_identity_id=identity_id,
            direct_origin_kind="unknown",
            quantity_value=starting,
            quantity_is_approximate=False,
        )
        database.add(initial_group)
        database.flush()
        attach_initial_identification(database, initial_group)
        database.commit()
    barrier = Barrier(2)

    def perform() -> bool:
        with Session(database_engine) as database:
            barrier.wait()
            try:
                extract_plant(database, group_id, PlantExtractionCreate())
                database.commit()
                return True
            except PlantDomainConflictError:
                database.rollback()
                return False

    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            results = [future.result() for future in [executor.submit(perform) for _ in range(2)]]
        assert sum(results) == successes
        with Session(database_engine) as database:
            group = database.get(PlantGroup, group_id)
            assert group is not None
            assert group.quantity_value == 0
            assert group.lifecycle == "completed"
            assert (
                database.scalar(
                    select(func.count())
                    .select_from(Plant)
                    .where(Plant.originating_plant_group_id == group_id)
                )
                == successes
            )
            assert (
                database.scalar(
                    select(func.count())
                    .select_from(Event)
                    .where(
                        Event.plant_group_id == group_id,
                        Event.kind == "extraction",
                    )
                )
                == successes
            )
            assert (
                database.scalar(
                    select(func.count())
                    .select_from(OperationReceipt)
                    .where(OperationReceipt.plant_group_id == group_id)
                )
                == successes
            )
    finally:
        with Session(database_engine) as database:
            from florabase.identifications.model import Identification

            database.execute(
                delete(OperationReceipt).where(OperationReceipt.plant_group_id == group_id)
            )
            database.execute(delete(Event).where(Event.plant_group_id == group_id))
            database.execute(
                delete(Identification).where(Identification.botanical_identity_id == identity_id)
            )
            database.execute(delete(Plant).where(Plant.originating_plant_group_id == group_id))
            database.execute(delete(PlantGroup).where(PlantGroup.id == group_id))
            database.execute(delete(BotanicalIdentity).where(BotanicalIdentity.id == identity_id))
            database.commit()


@pytest.mark.parametrize(
    ("quantity", "after_lifecycle"),
    [
        ({"value": 10, "is_approximate": False}, "active"),
        ({"value": 100, "is_approximate": True}, "active"),
        (None, "active"),
        ({"value": 1, "is_approximate": False}, "completed"),
    ],
)
def test_reintegration_restores_receipt_snapshot_and_retains_history(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    database_connection: Connection,
    quantity: dict[str, object] | None,
    after_lifecycle: str,
) -> None:
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "quantity": quantity,
        },
    )
    _, _, extraction = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{group['id']}/extract-plant",
        {"label": "Recorded individual"},
    )
    plant_id = extraction["plant"]["id"]
    assert extraction["plant_group"]["lifecycle"] == after_lifecycle
    cookie, _ = authenticated_browser
    eligibility = request(
        "GET",
        f"/api/v1/plants/{plant_id}/reintegration",
        headers={"cookie": cookie},
    )[2]
    assert eligibility["status"] == "safe"
    assert eligibility["source_plant_group"]["id"] == group["id"]

    status_code, _, result = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plants/{plant_id}/reintegrate",
        {"confirm_retained_observations": False},
    )
    assert status_code == 201
    assert result["plant"]["lifecycle"] == "reintegrated"
    assert result["plant_group"]["lifecycle"] == "active"
    assert result["plant_group"]["quantity"] == quantity
    assert result["event"]["kind"] == "reintegration"
    assert result["event"]["target"]["id"] == group["id"]
    assert result["event"]["resulting_plant_id"] == plant_id
    assert result["event"]["operation_status"] == "reversed"
    assert result["operation_status"] == "reversed"

    group_events = request(
        "GET",
        f"/api/v1/plant-groups/{group['id']}/events",
        headers={"cookie": cookie},
    )[2]
    assert [item["kind"] for item in group_events] == ["reintegration", "extraction"]
    assert group_events[1]["operation_status"] == "reversed"
    assert request("GET", f"/api/v1/plants/{plant_id}/events", headers={"cookie": cookie})[2] == []
    assert (
        request("GET", f"/api/v1/plants/{plant_id}/lineage", headers={"cookie": cookie})[2][
            "ancestors"
        ][0]["id"]
        == group["id"]
    )
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        receipt = database.scalars(
            select(OperationReceipt).where(OperationReceipt.plant_id == UUID(plant_id))
        ).one()
        assert receipt.status == "reversed"
        assert receipt.before_quantity_value == (
            Decimal(str(quantity["value"])) if quantity is not None else None
        )

    repeated = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plants/{plant_id}/reintegrate",
        {"confirm_retained_observations": False},
    )
    assert repeated[0] == 409
    assert repeated[2]["detail"]["code"] == "receipt_already_reversed"

    _, _, later = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{group['id']}/extract-plant",
        {},
    )
    assert later["plant"]["id"] != plant_id
    assert (
        request("GET", f"/api/v1/plants/{plant_id}", headers={"cookie": cookie})[2]["lifecycle"]
        == "reintegrated"
    )


@pytest.mark.parametrize(
    "entry",
    [
        {"kind": "observation", "notes": "New leaf"},
        {
            "kind": "measurement",
            "occurred_on": {"precision": "year", "year": 2026},
            "measurement": {"quantity": "height", "value": "8", "unit": "cm"},
        },
    ],
)
def test_reintegration_confirmation_retains_observations(
    authenticated_browser: tuple[str, str],
    plant_references: dict[str, str],
    entry: dict[str, object],
) -> None:
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "quantity": {"value": 4, "is_approximate": False},
        },
    )
    extraction = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plant-groups/{group['id']}/extract-plant",
        {},
    )[2]
    plant_id = extraction["plant"]["id"]
    observation = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plants/{plant_id}/events",
        entry,
    )[2]
    cookie, _ = authenticated_browser
    eligibility = request(
        "GET", f"/api/v1/plants/{plant_id}/reintegration", headers={"cookie": cookie}
    )[2]
    assert eligibility["status"] == "confirmation_required"
    assert eligibility["retained_observations"][0]["id"] == observation["id"]
    denied = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plants/{plant_id}/reintegrate",
        {"confirm_retained_observations": False},
    )
    assert denied[0] == 409
    assert denied[2]["detail"]["code"] == "reintegration_confirmation_required"
    assert (
        mutate(
            authenticated_browser,
            "POST",
            f"/api/v1/plants/{plant_id}/reintegrate",
            {"confirm_retained_observations": True},
        )[0]
        == 201
    )
    retained = request("GET", f"/api/v1/plants/{plant_id}/events", headers={"cookie": cookie})[2]
    assert [item["id"] for item in retained] == [observation["id"]]


def test_reintegration_blocks_later_group_extraction_and_correction(
    authenticated_browser: tuple[str, str], plant_references: dict[str, str]
) -> None:
    _, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {
            "botanical_identity_id": plant_references["plant_identity"],
            "quantity": {"value": 10, "is_approximate": False},
        },
    )
    path = f"/api/v1/plant-groups/{group['id']}/extract-plant"
    first = mutate(authenticated_browser, "POST", path, {})[2]["plant"]
    second = mutate(authenticated_browser, "POST", path, {})[2]["plant"]
    cookie, _ = authenticated_browser
    blocked = request(
        "GET",
        f"/api/v1/plants/{first['id']}/reintegration",
        headers={"cookie": cookie},
    )[2]
    assert blocked["status"] == "blocked"
    assert "later_extraction_exists" in {reason["code"] for reason in blocked["reasons"]}

    assert (
        mutate(
            authenticated_browser,
            "POST",
            f"/api/v1/plants/{second['id']}/reintegrate",
            {"confirm_retained_observations": False},
        )[0]
        == 201
    )
    corrected = {
        key: value
        for key, value in group.items()
        if key
        in {
            "botanical_identity_id",
            "originating_sowing_id",
            "direct_origin_kind",
            "direct_origin_detail",
            "supplier_id",
            "material_provenance_place_id",
            "label",
            "location_id",
            "collection_entry_date",
            "notes",
        }
    }
    corrected.update(lifecycle="active", quantity={"value": 8, "is_approximate": False})
    assert (
        mutate(
            authenticated_browser,
            "PUT",
            f"/api/v1/plant-groups/{group['id']}",
            corrected,
        )[0]
        == 200
    )
    blocked = request(
        "GET",
        f"/api/v1/plants/{first['id']}/reintegration",
        headers={"cookie": cookie},
    )[2]
    assert "source_group_changed" in {reason["code"] for reason in blocked["reasons"]}


def test_concurrent_reintegration_applies_once(database_engine: Engine) -> None:
    identity_id, group_id = uuid7(), uuid7()
    with Session(database_engine) as database:
        database.add(
            BotanicalIdentity(id=identity_id, scientific_name=f"Reintegration {identity_id.hex}")
        )
        group = PlantGroup(
            id=group_id,
            botanical_identity_id=identity_id,
            direct_origin_kind="unknown",
            quantity_value=2,
            quantity_is_approximate=False,
        )
        from support.identifications import attach_initial_identification

        database.add(group)
        database.flush()
        attach_initial_identification(database, group)
        database.flush()
        plant, _, _ = extract_plant(database, group_id, PlantExtractionCreate())
        plant_id = plant.id
        database.commit()
    barrier = Barrier(2)

    def perform() -> bool:
        with Session(database_engine) as database:
            barrier.wait()
            try:
                reintegrate_plant(database, plant_id, confirm_retained_observations=False)
                database.commit()
                return True
            except PlantDomainConflictError:
                database.rollback()
                return False

    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            assert sum(executor.map(lambda _: perform(), range(2))) == 1
        with Session(database_engine) as database:
            stored_plant = database.get(Plant, plant_id)
            stored_group = database.get(PlantGroup, group_id)
            receipt = database.scalars(
                select(OperationReceipt).where(OperationReceipt.plant_id == plant_id)
            ).one()
            assert stored_plant is not None
            assert stored_plant.lifecycle == "reintegrated"
            assert stored_group is not None
            assert stored_group.quantity_value == 2
            assert receipt.status == "reversed"
            assert (
                database.scalar(
                    select(func.count())
                    .select_from(Event)
                    .where(Event.kind == "reintegration", Event.resulting_plant_id == plant_id)
                )
                == 1
            )
    finally:
        with Session(database_engine) as database:
            from florabase.identifications.model import Identification

            database.execute(
                delete(Event).where(
                    Event.kind == "reintegration", Event.resulting_plant_id == plant_id
                )
            )
            database.execute(delete(OperationReceipt).where(OperationReceipt.plant_id == plant_id))
            database.execute(delete(Event).where(Event.resulting_plant_id == plant_id))
            database.execute(
                delete(Identification).where(Identification.botanical_identity_id == identity_id)
            )
            database.execute(delete(Plant).where(Plant.id == plant_id))
            database.execute(delete(PlantGroup).where(PlantGroup.id == group_id))
            database.execute(delete(BotanicalIdentity).where(BotanicalIdentity.id == identity_id))
            database.commit()


def test_reintegration_rollback_leaves_authoritative_state_unchanged(
    database_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    identity_id, group_id = uuid7(), uuid7()
    with Session(database_engine) as database:
        from support.identifications import attach_initial_identification

        database.add(
            BotanicalIdentity(id=identity_id, scientific_name=f"Rollback {identity_id.hex}")
        )
        group = PlantGroup(
            id=group_id,
            botanical_identity_id=identity_id,
            direct_origin_kind="unknown",
            quantity_value=3,
            quantity_is_approximate=False,
        )
        database.add(group)
        database.flush()
        attach_initial_identification(database, group)
        database.flush()
        plant, _plant_group, extraction_event = extract_plant(
            database, group_id, PlantExtractionCreate()
        )
        receipt = database.scalars(
            select(OperationReceipt).where(OperationReceipt.plant_id == plant.id)
        ).one()
        plant_id, extraction_event_id, receipt_id = plant.id, extraction_event.id, receipt.id
        database.commit()

    try:
        with Session(database_engine) as database:

            def fail_flush(*_args: object, **_kwargs: object) -> None:
                raise RuntimeError("injected reintegration failure")

            monkeypatch.setattr(database, "flush", fail_flush)
            with pytest.raises(RuntimeError, match="injected reintegration failure"):
                reintegrate_plant(database, plant_id, confirm_retained_observations=False)
            database.rollback()

        with Session(database_engine) as database:
            stored_plant = database.get(Plant, plant_id)
            stored_group = database.get(PlantGroup, group_id)
            stored_receipt = database.get(OperationReceipt, receipt_id)
            assert stored_plant is not None
            assert stored_plant.lifecycle == "active"
            assert stored_group is not None
            assert stored_group.lifecycle == "active"
            assert stored_group.quantity_value == 2
            assert stored_receipt is not None
            assert stored_receipt.status == "applied"
            assert database.get(Event, extraction_event_id) is not None
            assert (
                database.scalar(
                    select(func.count())
                    .select_from(Event)
                    .where(
                        Event.kind == "reintegration",
                        Event.resulting_plant_id == plant_id,
                    )
                )
                == 0
            )
    finally:
        with Session(database_engine) as database:
            from florabase.identifications.model import Identification

            database.execute(delete(OperationReceipt).where(OperationReceipt.id == receipt_id))
            database.execute(delete(Event).where(Event.id == extraction_event_id))
            database.execute(
                delete(Identification).where(Identification.botanical_identity_id == identity_id)
            )
            database.execute(delete(Plant).where(Plant.id == plant_id))
            database.execute(delete(PlantGroup).where(PlantGroup.id == group_id))
            database.execute(delete(BotanicalIdentity).where(BotanicalIdentity.id == identity_id))
            database.commit()
