"""Real mixed-source projection, global pagination, corrections and query bounds."""

from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, cast

import pytest
from sqlalchemy import Connection, event, select, text
from sqlalchemy.orm import Session

from florabase.cuttings.model import PropagationAttempt, RootingObservation, VegetativeLot
from florabase.events.model import Event
from florabase.events.schemas import EventCreate, EventUpdate, TransferCreate
from florabase.events.service import create_event, delete_event, transfer_target, update_event
from florabase.geographic_places.model import GeographicPlace
from florabase.harvests import conversion_service as conversions
from florabase.harvests import inventory_service as stock
from florabase.harvests.inventory_schemas import DispositionCreate
from florabase.harvests.model import Harvest
from florabase.harvests.service import write_harvest
from florabase.history.schemas import HistoryCategory as Category
from florabase.history.schemas import HistoryEntryType as EntryType
from florabase.history.schemas import HistoryScope as Scope
from florabase.history.schemas import HistorySubjectKind as Subject
from florabase.history.service import attach_photos, history_statement, list_history
from florabase.locations.model import Location
from florabase.plants.model import Plant
from florabase.plants.schemas import PlantExtractionCreate
from florabase.plants.service import extract_plant, reintegrate_plant
from florabase.propagation.reversal import reverse
from florabase.propagation.schemas import (
    PlantFromSowingCreate,
    PlantGroupFromSowingCreate,
    SeedLotSowingTransitionCreate,
)
from florabase.propagation.service import (
    create_plant_from_sowing,
    create_plant_group_from_sowing,
    create_sowing_from_seed_lot,
)
from florabase.provenance_sites.model import ProvenanceSite
from florabase.reversals.model import OperationReceipt
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import GerminationObservation, Sowing
from florabase.suppliers.model import Supplier

from .test_harvest_inventory import q, setup
from .test_harvest_seed_conversion import payload as conversion_payload
from .test_harvests import data, fixtures
from .test_search import _api_get
from .test_supplier_api import authenticated_browser as authenticated_browser
from .test_supplier_api import request

pytestmark = pytest.mark.integration
STAMP = datetime(2026, 10, 7, 12, tzinfo=UTC)


@pytest.fixture
def db(database_connection: Connection) -> Iterator[Session]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        yield session


def propagation(db: Session) -> tuple[SeedLot, Sowing, Plant]:
    _, _, identity = fixtures(db)
    lot = SeedLot(botanical_identity_id=identity.id, label="Source seeds")
    db.add(lot)
    db.flush()
    sowing, _ = create_sowing_from_seed_lot(
        db,
        lot.id,
        SeedLotSowingTransitionCreate.model_validate(
            {
                "sowing": {"label": "Tray", "sowing_date": {"precision": "year", "year": 2020}},
                "source_adjustment": {"mode": "none"},
            }
        ),
    )
    plant, _ = create_plant_from_sowing(
        db,
        sowing.id,
        PlantFromSowingCreate(botanical_identity_id=identity.id, label="Result plant"),
        "completed",
    )
    create_plant_group_from_sowing(
        db,
        sowing.id,
        PlantGroupFromSowingCreate(botanical_identity_id=identity.id, label="Result group"),
        "completed",
    )
    return lot, sowing, plant


def test_event_kinds_receipt_dedup_and_corrections(db: Session) -> None:
    plant, _, _ = fixtures(db)
    ordinary = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {"kind": "observation", "occurred_on": {"precision": "year", "year": 2024}}
        ),
    )
    movement = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {"kind": "movement", "destination_location_id": plant.location_id}
        ),
    )
    death = create_event(db, "plant", plant.id, EventCreate(kind="death"))
    plant.lifecycle = "active"
    db.flush()
    transfer, _ = transfer_target(db, "plant", plant.id, TransferCreate(recipient="Friend"))
    db.flush()
    rows = list_history(db).items
    assert len(rows) == 4
    assert {row.source_kind for row in rows} == {"event"}
    move = next(row for row in rows if row.source_id == movement.id)
    assert move.date_basis == "recorded"
    assert move.occurred_on is None
    assert move.related[0].kind == "location"
    assert move.related[0].id == plant.location_id
    assert next(row for row in rows if row.source_id == death.id).subtype == "death"
    assert next(row for row in rows if row.source_id == transfer.id).context == "Recipient: Friend"
    before = next(row for row in rows if row.source_id == ordinary.id)
    update_event(
        db,
        ordinary,
        EventUpdate.model_validate(
            {"kind": "flowering", "occurred_on": {"precision": "month", "year": 2025, "month": 7}}
        ),
    )
    db.flush()
    after = next(row for row in list_history(db).items if row.source_id == ordinary.id)
    assert after.key == before.key
    assert after.title == "Flowering"
    assert after.occurred_on
    assert after.occurred_on.precision == "month"
    assert after.occurred_on.day is None
    delete_event(db, ordinary)
    db.flush()
    assert before.key not in {row.key for row in list_history(db).items}


def test_harvest_is_one_fact_with_multiple_items_and_correction(db: Session) -> None:
    plant, _, _ = fixtures(db)
    harvest = write_harvest(
        db,
        data(
            plant,
            label="Collected",
            occurred_on={"precision": "year", "year": 2024},
            items=[{"material_kind": "seed"}, {"material_kind": "leaf"}],
        ),
    )
    before = list_history(db)
    assert before.total == 1
    assert before.items[0].source_kind == "harvest"
    assert before.items[0].context == "2 material lines"
    assert before.items[0].source_id == harvest.id
    assert before.items[0].related[0].id == plant.id
    write_harvest(
        db,
        data(
            plant,
            label="Corrected",
            occurred_on={"precision": "month", "year": 2025, "month": 9},
            items=[{"material_kind": "seed"}],
        ),
        harvest.id,
    )
    after = list_history(db)
    assert after.total == 1
    assert after.items[0].key == before.items[0].key
    assert after.items[0].primary.label == "Corrected"
    assert after.items[0].occurred_on
    assert after.items[0].occurred_on.month == 9


def test_extraction_and_reintegration_keep_event_facts_and_current_display_labels(
    db: Session,
) -> None:
    _, group, identity = fixtures(db)
    group.lifecycle = "active"
    group.quantity_value = 3
    group.quantity_is_approximate = False
    db.flush()
    plant, _, extraction = extract_plant(db, group.id, PlantExtractionCreate())
    db.flush()
    before = list_history(db).items
    assert len(before) == 1
    row = before[0]
    assert row.source_id == extraction.id
    assert row.primary.kind == "plant_group"
    assert row.primary.id == group.id
    assert row.related[0].id == plant.id
    assert row.related[0].label == identity.common_name
    assert row.date_basis == "recorded"
    _, _, reintegration, _ = reintegrate_plant(db, plant.id, confirm_retained_observations=False)
    db.flush()
    after = list_history(db).items
    assert len(after) == 2
    assert {entry.source_kind for entry in after} == {"event"}
    assert next(entry for entry in after if entry.key == row.key).status == "reversed"
    assert (
        next(entry for entry in after if entry.source_id == reintegration.id).subtype
        == "reintegration"
    )


def test_propagation_germination_reversal_status_without_fake_time(db: Session) -> None:
    lot, sowing, _plant = propagation(db)
    db.add(
        GerminationObservation(
            sowing_id=sowing.id, observed_on=date(2026, 9, 8), newly_germinated_count=3
        )
    )
    db.flush()
    rows = list_history(db).items
    assert len(rows) == 4
    receipts = [row for row in rows if row.category == "propagation"]
    assert {row.subtype for row in receipts} == {
        "seed_lot_to_sowing",
        "sowing_to_plant",
        "sowing_to_plant_group",
    }
    assert all(row.date_basis == "recorded" and row.occurred_on is None for row in receipts)
    sowing_row = next(row for row in receipts if row.primary.id == sowing.id)
    assert sowing_row.related[0].id == lot.id
    germ = next(row for row in rows if row.category == "germination")
    assert germ.primary.id == sowing.id
    assert germ.context == "3 newly germinated"
    assert germ.occurred_on
    assert germ.occurred_on.model_dump() == {
        "precision": "day",
        "year": 2026,
        "month": 9,
        "day": 8,
    }
    group = db.scalar(
        select(OperationReceipt).where(OperationReceipt.kind == "sowing_to_plant_group")
    )
    assert group is not None
    assert group.plant_group_id is not None
    reverse(db, "plant_group", group.plant_group_id, confirm=False)
    db.flush()
    after = list_history(db).items
    assert len(after) == 4
    assert next(row for row in after if row.primary.id == group.plant_group_id).status == "reversed"
    assert {row.key for row in after} == {row.key for row in rows}


@pytest.mark.parametrize("mode", ["partial", "use_all"])
@pytest.mark.parametrize("dated", [False, True])
def test_dispositions_conversion_and_real_reversal(db: Session, mode: str, dated: bool) -> None:
    inventory, _ = setup(db)
    d = stock.record_disposition(
        db,
        inventory.id,
        DispositionCreate.model_validate(
            {
                "kind": "gifted",
                "mode": mode,
                **({"quantity": q("2").model_dump()} if mode == "partial" else {}),
                **(
                    {"occurred_on": {"precision": "month", "year": 2024, "month": 6}}
                    if dated
                    else {}
                ),
            }
        ),
    )
    db.flush()
    row = next(row for row in list_history(db).items if row.source_kind == "disposition")
    assert row.source_id == d.id
    assert row.primary.id == inventory.id
    assert row.primary.harvest_id == inventory.harvest_id
    assert row.date_basis == ("occurred" if dated else "recorded")
    assert ("Use all" if mode == "use_all" else "Partial use") in row.context
    if mode == "use_all":
        return
    conversion = conversions.create(db, inventory.id, conversion_payload())
    db.flush()
    before = list_history(db)
    assert before.total == 3  # Harvest, gift, conversion; owned disposition suppressed
    applied = next(row for row in before.items if row.source_kind == "conversion")
    assert applied.key == f"conversion:{conversion.id}:applied"
    assert applied.primary.id == conversion.seed_lot_id
    assert applied.date_basis == "recorded"
    assert applied.related[0].id == inventory.id
    conversions.reverse(db, conversion.id)
    db.flush()
    after = list_history(db)
    assert after.total == 4
    entries = [row for row in after.items if row.source_kind == "conversion"]
    assert len(entries) == 2
    assert all(row.status == "reversed" for row in entries)
    reversal = next(row for row in entries if row.subtype == "reversed")
    assert reversal.occurred_at == conversion.reversed_at
    assert reversal.date_basis == "occurred"
    assert reversal.recorded_at == conversion.created_at


def test_current_fields_and_updated_at_do_not_fabricate_history(db: Session) -> None:
    inventory, _ = setup(db)
    lot, sowing, plant = propagation(db)
    before = list_history(db).model_dump()
    supplier = Supplier(name="Current supplier", kind="other")
    site = ProvenanceSite(name="Current site")
    db.add_all([supplier, site])
    db.flush()
    lot.supplier_id = supplier.id
    lot.material_provenance_place_id = db.scalar(
        select(GeographicPlace.id).where(GeographicPlace.place_kind == "country").limit(1)
    )
    lot.provenance_site_id = site.id
    # Mutations of current state have no durable operation fact of their own.
    lot.lifecycle = "discarded"
    sowing.lifecycle = "completed"
    plant.location_id = None
    inventory.quantity_value = Decimal(9)
    for record in (lot, sowing, plant, inventory):
        record.updated_at = STAMP + timedelta(days=100)
    db.flush()
    assert list_history(db).model_dump() == before
    assert not {
        "updated_at",
        "supplier_id",
        "material_provenance_place_id",
        "provenance_site_id",
    } & set(history_statement().selected_columns.keys())


def test_global_mixed_pages_partial_dates_ties_filters_and_query_bound(db: Session) -> None:
    inventory, _ = setup(db)
    _lot, sowing, plant = propagation(db)
    db.add(
        GerminationObservation(
            sowing_id=sowing.id, observed_on=date(2026, 10, 7), newly_germinated_count=1
        )
    )
    stock.record_disposition(
        db, inventory.id, DispositionCreate(kind="consumed", mode="partial", quantity=q("1"))
    )
    conversions.create(db, inventory.id, conversion_payload())
    events = [
        Event(
            plant_id=plant.id,
            kind="observation",
            created_at=STAMP,
            occurred_on_precision=precision,
            occurred_on_year=2026 if precision else None,
            occurred_on_month=10 if precision in {"month", "day"} else None,
            occurred_on_day=7 if precision == "day" else None,
        )
        for precision in ("year", "month", "day", None)
    ]
    db.add_all(events)
    db.flush()
    # Control mutable facts' recording dates. Immutable receipts retain their real timestamps.
    for model in (Event, Harvest, GerminationObservation):
        for record in db.scalars(select(model)):
            cast(Any, record).created_at = STAMP
    db.flush()
    complete = list_history(db, limit=100)
    assert complete.total == 11
    keys = [item.key for item in complete.items]
    assert len(keys) == len(set(keys))
    pages = [list_history(db, offset=i, limit=3) for i in (0, 3, 6, 9)]
    assert all(page.total == 11 for page in pages)
    assert [item.key for page in pages for item in page.items] == keys
    assert list_history(db, offset=100).total == 11
    assert list_history(db, offset=100).items == []
    assert list_history(db, categories=(Category.EVENT,)).total == 4
    assert list_history(db, categories=(Category.EVENT, Category.HARVEST)).total == 5
    assert all(
        item.primary.kind == "sowing"
        for item in list_history(db, subject_kind=Subject.SOWING).items
    )
    assert list_history(db, year=1900).total == 0
    expected_year = {
        item.key
        for item in complete.items
        if (item.occurred_on.year if item.occurred_on else item.recorded_at.year) == 2026
    }
    assert {item.key for item in list_history(db, year=2026, limit=100).items} == expected_year
    partials = [next(item for item in complete.items if item.source_id == e.id) for e in events]
    assert [p.occurred_on.precision if p.occurred_on else None for p in partials] == [
        "year",
        "month",
        "day",
        None,
    ]
    assert keys.index(partials[2].key) < keys.index(partials[1].key) < keys.index(partials[0].key)
    assert partials[0].occurred_on
    assert partials[0].occurred_on.month is None
    assert partials[1].occurred_on
    assert partials[1].occurred_on.day is None
    statements: list[str] = []

    def capture(
        _conn: Any, _cursor: Any, statement: str, _params: Any, _context: Any, _many: bool
    ) -> None:
        statements.append(statement)

    event.listen(db.bind, "before_cursor_execute", capture)
    try:
        for options in ({}, {"categories": (Category.EVENT,)}, {"offset": 3}, {"limit": 100}):
            statements.clear()
            list_history(db, **options)
            assert len(statements) == 1
    finally:
        event.remove(db.bind, "before_cursor_execute", capture)
    # Representative actual PostgreSQL plan, with no speculative index addition.
    compiled = history_statement(limit=100).compile(
        db.get_bind(), compile_kwargs={"literal_binds": True}
    )
    plan = (
        db.connection()
        .exec_driver_sql("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + str(compiled))
        .scalar_one()
    )
    assert plan[0]["Plan"]["Actual Rows"] == 11
    assert "Execution Time" in plan[0]


def test_authenticated_read_only_api_and_bounds(authenticated_browser: tuple[str, str]) -> None:
    cookie, _ = authenticated_browser
    assert request("GET", "/api/v1/history")[0] == 401
    status, body = _api_get("/api/v1/history", cookie)
    assert status == 200
    assert body["limit"] == 50
    assert body["offset"] == 0
    for query in (
        "limit=101",
        "limit=0",
        "offset=-1",
        "offset=100001",
        "category=no",
        "subject_kind=no",
        "year=0",
        "year=10000",
    ):
        assert _api_get(f"/api/v1/history?{query}", cookie)[0] == 422
    assert _api_get("/api/v1/history?category=event&category=harvest&limit=100", cookie)[0] == 200
    assert (
        _api_get(
            "/api/v1/history?category=event&category=harvest&subject_kind=plant&subject_kind=seed_lot&q=needle&year=2026",
            cookie,
        )[0]
        == 200
    )
    assert _api_get("/api/v1/history?" + "&".join(["subject_kind=plant"] * 10), cookie)[0] == 422
    assert request("POST", "/api/v1/history", headers={"cookie": cookie})[0] == 405


def test_maximum_page_tie_order_is_stable_with_one_query(db: Session) -> None:
    plant, _, _ = fixtures(db)
    db.add_all(
        [
            Event(
                plant_id=plant.id,
                kind="observation",
                created_at=STAMP,
                occurred_on_precision="day",
                occurred_on_year=2026,
                occurred_on_month=10,
                occurred_on_day=7,
            )
            for _ in range(105)
        ]
    )
    db.flush()
    queries: list[str] = []

    def capture(
        _conn: Any, _cursor: Any, statement: str, _params: Any, _context: Any, _many: bool
    ) -> None:
        queries.append(statement)

    event.listen(db.bind, "before_cursor_execute", capture)
    try:
        first = list_history(db, limit=100)
        assert len(queries) == 1
        assert len(first.items) == 100
        queries.clear()
        second = list_history(db, offset=100, limit=100)
        assert len(queries) == 1
        assert len(second.items) == 5
    finally:
        event.remove(db.bind, "before_cursor_execute", capture)
    keys = [row.key for row in first.items + second.items]
    assert keys == sorted(keys)
    assert len(set(keys)) == 105
    assert first.total == second.total == 105


def test_recorded_year_is_utc_even_when_database_timezone_differs(db: Session) -> None:
    plant, _, _ = fixtures(db)
    db.add(
        Event(
            plant_id=plant.id,
            kind="observation",
            created_at=datetime(2026, 12, 31, 23, 30, tzinfo=UTC),
        )
    )
    db.flush()
    db.execute(text("SET LOCAL TIME ZONE 'Pacific/Auckland'"))
    assert list_history(db, year=2026).total == 1
    assert list_history(db, year=2027).total == 0


def test_schedule_completion_is_terminal_fact_with_explicit_event_and_deterministic_order(
    db: Session,
    database_connection: Connection,
) -> None:
    from florabase.collection_views.service import dashboard
    from florabase.schedule import service as schedule
    from florabase.schedule.schemas import (
        ScheduleComplete,
        ScheduleEvent,
        ScheduleTarget,
        ScheduleWrite,
    )

    plant, _, _ = fixtures(db)
    plant.lifecycle = "active"
    db.flush()

    def plan(title: str, target: ScheduleTarget | None = None) -> Any:
        return schedule.create(
            db,
            ScheduleWrite(
                activity_kind="inspect",
                title=title,
                due_on=date(2020, 1, 1),
                target=target,
            ),
        )

    plain = plan("Inspect collection")
    linked = plan("Inspect plant", ScheduleTarget(kind="plant", id=plant.id))
    cancelled = plan("Cancelled inspection")
    plan("Still intended")
    schedule.cancel(db, cancelled.id, 1)
    no_event = ScheduleComplete(expected_version=1)
    schedule.complete(db, plain.id, no_event)
    payload = ScheduleComplete(
        expected_version=1,
        event=ScheduleEvent(
            kind="observation",
            occurred_on=date(2024, 3, 9),
            notes="Leaves healthy after inspection",
        ),
    )
    schedule.complete(db, linked.id, payload)
    schedule.complete(db, plain.id, no_event)
    schedule.complete(db, linked.id, payload)
    plain.completed_at = linked.completed_at = STAMP
    db.flush()
    statements: list[str] = []

    def capture(_conn: Any, _cursor: Any, statement: str, *_args: Any) -> None:
        statements.append(statement)

    event.listen(database_connection, "before_cursor_execute", capture)
    try:
        result = list_history(db)
    finally:
        event.remove(database_connection, "before_cursor_execute", capture)
    assert len(statements) == 1
    assert result.total == 3
    completions = [row for row in result.items if row.source_kind == "scheduled_activity"]
    plain_row = next(row for row in completions if row.source_id == plain.id)
    linked_row = next(row for row in completions if row.source_id == linked.id)
    assert plain_row.occurred_at == STAMP
    assert plain_row.occurred_on is not None
    assert plain_row.occurred_on.year == 2026
    assert linked_row.occurred_at == STAMP
    assert linked_row.occurred_on is not None
    assert (
        linked_row.occurred_on.year,
        linked_row.occurred_on.month,
        linked_row.occurred_on.day,
    ) == (2024, 3, 9)
    assert all(row.primary.kind == "scheduled_activity" for row in completions)
    assert plain_row.related == []
    assert linked_row.related[0].id == plant.id
    assert "separate Journal occurrence" in linked_row.context
    occurrence = next(row for row in result.items if row.source_kind == "event")
    assert occurrence.source_id == linked.linked_event_id
    assert occurrence.occurred_on
    assert occurrence.occurred_on.year == 2024
    assert occurrence.occurred_on.day == 9
    assert list_history(db, categories=(Category.SCHEDULE,), year=2026).total == 1
    assert list_history(db, categories=(Category.SCHEDULE,), year=2024).total == 1
    assert list_history(db, categories=(Category.SCHEDULE,), year=2020).total == 0
    assert list_history(db, subject_kind=Subject.SCHEDULED_ACTIVITY, limit=1).total == 2
    assert [row.key for row in dashboard(db, date(2026, 10, 7)).overview.recent_activity] == [
        row.key for row in result.items
    ]


@pytest.mark.parametrize(
    "kind", ["plant", "plant_group", "seed_lot", "sowing", "location", "botanical_identity"]
)
def test_completion_recovers_supported_target(kind: str, db: Session) -> None:
    from florabase.locations.model import Location
    from florabase.plants.model import PlantGroup
    from florabase.schedule import service as schedule
    from florabase.schedule.schemas import ScheduleComplete, ScheduleWrite

    lot, sowing, plant = propagation(db)
    sowing.lifecycle = "active"
    db.flush()
    group = db.scalar(select(PlantGroup))
    assert group
    location = db.scalar(select(Location))
    assert location
    targets = {
        "plant": plant.id,
        "plant_group": group.id,
        "seed_lot": lot.id,
        "sowing": sowing.id,
        "location": location.id,
        "botanical_identity": plant.botanical_identity_id,
    }
    activity = schedule.create(
        db,
        ScheduleWrite.model_validate(
            {
                "activity_kind": "inspect",
                "title": "Review target",
                "due_on": "2026-10-07",
                "target": {"kind": kind, "id": targets[kind]},
            }
        ),
    )
    schedule.complete(db, activity.id, ScheduleComplete(expected_version=1))
    row = list_history(db, categories=(Category.SCHEDULE,)).items[0]
    assert row.related[0].kind == kind
    assert row.related[0].id == targets[kind]
    assert row.related[0].label


def test_history_search_filters_before_count_and_page_without_like_wildcards(db: Session) -> None:
    plant, _, _ = fixtures(db)
    plant.label = "Basil %_ specimen"
    location = db.get(Location, plant.location_id)
    assert location
    location.name = "Terrace bench"
    occurrence = create_event(
        db, "plant", plant.id, EventCreate(kind="movement", destination_location_id=location.id)
    )
    db.flush()
    for query in ("movement", "BASIL", "Terrace", "%_", "Journal"):
        page = list_history(db, q=query, limit=1)
        assert page.total == 1
        assert page.items[0].source_id == occurrence.id
    assert list_history(db, q="unrelated", limit=1).total == 0
    assert list_history(db, q="basil", categories=(Category.HARVEST,)).total == 0
    out_of_range = list_history(db, q="Terrace", offset=50)
    assert out_of_range.total == 1
    assert out_of_range.items == []


def test_search_finds_rooting_stages_and_the_parents_of_a_destination(db: Session) -> None:
    plant, _, identity = fixtures(db)
    glasshouse = Location(name="Glasshouse")
    db.add(glasshouse)
    db.flush()
    shelf = Location(name="Shelf 7", parent_id=glasshouse.id)
    db.add(shelf)
    db.flush()
    moves = [
        create_event(
            db,
            "plant",
            plant.id,
            EventCreate(kind="movement", notes="Lighter spot", destination_location_id=place.id),
        )
        for place in (glasshouse, shelf)
    ]
    lot = VegetativeLot(
        botanical_identity_id=identity.id,
        material_type="stem_cutting",
        source_kind="purchased",
    )
    db.add(lot)
    db.flush()
    attempt = PropagationAttempt(vegetative_lot_id=lot.id)
    db.add(attempt)
    db.flush()
    checks = {
        stage: RootingObservation(propagation_attempt_id=attempt.id, stage=stage)
        for stage in ("callus", "root_initials")
    }
    db.add_all(checks.values())
    db.flush()

    def ids(query: str) -> set[Any]:
        return {row.source_id for row in list_history(db, q=query, scope=Scope.DIARY).items}

    assert ids("root initials") == {checks["root_initials"].id}
    assert ids("CALLUS") == {checks["callus"].id}
    assert ids("glasshouse") == {move.id for move in moves}
    assert ids("Shelf 7") == {moves[1].id}
    assert ids("glasshouse \u2192 shelf") == {moves[1].id}
    page = list_history(db, q="glasshouse", scope=Scope.DIARY, limit=1)
    assert (page.total, len(page.items)) == (2, 1)


def test_primary_record_multiselect_combines_with_fact_search_year_and_paging(db: Session) -> None:
    _, sowing, plant = propagation(db)
    # The server dates the plant's creation. History files it under the UTC year of its receipt.
    receipt = db.scalars(
        select(OperationReceipt).where(OperationReceipt.plant_id == plant.id)
    ).one()
    year = receipt.created_at.astimezone(UTC).year
    plant.label = "Multi history needle"
    create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {
                "kind": "observation",
                "notes": "Multi history needle",
                "occurred_on": {"precision": "year", "year": year},
            }
        ),
    )
    db.flush()
    # Both subject values select a union; category/year/primary-label search still intersect it.
    page = list_history(
        db,
        categories=(Category.EVENT, Category.PROPAGATION),
        subject_kind=(Subject.PLANT, Subject.SOWING),
        q="Multi history needle",
        year=year,
        limit=1,
    )
    assert page.total == 2
    assert page.items[0].primary.id == plant.id
    assert (
        list_history(
            db,
            categories=(Category.EVENT,),
            subject_kind=(Subject.SOWING,),
            q="Multi history needle",
            year=year,
        ).total
        == 0
    )
    combined = list_history(
        db,
        categories=(Category.PROPAGATION,),
        subject_kind=(Subject.PLANT, Subject.SOWING),
        limit=1,
    )
    assert combined.total == 2
    tail = list_history(
        db,
        categories=(Category.PROPAGATION,),
        subject_kind=(Subject.PLANT, Subject.SOWING),
        limit=1,
        offset=1,
    )
    assert tail.total == 2
    assert {combined.items[0].primary.id, tail.items[0].primary.id} == {plant.id, sowing.id}


def test_diary_scope_entry_types_notes_and_photos(db: Session) -> None:
    from uuid import uuid7

    from florabase.attachments.model import Attachment
    from florabase.collection_photos.model import (
        CollectionPrimaryPhoto,
        LocalCollectionPhoto,
        MediaAsset,
    )

    plant, group, identity = fixtures(db)
    plant.lifecycle = group.lifecycle = "active"
    db.flush()

    def write(target: Any, kind: str, notes: str | None = None, **extra: Any) -> Event:
        target_kind: Any = "plant" if isinstance(target, Plant) else "plant_group"
        return create_event(
            db,
            target_kind,
            target.id,
            EventCreate.model_validate({"kind": kind, "notes": notes, **extra}),
        )

    watering = write(plant, "watering")
    observation = write(group, "observation", "First true leaves")
    silent_move = write(plant, "movement", destination_location_id=plant.location_id)
    noted_move = write(
        plant, "movement", "Too hot by the window", destination_location_id=plant.location_id
    )
    write_harvest(db, data(plant, notes="Dry pods", items=[{"material_kind": "seed"}]))
    transfer, _ = transfer_target(db, "plant", plant.id, TransferCreate(notes="For a friend"))
    db.flush()

    everything = list_history(db)
    assert everything.total == 6
    assert next(row for row in everything.items if row.source_kind == "harvest").notes == "Dry pods"

    diary = list_history(db, scope=Scope.DIARY)
    # The harvest, the transfer operation and the unannotated move are not diary entries.
    assert diary.total == 3
    assert {row.source_id for row in diary.items} == {watering.id, observation.id, noted_move.id}
    assert silent_move.id in {row.source_id for row in everything.items}
    entry = next(row for row in diary.items if row.source_id == observation.id)
    assert entry.notes == "First true leaves"
    assert entry.identity is not None
    assert entry.identity.kind == "botanical_identity"
    assert entry.identity.id == group.botanical_identity_id

    def ids(*types: EntryType, **options: Any) -> set[Any]:
        return {row.source_id for row in list_history(db, entry_types=types, **options).items}

    assert ids(EntryType.CARE) == {watering.id}
    assert ids(EntryType.CARE, EntryType.OBSERVATIONS) == {watering.id, observation.id}
    assert ids(EntryType.CULTIVATION, scope=Scope.DIARY) == {noted_move.id}
    assert ids(EntryType.STATUS) == {transfer.id}
    assert ids(q="true leaves") == {observation.id}
    assert len(ids(q=identity.scientific_name)) == 6

    links = {}
    for index, owner in enumerate(({"plant_id": plant.id}, {"event_id": noted_move.id})):
        attachment_id = uuid7()
        db.add(
            Attachment(
                id=attachment_id,
                storage_key=f"objects/{attachment_id.hex[:2]}/{attachment_id.hex}",
                original_filename="photo.jpg",
                media_type="image/jpeg",
                byte_size=100,
                sha256=f"{index:064x}",
                state="active",
            )
        )
        db.flush()
        asset = MediaAsset(kind="local", attachment_id=attachment_id, state="active")
        db.add(asset)
        db.flush()
        link = LocalCollectionPhoto(media_asset_id=asset.id, **owner)
        db.add(link)
        db.flush()
        links[index] = link
    db.add(CollectionPrimaryPhoto(plant_id=plant.id, local_collection_photo_id=links[0].id))
    db.flush()
    rows = {row.source_id: row for row in attach_photos(db, list_history(db)).items}
    own, record = rows[noted_move.id], rows[watering.id]
    assert own.photo is not None
    assert (own.photo_of, own.photo.photo_id) == ("entry", links[1].id)
    assert record.photo is not None
    assert (record.photo_of, record.photo.photo_id) == ("record", links[0].id)
    assert rows[observation.id].photo is None
    assert rows[observation.id].photo_of is None


def test_date_range_overlap_and_batch_id_exposure(db: Session) -> None:
    from uuid import uuid7

    plant, group, _ = fixtures(db)
    batch_id = uuid7()

    # Exact day inside range, with bulk care batch_id.
    in_day = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {
                "kind": "watering",
                "occurred_on": {"precision": "day", "year": 2026, "month": 6, "day": 15},
            }
        ),
        batch_id=batch_id,
    )
    in_day_group = create_event(
        db,
        "plant_group",
        group.id,
        EventCreate.model_validate(
            {
                "kind": "watering",
                "occurred_on": {"precision": "day", "year": 2026, "month": 6, "day": 15},
            }
        ),
        batch_id=batch_id,
    )
    # Month precision overlapping start and end of range.
    may_partial = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {
                "kind": "observation",
                "occurred_on": {"precision": "month", "year": 2026, "month": 5},
                "notes": "May bloom",
            }
        ),
    )
    july_partial = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {
                "kind": "observation",
                "occurred_on": {"precision": "month", "year": 2026, "month": 7},
                "notes": "July growth",
            }
        ),
    )
    # Year precision covering 2026 and 2025.
    year_2026 = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {
                "kind": "repotting",
                "occurred_on": {"precision": "year", "year": 2026},
            }
        ),
    )
    year_2025 = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {
                "kind": "repotting",
                "occurred_on": {"precision": "year", "year": 2025},
            }
        ),
    )
    # Undated event falls back to its UTC recorded day.
    undated_in = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate({"kind": "observation", "notes": "Undated inside"}),
    )
    undated_in.created_at = datetime(2026, 6, 20, 9, 0, tzinfo=UTC)
    undated_out = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate({"kind": "observation", "notes": "Undated outside"}),
    )
    undated_out.created_at = datetime(2026, 8, 1, 9, 0, tzinfo=UTC)
    # Leap year February month precision check.
    feb_leap = create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate(
            {
                "kind": "observation",
                "occurred_on": {"precision": "month", "year": 2024, "month": 2},
                "notes": "Leap Feb",
            }
        ),
    )
    db.flush()

    # batch_id is exposed on bulk-care events and None on ordinary events.
    all_rows = {row.source_id: row for row in list_history(db, scope=Scope.DIARY).items}
    assert all_rows[in_day.id].batch_id == batch_id
    assert all_rows[in_day_group.id].batch_id == batch_id
    assert all_rows[may_partial.id].batch_id is None

    # Range [2026-06-01, 2026-06-30]: excludes May and July partials, includes June day, 2026 year,
    # and undated_in (recorded 2026-06-20).
    june = list_history(
        db,
        scope=Scope.DIARY,
        occurred_from=date(2026, 6, 1),
        occurred_to=date(2026, 6, 30),
    )
    assert june.total == 4
    assert {row.source_id for row in june.items} == {
        in_day.id,
        in_day_group.id,
        year_2026.id,
        undated_in.id,
    }

    # Partial dates overlapping at BOTH ends: [2026-05-31, 2026-07-01] includes May & July partials.
    overlapping = list_history(
        db,
        scope=Scope.DIARY,
        occurred_from=date(2026, 5, 31),
        occurred_to=date(2026, 7, 1),
    )
    assert overlapping.total == 6
    assert {row.source_id for row in overlapping.items} == {
        in_day.id,
        in_day_group.id,
        may_partial.id,
        july_partial.id,
        year_2026.id,
        undated_in.id,
    }

    # Filtering happens before count and pagination.
    paged = list_history(
        db,
        scope=Scope.DIARY,
        occurred_from=date(2026, 5, 31),
        occurred_to=date(2026, 7, 1),
        offset=2,
        limit=2,
    )
    assert paged.total == 6
    assert len(paged.items) == 2

    # Leap-year February month ends on Feb 29 (not Feb 28) and excludes March 1.
    feb_29 = list_history(
        db,
        scope=Scope.DIARY,
        occurred_from=date(2024, 2, 29),
        occurred_to=date(2024, 2, 29),
    )
    assert {row.source_id for row in feb_29.items} == {feb_leap.id}
    mar_1 = list_history(
        db,
        scope=Scope.DIARY,
        occurred_from=date(2024, 3, 1),
        occurred_to=date(2024, 3, 1),
    )
    assert mar_1.total == 0

    # Year 2025 partial overlaps Dec 31, 2025 but not Jan 1, 2026.
    end_2025 = list_history(
        db,
        scope=Scope.DIARY,
        occurred_from=date(2025, 12, 31),
        occurred_to=date(2025, 12, 31),
    )
    assert {row.source_id for row in end_2025.items} == {year_2025.id}
    # Legacy year filter still works.
    only_2025 = list_history(db, scope=Scope.ALL, year=2025)
    assert {row.source_id for row in only_2025.items} == {year_2025.id}
