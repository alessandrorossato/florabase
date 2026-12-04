"""Unit tests for crosses schemas, service, API handlers and pedigree builder (CROSS-001)."""

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import UUID, uuid7

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from florabase.auth.dependencies import AuthenticatedActor
from florabase.auth.model import AuthSession
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.crosses import api, service
from florabase.crosses.model import Cross, CrossStatus, ExternalParent, PollenKind
from florabase.crosses.schemas import (
    CrossCreate,
    CrossList,
    CrossResponse,
    CrossUpdate,
    ExternalParentResponse,
    ExternalParentWrite,
    ParentReference,
    PollenParentInput,
)
from florabase.lineage import pedigree as pedigree_module
from florabase.lineage.schemas import (
    BotanicalIdentitySummary,
    CrossEvidence,
    EdgeRole,
    ExternalParentSummary,
    LineageNode,
    PlantGroupLineageNode,
    PlantLineageNode,
    SeedLotLineageNode,
    SowingLineageNode,
    VegetativeLotLineageNode,
)
from florabase.lineage.service import LineageCycleError, LineageKey, Origin
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import PartialDatePrecision, SeedLot
from florabase.seed_lots.schemas import PartialDate


def _now() -> datetime:
    return datetime(2026, 6, 15, 12, 0, tzinfo=UTC)


def _date() -> PartialDate:
    return PartialDate(precision=PartialDatePrecision.DAY, year=2026, month=6, day=15)


def _actor() -> AuthenticatedActor:
    return AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner",
        owner=True,
        session=MagicMock(spec=AuthSession),
    )


def _identity_summary() -> BotanicalIdentitySummary:
    return BotanicalIdentitySummary(id=uuid7(), display_label="Hoya carnosa")


def _plant_node(record_id: UUID, label: str = "Plant A") -> PlantLineageNode:
    return PlantLineageNode(
        id=record_id,
        label=label,
        lifecycle="active",
        botanical_identity=_identity_summary(),
    )


def _group_node(record_id: UUID, label: str = "Group A") -> PlantGroupLineageNode:
    return PlantGroupLineageNode(
        id=record_id,
        label=label,
        lifecycle="active",
        botanical_identity=_identity_summary(),
    )


def _lot_node(record_id: UUID, label: str = "Lot A") -> SeedLotLineageNode:
    return SeedLotLineageNode(
        id=record_id,
        label=label,
        lifecycle="active",
        botanical_identity=_identity_summary(),
    )


def _sowing_node(record_id: UUID, label: str = "Sowing A") -> SowingLineageNode:
    return SowingLineageNode(
        id=record_id,
        label=label,
        lifecycle="active",
        botanical_identity=_identity_summary(),
    )


def _veg_node(record_id: UUID, label: str = "Cuttings A") -> VegetativeLotLineageNode:
    return VegetativeLotLineageNode(
        id=record_id,
        label=label,
        lifecycle="active",
        botanical_identity=_identity_summary(),
    )


def _cross_model(
    *,
    seed_plant_id: UUID | None = None,
    seed_plant_group_id: UUID | None = None,
    pollen_kind: str = "plant",
    pollen_plant_id: UUID | None = None,
    pollen_plant_group_id: UUID | None = None,
    pollen_external_parent_id: UUID | None = None,
    status: str = "pollinated",
) -> Cross:
    now = _now()
    return Cross(
        id=uuid7(),
        code="2026-01",
        seed_plant_id=seed_plant_id,
        seed_plant_group_id=seed_plant_group_id,
        pollen_kind=pollen_kind,
        pollen_plant_id=pollen_plant_id,
        pollen_plant_group_id=pollen_plant_group_id,
        pollen_external_parent_id=pollen_external_parent_id,
        occurred_on_precision="day",
        occurred_on_year=2026,
        occurred_on_month=6,
        occurred_on_day=15,
        status=status,
        notes="Hand pollinated",
        created_at=now,
        updated_at=now,
    )


def test_cross_schemas_validate_pollen_and_normalize_text() -> None:
    ext = ExternalParentWrite(name="  Hoya   'Splash'  ", notes="  line 1\nline 2  ")
    assert ext.name == "Hoya 'Splash'"
    assert ext.notes == "line 1\nline 2"

    with pytest.raises(ValidationError):
        ExternalParentWrite.model_validate({"name": 123})

    with pytest.raises(ValidationError, match="needs its id"):
        PollenParentInput(kind=PollenKind.PLANT)
    with pytest.raises(ValidationError, match="needs its id"):
        PollenParentInput(kind=PollenKind.OPEN, id=uuid7())
    with pytest.raises(ValidationError, match="external_parent_id or external_parent"):
        PollenParentInput(kind=PollenKind.EXTERNAL)
    with pytest.raises(ValidationError, match="not both"):
        PollenParentInput(
            kind=PollenKind.EXTERNAL,
            external_parent_id=uuid7(),
            external_parent=ExternalParentWrite(name="Clone"),
        )

    create = CrossCreate(
        seed_parent=ParentReference(kind="plant", id=uuid7()),
        pollen=PollenParentInput(kind=PollenKind.SELF),
        occurred_on=_date(),
        code="  2026-01  ",
        notes="  note  ",
    )
    assert create.code == "2026-01"
    assert create.notes == "note"


def test_external_parent_service_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    db = MagicMock()
    ident_id = uuid7()
    actor_id = uuid7()
    now = _now()

    # Duplicate name on create
    db.scalar.return_value = ExternalParent(
        id=uuid7(), name="Taken", created_at=now, updated_at=now
    )
    with pytest.raises(service.CrossConflictError, match="external_parent_name_taken"):
        service.create_external_parent(db, ExternalParentWrite(name="Taken"))

    # Missing botanical identity
    db.scalar.return_value = None
    monkeypatch.setattr(service, "get_active_botanical_identity", lambda _db, _id: None)
    with pytest.raises(service.CrossNotFoundError, match="botanical_identity_not_found"):
        service.create_external_parent(
            db, ExternalParentWrite(name="Clone", botanical_identity_id=ident_id)
        )

    # Happy create
    monkeypatch.setattr(
        service,
        "get_active_botanical_identity",
        lambda _db, _id: SimpleNamespace(id=ident_id),
    )
    created = service.create_external_parent(
        db,
        ExternalParentWrite(name="Clone A", botanical_identity_id=ident_id, notes="ok"),
        actor_user_id=actor_id,
    )
    assert created.name == "Clone A"
    db.add.assert_called_once_with(created)
    db.flush.assert_called_once()

    # Update conflict vs happy
    other = ExternalParent(id=uuid7(), name="Other", created_at=now, updated_at=now)
    db.scalar.return_value = other
    with pytest.raises(service.CrossConflictError, match="external_parent_name_taken"):
        service.update_external_parent(db, created, ExternalParentWrite(name="Other"))

    db.scalar.return_value = created
    updated = service.update_external_parent(
        db, created, ExternalParentWrite(name="Clone A2", notes="updated")
    )
    assert updated.name == "Clone A2"
    assert updated.notes == "updated"

    # Resolve external by id (missing and found) and by inline name (existing and new)
    ext_id = uuid7()
    db.get.return_value = None
    with pytest.raises(service.CrossNotFoundError, match="external_parent_not_found"):
        service._resolve_external(
            db, PollenParentInput(kind=PollenKind.EXTERNAL, external_parent_id=ext_id), actor_id
        )
    db.get.return_value = created
    assert (
        service._resolve_external(
            db, PollenParentInput(kind=PollenKind.EXTERNAL, external_parent_id=ext_id), actor_id
        )
        is created
    )
    db.scalar.return_value = created
    assert (
        service._resolve_external(
            db,
            PollenParentInput(
                kind=PollenKind.EXTERNAL, external_parent=ExternalParentWrite(name="Clone A2")
            ),
            actor_id,
        )
        is created
    )
    db.scalar.return_value = None
    created2 = service._resolve_external(
        db,
        PollenParentInput(
            kind=PollenKind.EXTERNAL, external_parent=ExternalParentWrite(name="Fresh")
        ),
        actor_id,
    )
    assert created2.name == "Fresh"

    # List and responses (empty and populated)
    assert service.external_parent_responses(db, []) == []
    assert service._escape("a%b_c\\d") == "a\\%b\\_c\\\\d"
    parent_row = ExternalParent(
        id=uuid7(),
        name="Clone Z",
        botanical_identity_id=ident_id,
        notes="n",
        created_at=now,
        updated_at=now,
    )
    ident_model = BotanicalIdentity(
        id=ident_id, scientific_name="Hoya carnosa", created_at=now, updated_at=now
    )
    db.execute.return_value.tuples.return_value.all.return_value = [(parent_row.id, 3)]
    db.scalars.side_effect = [[parent_row], [ident_model]]
    listed = service.list_external_parents(db, query="Clone", limit=10)
    assert len(listed) == 1
    assert listed[0].used_by_crosses == 3
    assert listed[0].botanical_identity is not None
    assert listed[0].botanical_identity.display_label == "Hoya carnosa"


def test_cross_service_crud_guards_and_refresh(monkeypatch: pytest.MonkeyPatch) -> None:
    db = MagicMock()
    seed_id = uuid7()
    pollen_id = uuid7()
    group_id = uuid7()
    actor_id = uuid7()
    active_plant = Plant(id=seed_id, lifecycle="active")
    pollen_plant = Plant(id=pollen_id, lifecycle="active")
    reversed_plant = Plant(id=uuid7(), lifecycle="reversed")

    # _locked_parent not found and historical
    db.scalar.return_value = None
    with pytest.raises(service.CrossNotFoundError, match="plant_not_found"):
        service._locked_parent(db, "plant", seed_id)
    db.scalar.return_value = reversed_plant
    with pytest.raises(service.CrossConflictError, match="parent_is_historical"):
        service._locked_parent(db, "plant", reversed_plant.id)

    # Self cross by record refused
    with pytest.raises(service.CrossConflictError, match="self_cross_by_record"):
        service._pollen_values(
            db,
            PollenParentInput(kind=PollenKind.PLANT, id=seed_id),
            ParentReference(kind="plant", id=seed_id),
            actor_id,
        )

    # Code taken
    db.scalar.return_value = uuid7()
    with pytest.raises(service.CrossConflictError, match="cross_code_taken"):
        service._code_taken(db, "2026-01", exclude=uuid7())
    service._code_taken(db, None)

    # create_cross happy path
    db.scalar.side_effect = [active_plant, None, pollen_plant]
    created = service.create_cross(
        db,
        CrossCreate(
            seed_parent=ParentReference(kind="plant", id=seed_id),
            pollen=PollenParentInput(kind=PollenKind.PLANT, id=pollen_id),
            occurred_on=_date(),
            code="2026-01",
        ),
        actor_user_id=actor_id,
    )
    assert service.seed_key(created) == ("plant", seed_id)
    assert service.pollen_key(created) == ("plant", pollen_id)
    group_cross = _cross_model(
        seed_plant_group_id=group_id, pollen_kind="plant_group", pollen_plant_group_id=uuid7()
    )
    assert service.seed_key(group_cross) == ("plant_group", group_id)
    assert service.pollen_key(group_cross) == ("plant_group", group_cross.pollen_plant_group_id)
    open_cross = _cross_model(seed_plant_id=seed_id, pollen_kind="open")
    assert service.pollen_key(open_cross) is None

    # update_cross: stale, seed parent locked, status locked, happy path with cycle check
    monkeypatch.setattr(service, "lock_lineage_writes", lambda _db: None)
    validated: list[tuple[LineageKey, LineageKey]] = []
    monkeypatch.setattr(
        service,
        "validate_source_assignment",
        lambda _db, child, parent: validated.append((child, parent)),
    )
    cross = _cross_model(
        seed_plant_id=seed_id, pollen_kind="open", status=CrossStatus.HARVESTED.value
    )
    lot = SeedLot(id=uuid7(), lifecycle="active", cross_id=cross.id)

    db.scalar.side_effect = None
    db.scalar.return_value = None
    with pytest.raises(service.CrossNotFoundError, match="cross_not_found"):
        service.locked_cross(db, cross.id)

    db.scalar.return_value = cross
    with pytest.raises(service.CrossConflictError, match="stale_cross"):
        service.update_cross(
            db,
            cross.id,
            CrossUpdate(
                seed_parent=ParentReference(kind="plant", id=seed_id),
                pollen=PollenParentInput(kind=PollenKind.OPEN),
                occurred_on=_date(),
                expected_updated_at=datetime(2025, 1, 1, tzinfo=UTC),
            ),
        )

    db.scalars.return_value = [lot]
    with pytest.raises(service.CrossConflictError, match="cross_has_seed_lots"):
        service.update_cross(
            db,
            cross.id,
            CrossUpdate(
                seed_parent=ParentReference(kind="plant", id=pollen_id),
                pollen=PollenParentInput(kind=PollenKind.OPEN),
                occurred_on=_date(),
            ),
        )

    db.scalar.side_effect = [cross, None]
    with pytest.raises(service.CrossConflictError, match="cross_has_seed_lots"):
        service.update_cross(
            db,
            cross.id,
            CrossUpdate(
                seed_parent=ParentReference(kind="plant", id=seed_id),
                pollen=PollenParentInput(kind=PollenKind.OPEN),
                occurred_on=_date(),
                status="set",
            ),
        )

    # Updating pollen on a cross with a linked lot triggers cycle validation
    db.scalar.side_effect = [cross, None, pollen_plant]
    updated = service.update_cross(
        db,
        cross.id,
        CrossUpdate(
            seed_parent=ParentReference(kind="plant", id=seed_id),
            pollen=PollenParentInput(kind=PollenKind.PLANT, id=pollen_id),
            occurred_on=_date(),
            code="2026-02",
        ),
    )
    assert updated.code == "2026-02"
    assert validated == [(("seed_lot", lot.id), ("plant", pollen_id))]

    # Updating seed parent and status when no lots exist
    db.scalars.return_value = []
    other_group = PlantGroup(id=group_id, lifecycle="active")
    db.scalar.side_effect = [cross, other_group, None]
    updated2 = service.update_cross(
        db,
        cross.id,
        CrossUpdate(
            seed_parent=ParentReference(kind="plant_group", id=group_id),
            pollen=PollenParentInput(kind=PollenKind.SELF),
            occurred_on=_date(),
            status="set",
        ),
    )
    assert updated2.seed_plant_group_id == group_id
    assert updated2.status == "set"

    # delete_cross: in use vs allowed
    db.scalar.side_effect = [cross, True]
    with pytest.raises(service.CrossConflictError, match="cross_in_use"):
        service.delete_cross(db, cross.id)
    db.scalar.side_effect = [cross, False]
    service.delete_cross(db, cross.id)
    db.delete.assert_called_with(cross)

    # refresh_status: live -> harvested, none live -> set
    cross.status = CrossStatus.SET.value
    db.scalar.side_effect = [cross, True]
    assert service.refresh_status(db, cross.id).status == CrossStatus.HARVESTED.value
    db.scalar.side_effect = [cross, False]
    assert service.refresh_status(db, cross.id).status == CrossStatus.SET.value

    # validate_seed_lot_cross
    cross = _cross_model(
        seed_plant_id=seed_id, pollen_kind="plant", pollen_plant_id=pollen_id, status="set"
    )
    db.scalar.side_effect = None
    db.scalar.return_value = cross
    with pytest.raises(service.CrossConflictError, match="cross_seed_parent_mismatch"):
        service.validate_seed_lot_cross(
            db,
            seed_lot_id=lot.id,
            cross_id=cross.id,
            producer_plant_id=pollen_id,
            producer_plant_group_id=None,
        )
    cross.status = CrossStatus.FAILED.value
    with pytest.raises(service.CrossConflictError, match="cross_failed"):
        service.validate_seed_lot_cross(
            db,
            seed_lot_id=lot.id,
            cross_id=cross.id,
            producer_plant_id=seed_id,
            producer_plant_group_id=None,
        )
    cross.status = CrossStatus.SET.value
    validated.clear()
    service.validate_seed_lot_cross(
        db,
        seed_lot_id=lot.id,
        cross_id=cross.id,
        producer_plant_id=seed_id,
        producer_plant_group_id=None,
    )
    assert validated == [(("seed_lot", lot.id), ("plant", pollen_id))]


def test_list_crosses_and_responses(monkeypatch: pytest.MonkeyPatch) -> None:
    db = MagicMock()
    assert service.responses(db, []) == []

    seed_id = uuid7()
    pollen_id = uuid7()
    lot_id = uuid7()
    cross = _cross_model(seed_plant_id=seed_id, pollen_kind="plant", pollen_plant_id=pollen_id)
    seed_node = _plant_node(seed_id, "Mother")
    pollen_node = _plant_node(pollen_id, "Father")
    lot_node = _lot_node(lot_id, "Lot 1")

    db.execute.side_effect = [
        MagicMock(scalar_one=MagicMock(return_value=1)),
        MagicMock(tuples=MagicMock(return_value=[(lot_id, cross.id)])),
    ]
    db.scalars.return_value = [cross]
    monkeypatch.setattr(
        service,
        "_summaries",
        lambda _db, _keys: {
            ("plant", seed_id): (seed_node, None),
            ("plant", pollen_id): (pollen_node, None),
            ("seed_lot", lot_id): (lot_node, None),
        },
    )
    monkeypatch.setattr(
        service,
        "cross_evidence",
        lambda _db, _crosses, summaries=None: {
            cross.id: CrossEvidence(
                id=cross.id,
                code=cross.code,
                pollen_kind="plant",
                occurred_on=_date(),
                status="pollinated",
                pollen_parent=pollen_node,
                external_parent=None,
            )
        },
    )

    page = service.list_crosses(
        db,
        seed_plant_id=seed_id,
        seed_plant_group_id=uuid7(),
        parent_plant_id=seed_id,
        parent_plant_group_id=uuid7(),
        statuses=["pollinated"],
        offset=0,
        limit=25,
    )
    assert page.total == 1
    assert len(page.items) == 1
    assert page.items[0].seed_parent.id == seed_id
    assert page.items[0].seed_lots[0].id == lot_id


def test_crosses_api_handlers_and_error_mapping(monkeypatch: pytest.MonkeyPatch) -> None:
    db = MagicMock()
    actor = _actor()
    now = _now()
    seed_id = uuid7()
    cross = _cross_model(seed_plant_id=seed_id, pollen_kind="open")
    cross_resp = CrossResponse(
        id=cross.id,
        code=cross.code,
        seed_parent=_plant_node(seed_id),
        pollen_kind=PollenKind.OPEN,
        pollen_parent=None,
        external_parent=None,
        occurred_on=_date(),
        status="pollinated",
        notes=None,
        seed_lots=[],
        created_at=now,
        updated_at=now,
    )
    ext = ExternalParent(id=uuid7(), name="Ext", created_at=now, updated_at=now)
    ext_resp = ExternalParentResponse(
        id=ext.id,
        name=ext.name,
        botanical_identity=None,
        notes=None,
        used_by_crosses=0,
        created_at=now,
        updated_at=now,
    )

    assert api.failure(db, service.CrossNotFoundError("nf", "missing")).status_code == 404
    assert api.failure(db, service.CrossConflictError("cf", "conflict")).status_code == 409
    assert api.failure(db, LineageCycleError()).status_code == 409
    assert api.failure(db, OperationalError("stmt", {}, Exception("lock"))).status_code == 409

    monkeypatch.setattr(
        service, "list_crosses", lambda *_a, **_k: CrossList(total=0, offset=0, limit=25, items=[])
    )
    assert api.list_all(actor, db).total == 0

    monkeypatch.setattr(service, "create_cross", lambda *_a, **_k: cross)
    monkeypatch.setattr(service, "responses", lambda *_a, **_k: [cross_resp])
    payload = CrossCreate(
        seed_parent=ParentReference(kind="plant", id=seed_id),
        pollen=PollenParentInput(kind=PollenKind.OPEN),
        occurred_on=_date(),
    )
    assert api.create(payload, db, actor).id == cross.id

    monkeypatch.setattr(
        service,
        "create_cross",
        MagicMock(side_effect=service.CrossConflictError("dup", "dup")),
    )
    with pytest.raises(HTTPException) as exc:
        api.create(payload, db, actor)
    assert exc.value.status_code == 409

    db.get.return_value = None
    with pytest.raises(HTTPException) as exc:
        api.read(cross.id, actor, db)
    assert exc.value.status_code == 404
    db.get.return_value = cross
    assert api.read(cross.id, actor, db).id == cross.id

    upd = CrossUpdate(
        seed_parent=ParentReference(kind="plant", id=seed_id),
        pollen=PollenParentInput(kind=PollenKind.OPEN),
        occurred_on=_date(),
    )
    monkeypatch.setattr(service, "update_cross", lambda *_a, **_k: cross)
    assert api.update(cross.id, upd, db, actor).id == cross.id
    monkeypatch.setattr(
        service,
        "update_cross",
        MagicMock(side_effect=service.CrossNotFoundError("nf", "missing")),
    )
    with pytest.raises(HTTPException) as exc:
        api.update(cross.id, upd, db, actor)
    assert exc.value.status_code == 404

    monkeypatch.setattr(service, "delete_cross", lambda *_a, **_k: None)
    assert api.delete(cross.id, db, actor).status_code == 204
    monkeypatch.setattr(
        service,
        "delete_cross",
        MagicMock(side_effect=service.CrossConflictError("in_use", "in use")),
    )
    with pytest.raises(HTTPException) as exc:
        api.delete(cross.id, db, actor)
    assert exc.value.status_code == 409

    # External parent endpoints
    monkeypatch.setattr(service, "list_external_parents", lambda *_a, **_k: [ext_resp])
    assert len(api.list_external(actor, db)) == 1
    monkeypatch.setattr(service, "create_external_parent", lambda *_a, **_k: ext)
    monkeypatch.setattr(service, "external_parent_responses", lambda *_a, **_k: [ext_resp])
    assert api.create_external(ExternalParentWrite(name="Ext"), db, actor).id == ext.id
    monkeypatch.setattr(
        service,
        "create_external_parent",
        MagicMock(side_effect=service.CrossConflictError("taken", "taken")),
    )
    with pytest.raises(HTTPException) as exc:
        api.create_external(ExternalParentWrite(name="Ext"), db, actor)
    assert exc.value.status_code == 409

    db.get.return_value = None
    with pytest.raises(HTTPException) as exc:
        api.read_external(ext.id, actor, db)
    assert exc.value.status_code == 404
    db.get.return_value = ext
    assert api.read_external(ext.id, actor, db).id == ext.id

    monkeypatch.setattr(service, "update_external_parent", lambda *_a, **_k: ext)
    assert api.update_external(ext.id, ExternalParentWrite(name="Ext"), db, actor).id == ext.id
    monkeypatch.setattr(
        service,
        "update_external_parent",
        MagicMock(side_effect=service.CrossConflictError("taken", "taken")),
    )
    with pytest.raises(HTTPException) as exc:
        api.update_external(ext.id, ExternalParentWrite(name="Ext"), db, actor)
    assert exc.value.status_code == 409

    # Pedigree router handler
    plant_pedigree_route = next(
        r for r in api.pedigree_routers[0].routes if getattr(r, "name", "") == "read_pedigree"
    )
    endpoint = plant_pedigree_route.endpoint  # type: ignore[attr-defined]
    monkeypatch.setattr(api, "exists", lambda _db, _key: False)
    with pytest.raises(HTTPException) as exc:
        endpoint(seed_id, actor, db, 4)
    assert exc.value.status_code == 404
    monkeypatch.setattr(api, "exists", lambda _db, _key: True)
    monkeypatch.setattr(api, "build_pedigree", lambda _db, _key, generations=4: "ok")
    assert endpoint(seed_id, actor, db, 4) == "ok"


def test_pedigree_builder_and_query(monkeypatch: pytest.MonkeyPatch) -> None:
    offspring_id = uuid7()
    group_id = uuid7()
    sowing_id = uuid7()
    lot_id = uuid7()
    mother_id = uuid7()
    father_id = uuid7()
    attempt_id = uuid7()
    veg_id = uuid7()
    grand_sowing_id = uuid7()
    grand_lot_id = uuid7()
    grandparent_id = uuid7()
    ext_id = uuid7()

    offspring_key: LineageKey = ("plant", offspring_id)
    group_key: LineageKey = ("plant_group", group_id)
    sowing_key: LineageKey = ("sowing", sowing_id)
    lot_key: LineageKey = ("seed_lot", lot_id)
    mother_key: LineageKey = ("plant", mother_id)
    father_key: LineageKey = ("plant", father_id)
    attempt_key: LineageKey = ("propagation_attempt", attempt_id)
    veg_key: LineageKey = ("vegetative_lot", veg_id)
    grand_sowing_key: LineageKey = ("sowing", grand_sowing_id)
    grand_lot_key: LineageKey = ("seed_lot", grand_lot_id)
    grandparent_key: LineageKey = ("plant", grandparent_id)

    parents: dict[LineageKey, list[tuple[LineageKey, EdgeRole | None]]] = {
        offspring_key: [(group_key, None)],
        group_key: [(sowing_key, None)],
        sowing_key: [(lot_key, None)],
        lot_key: [(mother_key, "seed"), (father_key, "pollen")],
        mother_key: [(attempt_key, None)],
        attempt_key: [(veg_key, None)],
        veg_key: [],  # acquired vegetative lot
        father_key: [(grand_sowing_key, None)],
        grand_sowing_key: [(grand_lot_key, None)],
        grand_lot_key: [(grandparent_key, "seed")],  # external pollen leaf
    }
    summaries: dict[LineageKey, tuple[LineageNode, Origin]] = {
        offspring_key: (_plant_node(offspring_id, "Offspring"), None),
        group_key: (_group_node(group_id, "Group"), None),
        sowing_key: (_sowing_node(sowing_id, "Sowing"), None),
        lot_key: (_lot_node(lot_id, "Lot F1"), None),
        mother_key: (_plant_node(mother_id, "Mother"), None),
        father_key: (_plant_node(father_id, "Father"), None),
        attempt_key: (_sowing_node(attempt_id, "Attempt"), None),
        veg_key: (_veg_node(veg_id, "Cuttings"), "purchased"),
        grand_sowing_key: (_sowing_node(grand_sowing_id, "Grand Sowing"), None),
        grand_lot_key: (_lot_node(grand_lot_id, "Grand Lot"), "purchased"),
        grandparent_key: (_plant_node(grandparent_id, "Grandparent"), "purchased"),
    }
    crosses: dict[UUID, CrossEvidence] = {
        grand_lot_id: CrossEvidence(
            id=uuid7(),
            code="C-EXT",
            pollen_kind="external",
            occurred_on=_date(),
            status="harvested",
            pollen_parent=None,
            external_parent=ExternalParentSummary(
                id=ext_id, name="Hoya 'Splash'", botanical_identity=None
            ),
        )
    }

    # generations=2 covers group, sowing, seed+pollen, acquired clone, external leaf, direct origin
    builder = pedigree_module._Builder(parents, summaries, crosses, generations=2)
    builder.member(offspring_key, 0)
    roles = [link.role for link in builder.links]
    assert "group" in roles
    assert "seed" in roles
    assert "pollen" in roles
    assert "clone" in roles
    assert "origin" in roles
    assert any(link.leaf and link.leaf.kind == "external" for link in builder.links)
    assert not builder.truncated

    # Test truncation at generations=1 (grand_lot exceeds limit)
    builder_trunc = pedigree_module._Builder(parents, summaries, crosses, generations=1)
    builder_trunc.member(offspring_key, 0)
    assert builder_trunc.truncated

    # Test seed_lot subject directly with acquired seed + not_recorded pollen and clone with mother
    direct_lot_id = uuid7()
    direct_lot_key: LineageKey = ("seed_lot", direct_lot_id)
    mother_clone_id = uuid7()
    mother_clone_key: LineageKey = ("plant", mother_clone_id)
    clone_parents: dict[LineageKey, list[tuple[LineageKey, EdgeRole | None]]] = {
        direct_lot_key: [],
        mother_key: [(attempt_key, None)],
        attempt_key: [(veg_key, None)],
        veg_key: [(mother_clone_key, None)],
    }
    clone_summaries = {
        **summaries,
        direct_lot_key: (_lot_node(direct_lot_id, "Bought Lot"), "purchased"),
        mother_clone_key: (_plant_node(mother_clone_id, "Mother Clone"), "purchased"),
    }
    b2 = pedigree_module._Builder(clone_parents, clone_summaries, {}, generations=2)
    b2.member(direct_lot_key, 0)
    assert any(link.leaf and link.leaf.kind == "acquired" for link in b2.links)
    assert any(link.leaf and link.leaf.kind == "not_recorded" for link in b2.links)
    b3 = pedigree_module._Builder(clone_parents, clone_summaries, {}, generations=2)
    b3.member(mother_key, 0)
    assert any(
        link.role == "clone" and link.parent == f"plant:{mother_clone_id}" for link in b3.links
    )

    # Full pedigree() function with mocked session
    db = MagicMock()
    cross_obj = _cross_model(seed_plant_id=mother_id, pollen_kind="open")
    db.execute.side_effect = [
        MagicMock(
            mappings=MagicMock(
                return_value=[
                    {
                        "from_kind": "seed_lot",
                        "from_id": lot_id,
                        "kind": "plant",
                        "id": mother_id,
                        "role": "seed",
                    }
                ]
            )
        ),
        [(lot_id, cross_obj)],
    ]
    monkeypatch.setattr(
        pedigree_module,
        "_summaries",
        lambda _db, _keys: {
            lot_key: (_lot_node(lot_id, "Lot F1"), None),
            mother_key: (_plant_node(mother_id, "Mother"), "purchased"),
        },
    )
    monkeypatch.setattr(
        pedigree_module,
        "cross_evidence",
        lambda _db, _crosses, summaries=None: {
            cross_obj.id: CrossEvidence(
                id=cross_obj.id,
                code="2026-01",
                pollen_kind="open",
                occurred_on=_date(),
                status="harvested",
                pollen_parent=None,
                external_parent=None,
            )
        },
    )
    response = pedigree_module.pedigree(db, lot_key, generations=10)
    assert response.generations == pedigree_module.MAX_GENERATIONS
    assert response.subject == f"seed_lot:{lot_id}"
    assert any(link.leaf and link.leaf.kind == "open" for link in response.links)
