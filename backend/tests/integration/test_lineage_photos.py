"""LINEAGE-005: stored thumbnails in the identity lineage graph."""

from typing import Any
from uuid import UUID, uuid7

import pytest
from sqlalchemy import Connection, event
from sqlalchemy.orm import Session

from florabase.attachments.storage import AttachmentStorage
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.lineage.service import identity_graph
from florabase.plants.model import Plant
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import Sowing

from .test_attachment_api import attachment_browser as photo_browser  # noqa: F401
from .test_attachment_api import (
    authenticated_browser,  # noqa: F401
    png,
    request,
)

pytestmark = pytest.mark.integration
Browser = tuple[tuple[str, str], AttachmentStorage]


def _records(connection: Connection) -> dict[str, str]:
    with Session(bind=connection, join_transaction_mode="create_savepoint") as database:
        identity = BotanicalIdentity(scientific_name=f"Photo identity {uuid7()}")
        other = BotanicalIdentity(scientific_name=f"Other identity {uuid7()}")
        database.add_all([identity, other])
        database.flush()
        lot = SeedLot(botanical_identity_id=identity.id, label="Packet")
        database.add(lot)
        database.flush()
        sowing = Sowing(seed_lot_id=lot.id, label="Sowing")
        database.add(sowing)
        database.flush()
        plants = [
            Plant(
                botanical_identity_id=owner.id,
                originating_sowing_id=sowing.id,
                direct_origin_kind=None,
                label=label,
            )
            for label, owner in (("Pictured", identity), ("Remote", identity), ("Foreign", other))
        ]
        database.add_all(plants)
        database.commit()
        return {
            "identity": str(identity.id),
            "Packet": str(lot.id),
            "Sowing": str(sowing.id),
            **{str(plant.label): str(plant.id) for plant in plants},
        }


def _photos(browser: tuple[str, str], identity: str) -> dict[str, Any]:
    response = request("GET", f"/api/v1/lineage/identities/{identity}/graph", browser=browser)
    assert response.status_code == 200
    return {node["record"]["label"]: node["photo"] for node in response.json()["nodes"]}


def _choose(browser: tuple[str, str], plant: str, kind: str, photo: str) -> None:
    chosen = request(
        "PUT",
        f"/api/v1/collection-records/plant/{plant}/primary-photo",
        browser=browser,
        mutation_headers=True,
        body={"kind": kind, "photo_id": photo},
    )
    assert chosen.status_code == 200


def test_graph_shows_the_record_photo_then_the_stored_species_cover_and_never_a_remote_image(
    photo_browser: Browser,  # noqa: F811
    database_connection: Connection,
) -> None:
    browser, _ = photo_browser
    records = _records(database_connection)
    assert set(_photos(browser, records["identity"]).values()) == {None}

    base = "/api/v1/collection-records/plant"
    local = request(
        "POST",
        f"{base}/{records['Pictured']}/photos/local",
        browser=browser,
        mutation_headers=True,
        file=("leaf.png", png(), "image/png"),
    ).json()
    _choose(browser, records["Pictured"], "local", local["id"])
    external = request(
        "POST",
        f"{base}/{records['Remote']}/photos/external",
        browser=browser,
        mutation_headers=True,
        body={
            "image_url": "https://images.example.test/leaf.jpg",
            "source_url": "https://example.test/leaf",
            "attribution": "Author",
        },
    ).json()
    _choose(browser, records["Remote"], "external", external["id"])

    photos = _photos(browser, records["identity"])
    assert photos["Pictured"] == {
        "thumbnail_url": f"/api/v1/media-assets/{local['media_asset_id']}/thumbnail",
        "source": "record",
    }
    assert photos["Remote"] is None

    cover = request(
        "POST",
        f"/api/v1/botanical-identities/{records['identity']}/cover-image/local",
        browser=browser,
        mutation_headers=True,
        file=("cover.png", png(), "image/png"),
    )
    assert cover.status_code == 201
    photos = _photos(browser, records["identity"])
    assert photos["Pictured"]["source"] == "record"
    # A sowing has no identity of its own in the graph; it belongs to this one through its lot.
    for label in ("Packet", "Sowing", "Remote"):
        assert photos[label]["source"] == "identity_cover"
        thumbnail = request("GET", photos[label]["thumbnail_url"], browser=browser)
        assert thumbnail.status_code == 200
    # Another species never borrows this cover.
    assert photos["Foreign"] is None


def test_photo_queries_do_not_grow_with_the_graph(database_connection: Connection) -> None:
    records = _records(database_connection)
    queries: list[str] = []

    def record(_c: object, _cur: object, statement: str, *_rest: object) -> None:
        queries.append(statement)

    def count() -> int:
        queries.clear()
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
            identity = db.get_one(BotanicalIdentity, UUID(records["identity"]))
            event.listen(database_connection, "before_cursor_execute", record)
            try:
                identity_graph(db, identity)
            finally:
                event.remove(database_connection, "before_cursor_execute", record)
        return len(queries)

    small = count()
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        db.add_all(
            Plant(
                botanical_identity_id=UUID(records["identity"]),
                originating_sowing_id=UUID(records["Sowing"]),
                direct_origin_kind=None,
            )
            for _ in range(40)
        )
        db.commit()
    assert count() == small
