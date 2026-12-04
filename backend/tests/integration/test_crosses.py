"""CROSS-001: crosses, the pollen lineage edge, its database guards and the pedigree."""

from collections.abc import Iterator
from time import perf_counter
from typing import Any
from uuid import UUID, uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, create_engine, event, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from support.identifications import attach_initial_identification

from alembic import command
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.core.config import get_settings
from florabase.crosses import service
from florabase.crosses.model import Cross
from florabase.crosses.schemas import CrossCreate, CrossUpdate
from florabase.data_export.service import LINEAGE_COLUMNS
from florabase.harvests import conversion_service as conversions
from florabase.harvests.conversion_schemas import ConversionCreate
from florabase.lineage.pedigree import pedigree
from florabase.lineage.service import (
    LineageCycleError,
    ancestry,
    children,
    identity_graph,
    validate_source_assignment,
)
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import SeedLotCreate, SeedLotUpdate
from florabase.seed_lots.service import (
    SeedLotDomainConflictError,
    create_seed_lot,
    get_seed_lot,
    responses,
    update_seed_lot,
)
from florabase.sowings.model import Sowing

from .test_attachment_api import authenticated_browser as authenticated_browser
from .test_attachment_api import request
from .test_harvest_inventory import setup as inventory_setup

pytestmark = pytest.mark.integration

HEAD = "20261129_0053"
PREVIOUS = "20261129_0052"
DAY = {"precision": "day", "year": 2026, "month": 5, "day": 10}


@pytest.fixture
def db(database_connection: Connection) -> Iterator[Session]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        yield session


def _identity(db: Session) -> BotanicalIdentity:
    identity = BotanicalIdentity(scientific_name=f"Cross species {uuid7().hex}")
    db.add(identity)
    db.flush()
    return identity


def _plant(db: Session, identity: BotanicalIdentity, label: str, **origin: Any) -> Plant:
    plant = Plant(
        botanical_identity_id=identity.id,
        label=label,
        **(origin or {"direct_origin_kind": "unknown"}),
    )
    db.add(plant)
    db.flush()
    attach_initial_identification(db, plant)
    return plant


def _group(db: Session, identity: BotanicalIdentity, label: str) -> PlantGroup:
    group = PlantGroup(
        botanical_identity_id=identity.id,
        label=label,
        direct_origin_kind="unknown",
        quantity_value=5,
        quantity_is_approximate=True,
    )
    db.add(group)
    db.flush()
    attach_initial_identification(db, group)
    return group


def _cross(db: Session, seed: Plant | PlantGroup, pollen: dict[str, Any], **extra: Any) -> Cross:
    kind = "plant" if isinstance(seed, Plant) else "plant_group"
    return service.create_cross(
        db,
        CrossCreate.model_validate(
            {
                "seed_parent": {"kind": kind, "id": str(seed.id)},
                "pollen": pollen,
                "occurred_on": DAY,
                **extra,
            }
        ),
    )


def _lot(db: Session, producer: Plant, cross: Cross | None, label: str) -> SeedLot:
    return create_seed_lot(
        db,
        SeedLotCreate.model_validate(
            {
                "botanical_identity_id": str(producer.botanical_identity_id),
                "label": label,
                "source_kind": "collection_produced",
                "producer_plant_id": str(producer.id),
                "cross_id": str(cross.id) if cross else None,
            }
        ),
    )


def _offspring(db: Session, lot: SeedLot, label: str) -> Plant:
    sowing = Sowing(seed_lot_id=lot.id, label=f"{label} tray")
    db.add(sowing)
    db.flush()
    return _plant(db, _identity(db), label, originating_sowing_id=sowing.id)


def test_cross_for_each_pollen_kind_and_external_reuse(db: Session) -> None:
    identity = _identity(db)
    seed, pollen = _plant(db, identity, "A"), _plant(db, identity, "B")
    group = _group(db, identity, "Seedlings")
    by_plant = _cross(db, seed, {"kind": "plant", "id": str(pollen.id)}, code="AxB-1")
    by_group = _cross(db, seed, {"kind": "plant_group", "id": str(group.id)})
    first = _cross(db, seed, {"kind": "external", "external_parent": {"name": "Hoya 'Splash'"}})
    again = _cross(db, group, {"kind": "external", "external_parent": {"name": "  hoya 'SPLASH' "}})
    assert first.pollen_external_parent_id == again.pollen_external_parent_id
    for kind in ("open", "unknown", "self"):
        assert _cross(db, seed, {"kind": kind}).pollen_kind == kind
    assert (by_plant.pollen_plant_id, by_group.pollen_plant_group_id) == (pollen.id, group.id)
    assert by_plant.status == "pollinated"
    listed = service.list_crosses(db, parent_plant_id=pollen.id)
    assert [item.id for item in listed.items] == [by_plant.id]
    assert listed.items[0].pollen_parent is not None
    with pytest.raises(service.CrossConflictError) as taken:
        _cross(db, seed, {"kind": "open"}, code="axb-1")
    assert taken.value.code == "cross_code_taken"


def _flush_one(db: Session, row: object) -> None:
    db.add(row)
    db.flush()


def test_self_by_record_refused_by_service_and_database(db: Session) -> None:
    identity = _identity(db)
    seed = _plant(db, identity, "A")
    with pytest.raises(service.CrossConflictError) as refused:
        _cross(db, seed, {"kind": "plant", "id": str(seed.id)})
    assert refused.value.code == "self_cross_by_record"
    self_cross = Cross(
        seed_plant_id=seed.id,
        pollen_kind="plant",
        pollen_plant_id=seed.id,
        occurred_on_precision="year",
        occurred_on_year=2026,
        status="pollinated",
    )
    with pytest.raises(IntegrityError, match="ck_crosses_not_self_by_id"), db.begin_nested():
        _flush_one(db, self_cross)


def test_seed_parent_must_be_the_producer(db: Session) -> None:
    identity = _identity(db)
    a, b, c = (_plant(db, identity, name) for name in "ABC")
    cross = _cross(db, a, {"kind": "plant", "id": str(b.id)})
    with pytest.raises(SeedLotDomainConflictError) as mismatch:
        _lot(db, c, cross, "Wrong producer")
    assert mismatch.value.code == "cross_seed_parent_mismatch"
    lot = _lot(db, c, None, "Plain lot")
    with pytest.raises(IntegrityError, match="fk_seed_lots_cross_seed_plant"), db.begin_nested():
        db.execute(
            text("UPDATE seed_lots SET cross_id = :c WHERE id = :l"), {"c": cross.id, "l": lot.id}
        )
    linked = _lot(db, a, cross, "From the cross")
    # The producer of a linked lot cannot drift away from the cross's seed parent.
    with pytest.raises(IntegrityError, match="fk_seed_lots_cross_seed_plant"), db.begin_nested():
        db.execute(
            text("UPDATE seed_lots SET producer_plant_id = :p WHERE id = :l"),
            {"p": c.id, "l": linked.id},
        )
    with pytest.raises(IntegrityError, match="fk_seed_lots_cross_seed_plant"), db.begin_nested():
        db.execute(
            text("UPDATE crosses SET seed_plant_id = :p WHERE id = :c"),
            {"p": c.id, "c": cross.id},
        )


def test_cycle_through_the_pollen_line_is_refused(db: Session) -> None:
    identity = _identity(db)
    a, b, other = (_plant(db, identity, name) for name in ("A", "B", "Other"))
    cross = _cross(db, a, {"kind": "plant", "id": str(b.id)})
    lot = _lot(db, a, cross, "AxB seed")
    child = _offspring(db, lot, "AxB child")
    # Pointing the cross's pollen parent at the lot's own descendant closes a loop.
    with pytest.raises(LineageCycleError):
        service.update_cross(
            db,
            cross.id,
            CrossUpdate.model_validate(
                {
                    "seed_parent": {"kind": "plant", "id": str(a.id)},
                    "pollen": {"kind": "plant", "id": str(child.id)},
                    "occurred_on": DAY,
                }
            ),
        )
    with pytest.raises(IntegrityError, match="acyclic"), db.begin_nested():
        db.execute(
            text("UPDATE crosses SET pollen_plant_id = :p WHERE id = :c"),
            {"p": child.id, "c": cross.id},
        )
    # A new lot from a cross whose pollen parent descends from that lot: DB refuses the link.
    loop = _cross(db, child, {"kind": "plant", "id": str(other.id)})
    grand = _lot(db, child, loop, "Child seed")
    grandchild = _offspring(db, grand, "Grandchild")
    with pytest.raises(IntegrityError, match="acyclic"), db.begin_nested():
        db.execute(
            text("UPDATE crosses SET pollen_plant_id = :p WHERE id = :c"),
            {"p": grandchild.id, "c": loop.id},
        )
    # Backcrossing an offspring to its own parent is not a cycle.
    back = _cross(db, child, {"kind": "plant", "id": str(a.id)})
    assert _lot(db, child, back, "Backcross seed").cross_id == back.id


def test_cycle_guard_stays_linear_on_a_sib_mated_line(db: Session) -> None:
    """Review F1: two parents per seed lot reconverge; the guards must not enumerate paths.

    Twenty generations of full-sib mating give 2**20 upstream paths from the last plant. The
    path-enumerating guard took 1.3 s per generation at 14 and doubles each one (over a minute
    at 20); the visited-set walk keeps every generation flat. The bound is deliberately loose
    so a slow CI host does not flake.
    """
    identity = _identity(db)
    seed, pollen = _plant(db, identity, "Sib A0"), _plant(db, identity, "Sib B0")
    elapsed = 0.0
    for generation in range(1, 21):
        cross = _cross(db, seed, {"kind": "plant", "id": str(pollen.id)})
        lot = _lot(db, seed, cross, f"Sib lot {generation}")
        started = perf_counter()
        seed = _offspring(db, lot, f"Sib A{generation}")
        pollen = _offspring(db, lot, f"Sib B{generation}")
        validate_source_assignment(db, ("plant", seed.id), ("plant", pollen.id))
        elapsed = perf_counter() - started
    # The last generation: two plant inserts (DB guard) and one service guard.
    assert elapsed < 10.0
    # The guard still refuses a real cycle at the bottom of the line.
    with pytest.raises(LineageCycleError):
        validate_source_assignment(db, ("seed_lot", lot.id), ("plant", seed.id))


def _conversion(cross: Cross) -> ConversionCreate:
    return ConversionCreate.model_validate(
        {
            "mode": "partial",
            "quantity": {"kind": "seed_count", "value": "3", "is_approximate": False},
            "cross_id": str(cross.id),
        }
    )


def test_harvest_conversion_marks_harvested_and_reversal_keeps_the_cross(db: Session) -> None:
    inventory, harvest = inventory_setup(db)
    seed = db.get(Plant, harvest.plant_id)
    assert seed is not None
    pollen = _plant(db, db.get(BotanicalIdentity, seed.botanical_identity_id), "Pollen")  # type: ignore[arg-type]
    cross = _cross(db, seed, {"kind": "plant", "id": str(pollen.id)})
    failed = _cross(db, seed, {"kind": "open"}, status="failed")
    with pytest.raises(SeedLotDomainConflictError) as refused:
        conversions.create(
            db,
            inventory.id,
            _conversion(failed),
        )
    assert refused.value.code == "cross_failed"
    conversion = conversions.create(
        db,
        inventory.id,
        _conversion(cross),
    )
    lot = db.get(SeedLot, conversion.seed_lot_id)
    assert lot is not None
    assert lot.cross_id == cross.id
    db.refresh(cross)
    assert cross.status == "harvested"
    with pytest.raises(service.CrossConflictError) as kept:
        service.delete_cross(db, cross.id)
    assert kept.value.code == "cross_in_use"
    conversions.reverse(db, conversion.id)
    db.refresh(lot)
    db.refresh(cross)
    # Ruling R1: the reversed lot keeps its cross; the cross returns to "set".
    assert (lot.lifecycle, lot.cross_id, cross.status) == ("reversed", cross.id, "set")


def test_lineage_carries_the_pollen_role(db: Session) -> None:
    identity = _identity(db)
    a, b = _plant(db, identity, "A"), _plant(db, identity, "B")
    cross = _cross(db, a, {"kind": "plant", "id": str(b.id)})
    lot = _lot(db, a, cross, "AxB seed")
    child = _offspring(db, lot, "AxB child")
    chain = ancestry(db, ("plant", child.id))
    # The upstream path stays the seed line; the seed lot names its pollen parent.
    assert [node.record.kind for node in chain.ancestors] == ["sowing", "seed_lot", "plant"]
    assert chain.ancestors[-1].record.id == a.id
    evidence = chain.ancestors[1].cross
    assert evidence is not None
    assert evidence.pollen_parent is not None
    assert evidence.pollen_parent.id == b.id
    pollen_children = children(db, ("plant", b.id))
    assert [(item.record.id, item.edge_role) for item in pollen_children.items] == [
        (lot.id, "pollen")
    ]
    assert children(db, ("plant", a.id)).items[0].edge_role == "seed"
    graph = identity_graph(db, identity)
    roles = {(edge.parent_id, edge.child_id): edge.role for edge in graph.edges}
    assert roles[(a.id, lot.id)] == "seed"
    assert roles[(b.id, lot.id)] == "pollen"
    response = responses(db, [get_seed_lot(db, lot.id)])[0]  # type: ignore[list-item]
    assert response.cross is not None
    assert response.cross.pollen_label == "B"


def test_seed_lot_edit_keeps_or_clears_the_cross(db: Session) -> None:
    identity = _identity(db)
    a, b = _plant(db, identity, "A"), _plant(db, identity, "B")
    cross = _cross(db, a, {"kind": "plant", "id": str(b.id)})
    lot = _lot(db, a, cross, "AxB seed")
    body = {
        "botanical_identity_id": str(identity.id),
        "label": "Renamed",
        "source_kind": "collection_produced",
        "producer_plant_id": str(a.id),
    }
    update_seed_lot(db, lot, SeedLotUpdate.model_validate(body))
    assert lot.cross_id == cross.id
    update_seed_lot(db, lot, SeedLotUpdate.model_validate({**body, "cross_id": None}))
    db.refresh(cross)
    # Harvested while the lot linked it; unlinking the only lot returns it to "set".
    assert {"cross_id": lot.cross_id, "status": cross.status} == {"cross_id": None, "status": "set"}


def _chain(db: Session, identity: BotanicalIdentity, depth: int) -> Plant:
    """A full pedigree: each generation crosses two new plants raised from crossed seed."""
    external = _plant(db, identity, "Base A")
    founder_b = _plant(db, identity, "Base B")
    seed_parent, pollen_parent = external, founder_b
    child = seed_parent
    for generation in range(depth):
        cross = _cross(db, seed_parent, {"kind": "plant", "id": str(pollen_parent.id)})
        lot = _lot(db, seed_parent, cross, f"Gen {generation} seed")
        child = _offspring(db, lot, f"Gen {generation} child")
        other = _cross(
            db,
            pollen_parent,
            {"kind": "external", "external_parent": {"name": f"Clone {generation}"}},
        )
        sibling = _offspring(db, _lot(db, pollen_parent, other, f"Gen {generation} other"), "sib")
        seed_parent, pollen_parent = child, sibling
    return child


def test_pedigree_shows_both_parents_with_leaves_and_bounded_statements(
    db: Session, database_connection: Connection
) -> None:
    identity = _identity(db)
    a, b = _plant(db, identity, "A"), _plant(db, identity, "B")
    cross = _cross(db, a, {"kind": "plant", "id": str(b.id)})
    child = _offspring(db, _lot(db, a, cross, "AxB seed"), "AxB child")
    result = pedigree(db, ("plant", child.id))
    first = [link for link in result.links if link.child == f"plant:{child.id}"]
    assert {(link.role, link.parent) for link in first} == {
        ("seed", f"plant:{a.id}"),
        ("pollen", f"plant:{b.id}"),
    }
    assert all(link.generation == 1 and link.via_cross is not None for link in first)
    assert {link.leaf.kind for link in result.links if link.leaf} == {"direct_origin"}

    deep = _chain(db, identity, 5)
    statements: list[str] = []

    def count(*args: Any) -> None:
        statements.append(str(args[2]))

    engine = database_connection.engine
    event.listen(engine, "before_cursor_execute", count)
    try:
        four = pedigree(db, ("plant", deep.id), generations=4)
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert len(statements) <= 9, statements
    assert four.truncated
    assert max(link.generation for link in four.links) == 4
    assert any(link.leaf and link.leaf.kind == "external" for link in four.links)
    keys = [member.key for member in four.members]
    assert len(keys) == len(set(keys))
    six = pedigree(db, ("plant", deep.id), generations=6)
    assert not six.truncated


def test_acceptance_cross_harvest_sow_raise_pedigree_through_api(
    db: Session, authenticated_browser: tuple[str, str]
) -> None:
    identity = _identity(db)
    a, b = _plant(db, identity, "A"), _plant(db, identity, "B")
    db.commit()
    created = request(
        "POST",
        "/api/v1/crosses",
        browser=authenticated_browser,
        mutation_headers=True,
        body={
            "seed_parent": {"kind": "plant", "id": str(a.id)},
            "pollen": {"kind": "plant", "id": str(b.id)},
            "occurred_on": DAY,
            "code": "  A x B  ",
        },
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert (body["code"], body["status"], body["pollen_parent"]["id"]) == (
        "A x B",
        "pollinated",
        str(b.id),
    )
    cross = db.get(Cross, UUID(body["id"]))
    assert cross is not None
    child = _offspring(db, _lot(db, a, cross, "AxB seed"), "AxB child")
    db.commit()
    read = request("GET", f"/api/v1/plants/{child.id}/pedigree", browser=authenticated_browser)
    assert read.status_code == 200, read.text
    links = read.json()["links"]
    own = [link for link in links if link["child"] == f"plant:{child.id}"]
    assert {(link["role"], link["parent"]) for link in own} == {
        ("seed", f"plant:{a.id}"),
        ("pollen", f"plant:{b.id}"),
    }
    bad = request(
        "GET", f"/api/v1/plants/{child.id}/pedigree?generations=9", browser=authenticated_browser
    )
    assert bad.status_code == 422
    missing = request("GET", f"/api/v1/seed-lots/{uuid7()}/pedigree", browser=authenticated_browser)
    assert missing.status_code == 404
    listed = request(
        "GET", f"/api/v1/crosses?parent_plant_id={b.id}", browser=authenticated_browser
    )
    assert listed.json()["total"] == 1
    externals = request(
        "POST",
        "/api/v1/external-parents",
        browser=authenticated_browser,
        mutation_headers=True,
        body={"name": "Hoya 'Splash'"},
    )
    assert externals.status_code == 201, externals.text
    duplicate = request(
        "POST",
        "/api/v1/external-parents",
        browser=authenticated_browser,
        mutation_headers=True,
        body={"name": "hoya 'splash'"},
    )
    assert duplicate.json()["detail"]["code"] == "external_parent_name_taken"
    found = request("GET", "/api/v1/external-parents?q=spla", browser=authenticated_browser)
    assert [row["name"] for row in found.json()] == ["Hoya 'Splash'"]


def test_export_lineage_edges_carry_the_role(db: Session) -> None:
    from florabase.data_export.service import _LINEAGE

    identity = _identity(db)
    a, b = _plant(db, identity, "A"), _plant(db, identity, "B")
    cross = _cross(db, a, {"kind": "plant", "id": str(b.id)})
    lot = _lot(db, a, cross, "AxB seed")
    rows = [dict(row) for row in db.execute(_LINEAGE).mappings() if row["child_id"] == lot.id]
    assert {(row["parent_id"], row["role"]) for row in rows} == {(a.id, "seed"), (b.id, "pollen")}
    assert LINEAGE_COLUMNS[-1] == "role"


def test_propagation_reversal_blocks_on_a_pollen_parent(db: Session) -> None:
    from florabase.propagation.reversal import evaluate
    from florabase.propagation.schemas import (
        PlantFromSowingCreate,
        SeedLotSowingTransitionCreate,
    )
    from florabase.propagation.service import (
        create_plant_from_sowing,
        create_sowing_from_seed_lot,
    )

    identity = _identity(db)
    a = _plant(db, identity, "A")
    lot = create_seed_lot(
        db,
        SeedLotCreate.model_validate(
            {
                "botanical_identity_id": str(identity.id),
                "source_kind": "collection_produced",
                "producer_plant_id": str(a.id),
                "quantity": {"kind": "seed_count", "value": "10", "is_approximate": False},
            }
        ),
    )
    sowing, _ = create_sowing_from_seed_lot(
        db,
        lot.id,
        SeedLotSowingTransitionCreate.model_validate(
            {
                "sowing": {"quantity": {"kind": "seed_count", "value": 5, "is_approximate": False}},
                "source_adjustment": {"mode": "partial"},
            }
        ),
    )
    pollen, _ = create_plant_from_sowing(
        db, sowing.id, PlantFromSowingCreate(botanical_identity_id=identity.id), "active"
    )
    assert "cross_recorded" not in {
        reason.code for reason in evaluate(db, "plant", pollen.id).eligibility.reasons
    }
    cross = _cross(db, a, {"kind": "plant", "id": str(pollen.id)})
    _lot(db, a, cross, "AxPollen seed")
    reasons = {reason.code for reason in evaluate(db, "plant", pollen.id).eligibility.reasons}
    assert {"pollen_parent_of_seed_lot", "cross_recorded"} <= reasons


def _alembic(engine: Engine, action: str, revision: str) -> None:
    cfg = Config("alembic.ini")
    with engine.connect() as conn:
        cfg.attributes["connection"] = conn
        getattr(command, action)(cfg, revision)


_GUARD_DEFINITIONS = text(
    """
    SELECT string_agg(definition, E'\\n' ORDER BY name) FROM (
        SELECT p.proname AS name, pg_get_functiondef(p.oid) AS definition FROM pg_proc AS p
        WHERE p.proname LIKE 'florabase_%lineage%'
        UNION ALL
        SELECT t.tgname, pg_get_triggerdef(t.oid) FROM pg_trigger AS t
        WHERE t.tgname LIKE 'trg_%_lineage_%' AND NOT t.tgisinternal
    ) AS guards
    """
)


def test_migration_0053_roundtrip_restores_the_0047_guards(database_engine: Engine) -> None:
    admin_url = make_url(get_settings().database_url)
    scratch_db = f"florabase_mig0053_{uuid7().hex[:10]}"
    scratch_url = admin_url.set(database=scratch_db).render_as_string(hide_password=False)
    with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text(f'CREATE DATABASE "{scratch_db}"'))
    engine = create_engine(scratch_url)
    try:
        _alembic(engine, "upgrade", PREVIOUS)
        identity, plant, lot = uuid7(), uuid7(), uuid7()
        with engine.begin() as conn:
            before = conn.scalar(_GUARD_DEFINITIONS)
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
                    " created_at, updated_at) VALUES (:p, :i, 'unknown', 'active', now(), now())"
                ),
                {"p": plant, "i": identity},
            )
            conn.execute(
                text(
                    "INSERT INTO seed_lots (id, botanical_identity_id, source_kind,"
                    " producer_plant_id, lifecycle, created_at, updated_at)"
                    " VALUES (:l, :i, 'collection_produced', :p, 'active', now(), now())"
                ),
                {"l": lot, "i": identity, "p": plant},
            )
            for kind, record in (("plant", plant), ("seed_lot", lot)):
                conn.execute(
                    text(
                        f"INSERT INTO identifications (id, {kind}_id, botanical_identity_id,"
                        " basis, qualifier, received_as, is_backfilled, created_at, updated_at)"
                        " VALUES (:id, :r, :i, 'unknown', 'none', false, false, now(), now())"
                    ),
                    {"id": uuid7(), "r": record, "i": identity},
                )
        _alembic(engine, "upgrade", HEAD)
        with engine.begin() as conn:
            cross = uuid7()
            conn.execute(
                text(
                    "INSERT INTO crosses (id, seed_plant_id, pollen_kind, occurred_on_precision,"
                    " occurred_on_year, status, created_at, updated_at)"
                    " VALUES (:c, :p, 'open', 'year', 2026, 'harvested', now(), now())"
                ),
                {"c": cross, "p": plant},
            )
            conn.execute(text("UPDATE seed_lots SET cross_id = :c"), {"c": cross})
        _alembic(engine, "downgrade", PREVIOUS)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT to_regclass('crosses')")) is None
            assert conn.scalar(text("SELECT to_regclass('external_parents')")) is None
            assert conn.scalar(text("SELECT count(*) FROM seed_lots")) == 1
            assert conn.scalar(_GUARD_DEFINITIONS) == before
        _alembic(engine, "upgrade", HEAD)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM crosses")) == 0
            assert conn.scalar(select(func.count()).select_from(text("seed_lots"))) == 1
    finally:
        engine.dispose()
        with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(
                text(
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"
                    " WHERE datname = :name AND pid <> pg_backend_pid()"
                ),
                {"name": scratch_db},
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS "{scratch_db}"'))
