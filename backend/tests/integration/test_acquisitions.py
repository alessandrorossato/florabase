"""ACQUISITION-001: acquisitions, accession allocation, links, inheritance and the API."""

import threading
from collections.abc import Iterator
from typing import Any
from uuid import UUID, uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from support.identifications import attach_initial_identification

from alembic import command
from florabase.acquisitions import service
from florabase.acquisitions.model import AccessionSequence, Acquisition
from florabase.acquisitions.schemas import AcquisitionCreate, AcquisitionUpdate
from florabase.application_settings.model import ApplicationSettings
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.core.config import get_settings
from florabase.crosses import service as crosses
from florabase.crosses.schemas import CrossCreate
from florabase.cuttings.model import PropagationAttempt, VegetativeLot
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import Sowing

from .test_attachment_api import authenticated_browser as authenticated_browser
from .test_attachment_api import request

pytestmark = pytest.mark.integration

HEAD = "20261129_0054"
PREVIOUS = "20261129_0053"


@pytest.fixture
def db(database_connection: Connection) -> Iterator[Session]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        yield session


def _identity(db: Session) -> BotanicalIdentity:
    identity = BotanicalIdentity(scientific_name=f"Acquired species {uuid7().hex}")
    db.add(identity)
    db.flush()
    return identity


def _plant(db: Session, identity: BotanicalIdentity, label: str, **origin: Any) -> Plant:
    plant = Plant(
        botanical_identity_id=identity.id,
        label=label,
        **(origin or {"direct_origin_kind": "purchased"}),
    )
    db.add(plant)
    db.flush()
    attach_initial_identification(db, plant)
    return plant


def _seed_lot(
    db: Session, identity: BotanicalIdentity, label: str | None, **origin: Any
) -> SeedLot:
    lot = SeedLot(
        botanical_identity_id=identity.id,
        label=label,
        lifecycle="active",
        **(origin or {"source_kind": "self_collected"}),
    )
    db.add(lot)
    db.flush()
    attach_initial_identification(db, lot)
    return lot


def _cuttings(db: Session, identity: BotanicalIdentity, **origin: Any) -> VegetativeLot:
    lot = VegetativeLot(
        botanical_identity_id=identity.id,
        material_type="stem_cutting",
        lifecycle="active",
        **(origin or {"source_kind": "purchased"}),
    )
    db.add(lot)
    db.flush()
    attach_initial_identification(db, lot)
    return lot


def _acquisition(db: Session, **values: Any) -> Acquisition:
    return service.create_acquisition(
        db, AcquisitionCreate.model_validate(values), actor_user_id=None
    )


def _template(db: Session, template: str | None) -> None:
    settings = db.get(ApplicationSettings, 1)
    if settings is None:
        db.add(
            ApplicationSettings(id=1, default_label_preset="medium", accession_template=template)
        )
    else:
        settings.accession_template = template
    db.flush()


def test_template_allocation_sequence_year_rollover_and_manual_collisions(db: Session) -> None:
    db.execute(text("DELETE FROM accession_sequences"))
    _template(db, "{year}-{seq:04}")
    first = _acquisition(db, received_on={"precision": "year", "year": 2026})
    _acquisition(db, accession_number="2026-0003")
    second = _acquisition(db, received_on={"precision": "day", "year": 2026, "month": 3, "day": 1})
    third = _acquisition(db, received_on={"precision": "year", "year": 2026})
    rollover = _acquisition(db, received_on={"precision": "year", "year": 2027})
    assert [first.accession_number, second.accession_number, third.accession_number] == [
        "2026-0001",
        "2026-0002",
        "2026-0004",
    ]
    assert rollover.accession_number == "2027-0001"
    assert db.get(AccessionSequence, 2026).last_value == 4  # type: ignore[union-attr]
    preview = service.preview(db)
    assert preview.template == "{year}-{seq:04}"
    assert preview.next_accession_number is not None
    _template(db, "ACC{seq}")
    assert _acquisition(db).accession_number == "ACC1"
    assert db.get(AccessionSequence, 0).last_value == 1  # type: ignore[union-attr]
    _template(db, None)
    assert _acquisition(db).accession_number is None
    assert service.preview(db).next_accession_number is None


def test_accession_numbers_are_unique_regardless_of_case(db: Session) -> None:
    _acquisition(db, accession_number="Kew-1")
    with pytest.raises(service.AcquisitionConflictError) as taken:
        _acquisition(db, accession_number="kew-1")
    assert taken.value.code == "accession_number_taken"
    with pytest.raises(IntegrityError), db.begin_nested():
        db.execute(
            text(
                "INSERT INTO acquisitions (id, accession_number, created_at, updated_at)"
                " VALUES (:id, 'KEW-1', now(), now())"
            ),
            {"id": uuid7()},
        )


def test_a_number_taken_after_the_pre_check_is_a_conflict_not_a_server_error(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    kept = _acquisition(db, accession_number="Race-1")
    other = _acquisition(db, accession_number="Race-2")
    # Simulate a concurrent commit between the pre-check and the INSERT/UPDATE.
    monkeypatch.setattr(service, "_number_exists", lambda *_args, **_kwargs: False)
    with pytest.raises(service.AcquisitionConflictError) as created:
        _acquisition(db, accession_number="race-1")
    assert created.value.code == "accession_number_taken"
    with pytest.raises(service.AcquisitionConflictError) as updated:
        service.update_acquisition(
            db, other.id, AcquisitionUpdate(accession_number="RACE-1", provenance_type="G")
        )
    assert updated.value.code == "accession_number_taken"
    # The savepoint keeps the session usable.
    db.expire_all()
    assert db.get(Acquisition, kept.id) is not None
    assert db.get(Acquisition, other.id).accession_number == "Race-2"  # type: ignore[union-attr]


def test_search_treats_like_wildcards_literally(db: Session) -> None:
    _acquisition(db, accession_number="A_1%")
    _acquisition(db, accession_number="AB1x")
    found = service.list_acquisitions(db, query="a_1", provenance_type=None, offset=0, limit=10)
    assert [item.accession_number for item in found.items] == ["A_1%"]
    found = service.list_acquisitions(db, query="1%", provenance_type=None, offset=0, limit=10)
    assert [item.accession_number for item in found.items] == ["A_1%"]


def test_database_refuses_an_acquisition_on_a_derived_record(db: Session) -> None:
    identity = _identity(db)
    mother = _plant(db, identity, "Mother")
    acquisition = _acquisition(db, provenance_type="W")
    lot = _seed_lot(db, identity, "From mother", source_kind="collection_produced")
    lot.producer_plant_id = mother.id
    db.flush()
    for statement in (
        "UPDATE seed_lots SET acquisition_id = :a WHERE id = :r",
        "UPDATE vegetative_lots SET acquisition_id = :a WHERE id = :r",
    ):
        record = lot.id if "seed_lots" in statement else None
        if record is None:
            cuttings = _cuttings(db, identity, source_kind="collection_produced")
            cuttings.mother_plant_id = mother.id
            db.flush()
            record = cuttings.id
        with pytest.raises(IntegrityError) as refused, db.begin_nested():
            db.execute(text(statement), {"a": acquisition.id, "r": record})
        assert "acquisition_direct" in str(refused.value)


def test_link_unlink_per_kind_and_delete_refused_while_linked(db: Session) -> None:
    identity = _identity(db)
    acquisition = _acquisition(db, accession_number="2026-L1", provenance_type="W")
    plant = _plant(db, identity, "Linked plant")
    group = PlantGroup(
        botanical_identity_id=identity.id,
        label="Linked group",
        direct_origin_kind="gift_exchange",
        quantity_value=3,
        quantity_is_approximate=False,
    )
    db.add(group)
    db.flush()
    attach_initial_identification(db, group)
    seed_lot = _seed_lot(db, identity, "Linked seeds")
    cuttings = _cuttings(db, identity)
    for kind, record in (
        ("plant", plant),
        ("plant_group", group),
        ("seed_lot", seed_lot),
        ("vegetative_lot", cuttings),
    ):
        service.link(db, acquisition.id, kind, record.id)  # type: ignore[arg-type]
    detail = service.detail(db, acquisition)
    assert detail.material_count == 4
    assert {item.kind for item in detail.materials} == {
        "plant",
        "plant_group",
        "seed_lot",
        "vegetative_lot",
    }
    with pytest.raises(service.AcquisitionConflictError) as in_use:
        service.delete_acquisition(db, acquisition.id)
    assert in_use.value.code == "acquisition_in_use"
    other = _acquisition(db, accession_number="2026-L2")
    service.link(db, other.id, "plant", plant.id)  # PUT on a linked record moves it.
    assert plant.acquisition_id == other.id
    with pytest.raises(service.AcquisitionConflictError) as not_linked:
        service.unlink(db, acquisition.id, "plant", plant.id)
    assert not_linked.value.code == "acquisition_not_linked"
    for kind, record in (
        ("plant_group", group),
        ("seed_lot", seed_lot),
        ("vegetative_lot", cuttings),
    ):
        service.unlink(db, acquisition.id, kind, record.id)  # type: ignore[arg-type]
    service.delete_acquisition(db, acquisition.id)
    assert db.get(Acquisition, acquisition.id) is None
    with pytest.raises(service.AcquisitionNotFoundError):
        service.link(db, acquisition.id, "plant", plant.id)


def test_inherited_through_sowing_cuttings_and_attempts_but_not_pollen(db: Session) -> None:
    identity = _identity(db)
    wild = _acquisition(db, accession_number="W-1", provenance_type="W")
    pollen_source = _acquisition(db, accession_number="P-1", provenance_type="G")
    lot = _seed_lot(db, identity, "Wild seed")
    service.link(db, wild.id, "seed_lot", lot.id)
    sowing = Sowing(seed_lot_id=lot.id, label="Tray")
    db.add(sowing)
    db.flush()
    seedling = _plant(db, identity, "Seedling", originating_sowing_id=sowing.id)
    cuttings = _cuttings(db, identity, source_kind="collection_produced")
    cuttings.mother_plant_id = seedling.id
    db.flush()
    attempt = PropagationAttempt(
        vegetative_lot_id=cuttings.id, attempt_kind="cutting", lifecycle="active"
    )
    db.add(attempt)
    db.flush()
    rooted = _plant(db, identity, "Rooted", originating_propagation_attempt_id=attempt.id)
    # A cross from the seedling with a pollen parent that has its own acquisition.
    pollen = _plant(db, identity, "Pollen donor")
    service.link(db, pollen_source.id, "plant", pollen.id)
    cross = crosses.create_cross(
        db,
        CrossCreate.model_validate(
            {
                "seed_parent": {"kind": "plant", "id": str(seedling.id)},
                "pollen": {"kind": "plant", "id": str(pollen.id)},
                "occurred_on": {"precision": "year", "year": 2026},
            }
        ),
    )
    crossed = _seed_lot(db, identity, "Crossed", source_kind="collection_produced")
    crossed.producer_plant_id = seedling.id
    crossed.cross_id = cross.id
    db.flush()
    unrelated = _plant(db, identity, "Unrelated")
    keys = [
        ("seed_lot", lot.id),
        ("plant", seedling.id),
        ("vegetative_lot", cuttings.id),
        ("plant", rooted.id),
        ("seed_lot", crossed.id),
        ("plant", unrelated.id),
    ]
    resolved = service.resolve(db, keys)  # type: ignore[arg-type]
    own = resolved[("seed_lot", lot.id)]
    assert (own.accession_number, own.inherited, own.source_id) == ("W-1", False, None)
    for kind, record_id in keys[1:5]:
        item = resolved[(kind, record_id)]  # type: ignore[index]
        assert (item.id, item.inherited) == (wild.id, True), (kind, record_id)
    assert resolved[("plant", seedling.id)].source_kind == "seed_lot"
    assert resolved[("plant", seedling.id)].source_id == lot.id
    assert ("plant", unrelated.id) not in resolved
    with pytest.raises(service.AcquisitionConflictError) as derived:
        service.link(db, wild.id, "plant", seedling.id)
    assert derived.value.code == "acquisition_on_derived_record"


def test_concurrent_creates_get_distinct_numbers(database_engine: Engine) -> None:
    admin_url = make_url(get_settings().database_url)
    scratch_db = f"florabase_acq_{uuid7().hex[:10]}"
    scratch_url = admin_url.set(database=scratch_db).render_as_string(hide_password=False)
    with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text(f'CREATE DATABASE "{scratch_db}"'))
    engine = create_engine(scratch_url)
    try:
        _alembic(engine, "upgrade", "head")  # the ORM reads every current column
        with Session(engine) as session:
            _template(session, "{year}-{seq:03}")
            session.commit()
        numbers: list[str | None] = []
        barrier = threading.Barrier(6)

        def create() -> None:
            with Session(engine) as session:
                barrier.wait()
                acquisition = _acquisition(session, received_on={"precision": "year", "year": 2030})
                numbers.append(acquisition.accession_number)
                session.commit()

        threads = [threading.Thread(target=create) for _ in range(6)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert sorted(n for n in numbers if n) == [f"2030-{n:03d}" for n in range(1, 7)]
    finally:
        _drop(database_engine, engine, scratch_db)


def _alembic(engine: Engine, action: str, revision: str) -> None:
    cfg = Config("alembic.ini")
    with engine.connect() as conn:
        cfg.attributes["connection"] = conn
        getattr(command, action)(cfg, revision)


def _drop(database_engine: Engine, engine: Engine, name: str) -> None:
    engine.dispose()
    with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(
            text(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"
                " WHERE datname = :name AND pid <> pg_backend_pid()"
            ),
            {"name": name},
        )
        conn.execute(text(f'DROP DATABASE IF EXISTS "{name}"'))


def test_migration_0054_roundtrip_keeps_material_origin_columns(database_engine: Engine) -> None:
    admin_url = make_url(get_settings().database_url)
    scratch_db = f"florabase_mig0054_{uuid7().hex[:10]}"
    scratch_url = admin_url.set(database=scratch_db).render_as_string(hide_password=False)
    with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text(f'CREATE DATABASE "{scratch_db}"'))
    engine = create_engine(scratch_url)
    try:
        _alembic(engine, "upgrade", PREVIOUS)
        identity, plant = uuid7(), uuid7()
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO botanical_identities (id, scientific_name, created_at, updated_at)"
                    " VALUES (:i, 'Hoya carnosa', now(), now())"
                ),
                {"i": identity},
            )
            conn.execute(
                text(
                    "INSERT INTO plants (id, botanical_identity_id, direct_origin_kind, lifecycle,"
                    " created_at, updated_at) VALUES (:p, :i, 'purchased', 'active', now(), now())"
                ),
                {"p": plant, "i": identity},
            )
            conn.execute(
                text(
                    "INSERT INTO identifications (id, plant_id, botanical_identity_id, basis,"
                    " qualifier, received_as, is_backfilled, created_at, updated_at)"
                    " VALUES (:id, :p, :i, 'unknown', 'none', true, false, now(), now())"
                ),
                {"id": uuid7(), "p": plant, "i": identity},
            )
        _alembic(engine, "upgrade", HEAD)
        with engine.begin() as conn:
            assert conn.scalar(text("SELECT acquisition_id FROM plants")) is None
            acquisition = uuid7()
            conn.execute(
                text(
                    "INSERT INTO acquisitions (id, accession_number, provenance_type,"
                    " created_at, updated_at) VALUES (:a, '2026-0001', 'W', now(), now())"
                ),
                {"a": acquisition},
            )
            conn.execute(text("UPDATE plants SET acquisition_id = :a"), {"a": acquisition})
            conn.execute(
                text("UPDATE application_settings SET accession_template = '{year}-{seq:04}'")
            )
        _alembic(engine, "downgrade", PREVIOUS)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT to_regclass('acquisitions')")) is None
            assert conn.scalar(text("SELECT to_regclass('accession_sequences')")) is None
            assert conn.scalar(text("SELECT direct_origin_kind FROM plants")) == "purchased"
        _alembic(engine, "upgrade", HEAD)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM acquisitions")) == 0
    finally:
        _drop(database_engine, engine, scratch_db)


def test_acceptance_wild_seed_lot_sow_and_inherit_through_api(
    db: Session, authenticated_browser: tuple[str, str]
) -> None:
    identity = _identity(db)
    _template(db, "{year}-{seq:04}")
    db.execute(text("DELETE FROM accession_sequences"))
    db.commit()
    created = request(
        "POST",
        "/api/v1/seed-lots",
        browser=authenticated_browser,
        mutation_headers=True,
        body={
            "botanical_identity_id": str(identity.id),
            "label": "Wild seed",
            "source_kind": "self_collected",
            "acquisition": {
                "provenance_type": "W",
                "collector": "A. Collector",
                "collector_number": "AC 101",
                "received_on": {"precision": "year", "year": 2026},
            },
        },
    )
    assert created.status_code == 201, created.text
    lot_body = created.json()
    assert lot_body["source_kind"] == "self_collected"
    assert lot_body["acquisition"]["accession_number"] == "2026-0001"
    assert lot_body["acquisition"]["provenance_type"] == "W"
    assert lot_body["acquisition"]["inherited"] is False
    sowing = Sowing(seed_lot_id=UUID(lot_body["id"]), label="Wild tray")
    db.add(sowing)
    db.flush()
    seedling = _plant(db, identity, "Wild seedling", originating_sowing_id=sowing.id)
    db.commit()
    read = request("GET", f"/api/v1/plants/{seedling.id}", browser=authenticated_browser)
    inherited = read.json()["acquisition"]
    assert inherited["accession_number"] == "2026-0001"
    assert (inherited["inherited"], inherited["source_kind"]) == (True, "seed_lot")
    listed = request("GET", "/api/v1/plants", browser=authenticated_browser)
    row = next(item for item in listed.json() if item["id"] == str(seedling.id))
    assert row["acquisition"]["accession_number"] == "2026-0001"
    search = request("GET", "/api/v1/search?q=2026-0001", browser=authenticated_browser)
    groups = {group["kind"]: group for group in search.json()["groups"]}
    assert groups["acquisition"]["items"][0]["href"].startswith("#/acquisitions/")
    by_collector = request("GET", "/api/v1/acquisitions?q=ac%20101", browser=authenticated_browser)
    assert by_collector.json()["total"] == 1


def test_list_summaries_use_identity_label_for_unlabelled_material(db: Session) -> None:
    identity = _identity(db)
    unlabelled = _seed_lot(db, identity, None)
    named = _seed_lot(db, identity, "Okra Burgundy")
    acquisition = _acquisition(db, accession_number="SUM-1")
    service.link(db, acquisition.id, "seed_lot", unlabelled.id)
    service.link(db, acquisition.id, "seed_lot", named.id)
    db.commit()
    row = service.list_acquisitions(
        db, query="SUM-1", provenance_type=None, offset=0, limit=10
    ).items[0]
    assert row.material_count == 2
    assert row.material_counts == {"seed_lot": 2}
    assert row.material_names == [
        format_identity_display_label(identity.scientific_name, identity.cultivar_name),
        "Okra Burgundy",
    ]


def test_acceptance_link_materials_and_refusals_through_api(
    db: Session, authenticated_browser: tuple[str, str]
) -> None:
    identity = _identity(db)
    first, second = _plant(db, identity, "First"), _plant(db, identity, "Second")
    cuttings = _cuttings(db, identity)
    lot = _seed_lot(db, identity, "Seeds for sowing")
    db.commit()
    created = request(
        "POST",
        "/api/v1/acquisitions",
        browser=authenticated_browser,
        mutation_headers=True,
        body={"accession_number": "Parcel-9", "provenance_type": "G"},
    )
    assert created.status_code == 201, created.text
    acquisition_id = created.json()["id"]
    for segment, record_id in (
        ("plants", first.id),
        ("plants", second.id),
        ("vegetative-lots", cuttings.id),
    ):
        linked = request(
            "PUT",
            f"/api/v1/acquisitions/{acquisition_id}/{segment}/{record_id}",
            browser=authenticated_browser,
            mutation_headers=True,
        )
        assert linked.status_code == 200, linked.text
    detail = request("GET", f"/api/v1/acquisitions/{acquisition_id}", browser=authenticated_browser)
    assert detail.json()["material_count"] == 3
    assert detail.json()["material_counts"] == {"plant": 2, "vegetative_lot": 1}
    assert detail.json()["material_names"] == ["First", "Second"]
    assert {item["id"] for item in detail.json()["materials"]} == {
        str(first.id),
        str(second.id),
        str(cuttings.id),
    }
    listed = request("GET", "/api/v1/acquisitions?limit=100", browser=authenticated_browser).json()
    row = next(item for item in listed["items"] if item["id"] == acquisition_id)
    assert row["material_counts"] == {"plant": 2, "vegetative_lot": 1}
    assert row["material_names"] == ["First", "Second"]
    refused = request(
        "DELETE",
        f"/api/v1/acquisitions/{acquisition_id}",
        browser=authenticated_browser,
        mutation_headers=True,
    )
    assert (refused.status_code, refused.json()["detail"]["code"]) == (409, "acquisition_in_use")
    duplicate = request(
        "POST",
        "/api/v1/acquisitions",
        browser=authenticated_browser,
        mutation_headers=True,
        body={"accession_number": "PARCEL-9"},
    )
    assert duplicate.json()["detail"]["code"] == "accession_number_taken"
    # Converting a linked direct plant into a sowing-derived one is refused.
    sowing = Sowing(seed_lot_id=lot.id, label="Tray")
    db.add(sowing)
    db.commit()
    plant = request("GET", f"/api/v1/plants/{first.id}", browser=authenticated_browser).json()
    update = {
        "botanical_identity_id": plant["botanical_identity_id"],
        "label": plant["label"],
        "originating_sowing_id": str(sowing.id),
        "lifecycle": "active",
    }
    converted = request(
        "PUT",
        f"/api/v1/plants/{first.id}",
        browser=authenticated_browser,
        mutation_headers=True,
        body=update,
    )
    assert converted.status_code == 409, converted.text
    assert converted.json()["detail"]["code"] == "acquisition_on_derived_record"
    missing = request(
        "PUT",
        f"/api/v1/acquisitions/{uuid7()}/plants/{first.id}",
        browser=authenticated_browser,
        mutation_headers=True,
    )
    assert missing.status_code == 404


def test_bought_plant_payload_stores_the_same_origin_columns_as_before(
    db: Session, authenticated_browser: tuple[str, str]
) -> None:
    identity = _identity(db)
    db.commit()
    body = {
        "botanical_identity_id": str(identity.id),
        "label": "Bought",
        "direct_origin_kind": "purchased",
        "collection_entry_date": {"precision": "month", "year": 2026, "month": 4},
    }
    created = request(
        "POST", "/api/v1/plants", browser=authenticated_browser, mutation_headers=True, body=body
    )
    assert created.status_code == 201, created.text
    stored = db.get(Plant, UUID(created.json()["id"]))
    assert stored is not None
    assert (stored.direct_origin_kind, stored.acquisition_id) == ("purchased", None)
    assert created.json()["acquisition"] is None
    with_accession = request(
        "POST",
        "/api/v1/plants",
        browser=authenticated_browser,
        mutation_headers=True,
        body={**body, "acquisition": {"accession_number": "BUY-1"}},
    )
    assert with_accession.status_code == 201, with_accession.text
    assert with_accession.json()["direct_origin_kind"] == "purchased"
    assert with_accession.json()["acquisition"]["accession_number"] == "BUY-1"
    assert with_accession.json()["acquisition"]["provenance_type"] == "U"


def test_settings_keep_the_template_when_an_older_client_omits_it(
    db: Session, authenticated_browser: tuple[str, str]
) -> None:
    base = {
        "public_qr_base_url": None,
        "default_label_preset": "medium",
        "media_save_local_copy_default": True,
        "media_default_attribution": None,
        "media_default_licence_label": None,
        "media_default_licence_url": None,
    }
    saved = request(
        "PUT",
        "/api/v1/application-settings",
        browser=authenticated_browser,
        mutation_headers=True,
        body={**base, "accession_template": "{year}-{seq:04}"},
    )
    assert saved.json()["accession_template"] == "{year}-{seq:04}"
    older = request(
        "PUT",
        "/api/v1/application-settings",
        browser=authenticated_browser,
        mutation_headers=True,
        body={**base, "default_label_preset": "large"},
    )
    assert older.json()["accession_template"] == "{year}-{seq:04}"
    assert older.json()["default_label_preset"] == "large"
    invalid = request(
        "PUT",
        "/api/v1/application-settings",
        browser=authenticated_browser,
        mutation_headers=True,
        body={**base, "accession_template": "{seq}{seq}"},
    )
    assert invalid.status_code == 422
    preview = request(
        "GET", "/api/v1/acquisitions/accession-preview", browser=authenticated_browser
    )
    assert preview.json()["template"] == "{year}-{seq:04}"


def test_purchase_lot_records_its_inline_acquisition(db: Session) -> None:
    """A bought seed lot created from an Order takes the same inline acquisition as the plain
    create endpoint; its purchase columns stay as sent."""
    from florabase.orders import reconciliation as purchase
    from florabase.orders import service as orders
    from florabase.orders.purchase_schemas import (
        PurchaseApplyRequest,
        PurchasePreviewRequest,
        PurchaseSeedLotCreate,
    )
    from florabase.orders.schemas import OrderCreate
    from florabase.seed_lots.schemas import SeedLotCreate

    from .test_orders import setup_records

    identity, supplier, _ = setup_records(db)
    order = orders.create_order(db, OrderCreate(supplier_id=supplier.id))
    review = purchase.preview(db, order.id, PurchasePreviewRequest())
    approved = PurchaseApplyRequest(
        seed_lot_id=review.seed_lot_id,
        expected_seed_lot_updated_at=review.seed_lot_updated_at,
        expected_order_updated_at=review.order.updated_at,
        context=review.current,
        use_order_supplier=True,
    )
    context = purchase.apply(db, order.id, approved).context
    draft = SeedLotCreate.model_validate(
        {
            "botanical_identity_id": identity.id,
            "label": "Ordered packet",
            **context.model_dump(),
            "acquisition": {"accession_number": "ORD-1", "provenance_type": "U"},
        }
    )
    lot = purchase.create(
        db, order.id, PurchaseSeedLotCreate(seed_lot=draft, confirmation=approved)
    )
    assert (lot.source_kind, lot.order_id) == ("purchased", order.id)
    assert lot.acquisition is not None
    assert (lot.acquisition.accession_number, lot.acquisition.inherited) == ("ORD-1", False)


def test_fast_cuttings_endpoint_records_the_inline_acquisition(
    db: Session, authenticated_browser: tuple[str, str]
) -> None:
    identity = _identity(db)
    db.commit()
    created = request(
        "POST",
        "/api/v1/propagation-attempts/fast-create",
        browser=authenticated_browser,
        mutation_headers=True,
        body={
            "vegetative_lot": {
                "botanical_identity_id": str(identity.id),
                "material_type": "stem_cutting",
                "source_kind": "self_collected",
                "initial_quantity": {"value": 4, "is_approximate": False},
                "acquisition": {"provenance_type": "W", "collector": "Field team"},
            },
            "source_adjustment": {"mode": "use_all"},
            "propagation_attempt": {"quantity": {"value": 4, "is_approximate": False}},
        },
    )
    assert created.status_code == 201, created.text
    lot_id = created.json()["vegetative_lot"]["id"]
    read = request("GET", f"/api/v1/vegetative-lots/{lot_id}", browser=authenticated_browser)
    body = read.json()
    assert body["source_kind"] == "self_collected"
    assert body["acquisition"]["provenance_type"] == "W"
    assert body["acquisition"]["inherited"] is False
