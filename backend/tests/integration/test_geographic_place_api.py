from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

import pytest
from sqlalchemy import Connection, Engine, select
from sqlalchemy.orm import Session

from florabase.auth.service import bootstrap_owner
from florabase.core.config import get_settings
from florabase.db.session import get_database_session
from florabase.geographic_places.model import GeographicPlace
from florabase.geographic_places.schemas import GeographicPlaceUpdate
from florabase.geographic_places.service import (
    GeographicPlaceHierarchyError,
    display_path,
    update_geographic_place,
)
from florabase.main import app

from .test_location_api import PASSWORD, mutate, override_database, request, settings

pytestmark = pytest.mark.integration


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
        headers={"origin": "https://florabase.example"},
    )
    assert status_code == 200
    try:
        yield response_headers["set-cookie"].split(";", 1)[0], body["csrf_token"]
    finally:
        app.dependency_overrides.clear()


def _canonical(browser: tuple[str, str], code: str) -> dict[str, object]:
    cookie, _ = browser
    status, _, places = request("GET", "/api/v1/geographic-places", headers={"cookie": cookie})
    assert status == 200
    place = next(place for place in places if place["source_code"] == code)
    assert isinstance(place, dict)
    return {str(key): value for key, value in place.items()}


def test_directory_selection_custom_depth_rename_reparent_and_lifecycle(
    authenticated_browser: tuple[str, str], database_connection: Connection
) -> None:
    cookie, _ = authenticated_browser
    first_status, _, first = request("GET", "/api/v1/geographic-places", headers={"cookie": cookie})
    second_status, _, second = request(
        "GET", "/api/v1/geographic-places", headers={"cookie": cookie}
    )
    assert first_status == second_status == 200
    assert first == second
    paths = {place["source_code"]: place["display_path"] for place in first}
    assert paths["005"].endswith("South America")
    assert paths["BR"] == paths["005"] + " → Brazil"
    assert paths["TH"] == "World → Asia → Southeast Asia → Thailand"

    thailand = next(place for place in first if place["source_code"] == "TH")
    status, headers, chiang_mai = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/geographic-places",
        {"name": "Chiang Mai", "parent_id": thailand["id"]},
    )
    assert status == 201
    assert headers["location"].endswith(chiang_mai["id"])
    assert chiang_mai["place_kind"] == "custom"
    assert chiang_mai["source_code"] is None

    _, _, doi_suthep = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/geographic-places",
        {"name": "Doi Suthep", "parent_id": chiang_mai["id"]},
    )
    assert doi_suthep["display_path"].endswith("Thailand → Chiang Mai → Doi Suthep")

    brazil = next(place for place in first if place["source_code"] == "BR")
    status, _, moved = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/geographic-places/{chiang_mai['id']}",
        {"name": "Chiang Mai Province", "parent_id": brazil["id"]},
    )
    assert status == 200
    assert moved["display_path"].endswith("Brazil → Chiang Mai Province")

    cycle_status, _, cycle = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/geographic-places/{chiang_mai['id']}",
        {"name": "Chiang Mai", "parent_id": doi_suthep["id"]},
    )
    assert cycle_status == 409
    assert cycle["detail"]["code"] == "geographic_place_cycle"

    assert (
        mutate(
            authenticated_browser,
            "POST",
            f"/api/v1/geographic-places/{doi_suthep['id']}/retire",
        )[0]
        == 200
    )
    retired_status, _, retired = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/geographic-places/{chiang_mai['id']}/retire",
    )
    assert retired_status == 200
    assert retired["retired_at"] is not None
    assert (
        mutate(
            authenticated_browser,
            "POST",
            f"/api/v1/geographic-places/{chiang_mai['id']}/reactivate",
        )[0]
        == 200
    )


def test_canonical_mutations_and_security_boundaries(
    authenticated_browser: tuple[str, str],
) -> None:
    thailand = _canonical(authenticated_browser, "TH")
    asia = _canonical(authenticated_browser, "142")
    for method, path, payload in (
        (
            "PUT",
            f"/api/v1/geographic-places/{thailand['id']}",
            {"name": "Renamed", "parent_id": asia["id"]},
        ),
        ("POST", f"/api/v1/geographic-places/{thailand['id']}/retire", None),
        ("POST", f"/api/v1/geographic-places/{thailand['id']}/reactivate", None),
    ):
        status, _, body = mutate(authenticated_browser, method, path, payload)
        assert status == 409
        assert body["detail"]["code"] == "canonical_geographic_place_immutable"

    assert request("GET", "/api/v1/geographic-places")[0] == 401
    cookie, csrf = authenticated_browser
    payload = {"name": "Local", "parent_id": thailand["id"]}
    for headers in (
        {"origin": "https://florabase.example", "x-csrf-token": csrf},
        {"cookie": cookie, "origin": "https://florabase.example"},
        {"cookie": cookie, "x-csrf-token": csrf},
        {
            "cookie": cookie,
            "origin": "https://evil.example",
            "x-csrf-token": csrf,
        },
    ):
        assert request("POST", "/api/v1/geographic-places", body=payload, headers=headers)[0] in {
            401,
            403,
        }


def test_delete_blocks_children_and_direct_provenance_references(
    authenticated_browser: tuple[str, str],
) -> None:
    world = _canonical(authenticated_browser, "001")
    _, _, parent = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/geographic-places",
        {"name": "Parent area", "parent_id": world["id"], "place_type": "locality"},
    )
    _, _, child = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/geographic-places",
        {"name": "Child area", "parent_id": parent["id"], "place_type": "locality"},
    )
    status, _, conflict = mutate(
        authenticated_browser, "DELETE", f"/api/v1/geographic-places/{parent['id']}"
    )
    assert status == 409
    assert conflict["detail"]["code"] == "geographic_place_has_children"
    assert (
        mutate(authenticated_browser, "DELETE", f"/api/v1/geographic-places/{child['id']}")[0]
        == 204
    )

    _, _, identity = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/botanical-identities",
        {"scientific_name": "Testa geographica"},
    )
    assert (
        mutate(
            authenticated_browser,
            "POST",
            "/api/v1/seed-lots",
            {
                "botanical_identity_id": identity["id"],
                "source_kind": "self_collected",
                "material_provenance_place_id": parent["id"],
            },
        )[0]
        == 201
    )
    status, _, conflict = mutate(
        authenticated_browser, "DELETE", f"/api/v1/geographic-places/{parent['id']}"
    )
    assert status == 409
    assert conflict["detail"]["code"] == "geographic_place_in_use"

    # A supplier referencing a custom place blocks deletion with a 409 conflict.
    status, _, supplier_place = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/geographic-places",
        {"name": "Supplier valley", "parent_id": parent["parent_id"], "place_type": "locality"},
    )
    assert status == 201
    status, _, _ = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/suppliers",
        {
            "name": "Valley Nursery",
            "kind": "nursery",
            "geographic_place_id": supplier_place["id"],
        },
    )
    assert status == 201
    status, _, conflict = mutate(
        authenticated_browser, "DELETE", f"/api/v1/geographic-places/{supplier_place['id']}"
    )
    assert status == 409
    assert conflict["detail"]["code"] == "geographic_place_has_suppliers"


def test_directory_totals_include_places_beneath(
    authenticated_browser: tuple[str, str],
) -> None:
    codes = ("001", "150", "142", "IT", "FR")
    before = {code: _canonical(authenticated_browser, code) for code in codes}
    _, _, town = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/geographic-places",
        {"name": "Subtree town", "parent_id": before["IT"]["id"], "place_type": "city_town"},
    )
    _, _, identity = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/botanical-identities",
        {"scientific_name": "Testa subarborea"},
    )
    status, _, _ = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/seed-lots",
        {
            "botanical_identity_id": identity["id"],
            "source_kind": "self_collected",
            "material_provenance_place_id": town["id"],
        },
    )
    assert status == 201
    for code in ("IT", "FR"):
        status, _, _ = mutate(
            authenticated_browser,
            "POST",
            f"/api/v1/botanical-identities/{identity['id']}/profile/native-ranges",
            {"geographic_place_id": before[code]["id"]},
        )
        assert status == 201

    after = {code: _canonical(authenticated_browser, code) for code in codes}

    def added(code: str, field: str) -> int:
        return int(str(after[code][field])) - int(str(before[code][field]))

    for code in ("001", "150", "IT"):
        assert added(code, "subtree_direct_usage_count") == 1
        assert added(code, "direct_usage_count") == 0
        # Italy and France name the same species: Europe and World count it once.
        assert added(code, "subtree_native_range_count") == 1
    assert added("FR", "subtree_direct_usage_count") == 0
    assert added("FR", "subtree_native_range_count") == 1
    assert added("142", "subtree_native_range_count") == 0


def test_concurrent_opposite_reparents_cannot_persist_a_cycle(database_engine: Engine) -> None:
    with Session(database_engine) as database:
        world = database.scalar(select(GeographicPlace).where(GeographicPlace.source_code == "001"))
        assert world is not None
        first = GeographicPlace(
            name="Concurrent first",
            parent_id=world.id,
            place_kind="custom",
            place_type="locality",
        )
        second = GeographicPlace(
            name="Concurrent second",
            parent_id=world.id,
            place_kind="custom",
            place_type="locality",
        )
        database.add_all([first, second])
        database.commit()
        first_id, second_id, world_id = first.id, second.id, world.id

    def move(place_id: UUID, parent_id: UUID, name: str) -> str:
        with Session(database_engine) as database:
            try:
                update_geographic_place(
                    database,
                    place_id,
                    GeographicPlaceUpdate(name=name, parent_id=parent_id, place_type="locality"),
                )
                database.commit()
                return "updated"
            except GeographicPlaceHierarchyError as error:
                database.rollback()
                return error.code

    with ThreadPoolExecutor(max_workers=2) as executor:
        outcomes = list(
            executor.map(
                lambda arguments: move(*arguments),
                (
                    (first_id, second_id, "Concurrent first"),
                    (second_id, first_id, "Concurrent second"),
                ),
            )
        )
    assert sorted(outcomes) == ["geographic_place_cycle", "updated"]

    with Session(database_engine) as database:
        places = list(database.scalars(select(GeographicPlace)))
        moved = [place for place in places if place.id in (first_id, second_id)]
        assert all(display_path(place, places) for place in moved)
        for place in moved:
            place.parent_id = world_id
        database.flush()
        for place in moved:
            database.delete(place)
        database.commit()
