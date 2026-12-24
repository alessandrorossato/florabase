"""Contract and unit tests for previewed cascade deletion (RECORD-DELETE-002)."""

from __future__ import annotations

import logging
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import APIRouter, HTTPException
from sqlalchemy.orm import Session

import florabase.main  # noqa: F401 - ensure every ORM model is registered on Base.metadata
from florabase.db.base import Base
from florabase.lineage import cascade
from florabase.lineage.cascade import (
    CASCADE_REGISTRY,
    MEDIA_REFERENCES,
    PRIMARY_TABLES,
    CascadeConflictError,
    CascadeTotals,
    _delete_order,
    _Plan,
)
from florabase.lineage.deletion import MaterialNotFoundError

CASCADE_TABLES = {parent for _, _, parent in CASCADE_REGISTRY} | {
    child for child, _, _ in CASCADE_REGISTRY
}


def test_every_fk_into_a_cascade_table_is_registered() -> None:
    """Every FK into a deletable table has an action; composites ride on a registered column."""
    single: set[tuple[str, str, str]] = set()
    missing: list[tuple[str, tuple[str, ...], str]] = []
    media: set[tuple[str, str]] = set()
    for table in Base.metadata.tables.values():
        for constraint in table.foreign_key_constraints:
            parent = constraint.referred_table.name
            columns = tuple(constraint.column_keys)
            if parent in {"media_assets", "attachments"}:
                media.add((table.name, parent))
                continue
            if parent not in CASCADE_TABLES:
                continue
            if len(columns) == 1:
                assert constraint.elements[0].column.name == "id", (table.name, columns)
                single.add((table.name, columns[0], parent))
                if (table.name, columns[0], parent) not in CASCADE_REGISTRY:
                    missing.append((table.name, columns, parent))
            elif not any((table.name, column, parent) in CASCADE_REGISTRY for column in columns):
                missing.append((table.name, columns, parent))
    assert not missing, f"Register these FKs in CASCADE_REGISTRY: {missing}"
    assert not set(CASCADE_REGISTRY) - single, "Stale CASCADE_REGISTRY entries"
    assert media == set(MEDIA_REFERENCES), "Update the media refcount check for new references"
    assert set(PRIMARY_TABLES) <= CASCADE_TABLES
    # Soft references are tracked by kind + id, not by FK.
    drafts = Base.metadata.tables["field_capture_drafts"]
    idempotency = Base.metadata.tables["field_capture_idempotency"]
    assert {"completed_record_kind", "completed_record_id"} <= set(drafts.c.keys())
    assert {"record_kind", "record_id"} <= set(idempotency.c.keys())


def test_token_is_order_independent_and_covers_every_change() -> None:
    root = ("plants", uuid7())
    a, b = uuid7(), uuid7()
    first, second = _Plan(), _Plan()
    first.deleted["plants"].update({root[1], a})
    second.deleted["plants"].update({a, root[1]})
    assert first.token(root) == second.token(root)
    assert first.token(root).startswith("v1:")
    for change in ("events", "detach", "restore", "draft", "media"):
        changed = _Plan()
        changed.deleted["plants"].update({root[1], a})
        if change == "events":
            changed.deleted["events"].add(b)
        elif change == "detach":
            changed.pollen_detach[b] = "pollen_plant_id"
        elif change == "restore":
            changed.restore_inventory[b] = a
        elif change == "draft":
            changed.drafts.add(b)
        else:
            changed.orphan_assets.add(b)
        assert changed.token(root) != first.token(root), change


def _rows(edges: dict[str, tuple[Any, Any]]) -> Any:
    def execute(statement: Any) -> list[tuple[Any, Any]]:
        text = str(statement)
        return [
            edge for column, edge in edges.items() if f"SELECT {column}" in text.replace(",", "")
        ]

    return execute


def test_delete_order_puts_children_first_and_refuses_cycles() -> None:
    plant, event = uuid7(), uuid7()
    plan = _Plan()
    plan.deleted["plants"].add(plant)
    plan.deleted["events"].add(event)
    database = MagicMock()
    database.execute.side_effect = _rows({"events.id events.plant_id": (event, plant)})
    assert _delete_order(database, plan) == [("events", {event}), ("plants", {plant})]

    lot, sowing = uuid7(), uuid7()
    loop = _Plan()
    loop.deleted["plants"].add(plant)
    loop.deleted["sowings"].add(sowing)
    loop.deleted["seed_lots"].add(lot)
    database.execute.side_effect = _rows(
        {
            "plants.id plants.originating_sowing_id": (plant, sowing),
            "sowings.id sowings.seed_lot_id": (sowing, lot),
            "seed_lots.id seed_lots.producer_plant_id": (lot, plant),
        }
    )
    with pytest.raises(RuntimeError, match="cascade_delete_cycle"):
        _delete_order(database, loop)


def test_cascade_delete_refuses_cap_and_stale_tokens(monkeypatch: pytest.MonkeyPatch) -> None:
    plan = _Plan()
    root = uuid7()
    plan.deleted["seed_lots"].add(root)
    monkeypatch.setattr(cascade, "_lock_root", lambda *_args, **_kw: "seed_lots")
    monkeypatch.setattr(cascade, "_plan", lambda *_args, **_kwargs: plan)
    database = cast(Session, MagicMock())
    with pytest.raises(CascadeConflictError) as stale:
        cascade.cascade_delete(database, "seed_lot", root, "v1:other")
    assert stale.value.code == "delete_preview_stale"
    plan.deleted["plants"].update(uuid7() for _ in range(cascade.CASCADE_CAP))
    with pytest.raises(CascadeConflictError) as capped:
        cascade.cascade_delete(database, "seed_lot", root, plan.token(("seed_lots", root)))
    assert capped.value.code == "cascade_limit_exceeded"
    assert capped.value.totals is not None
    assert capped.value.totals.primary_records_deleted == cascade.CASCADE_CAP + 1


def test_cascade_response_maps_conflicts_and_cleans_media_after_commit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []
    database = MagicMock()
    database.commit.side_effect = lambda: calls.append("commit")
    asset = uuid7()
    result = cascade.CascadeDeleteResult(deleted_count=3, detached_count=1, media_files_deleted=1)
    monkeypatch.setattr(cascade, "cascade_delete", lambda *_args: (result, {asset}))
    monkeypatch.setattr(
        cascade, "cleanup_media", lambda _db, _storage, ids: calls.append(f"cleanup:{ids}")
    )
    response = cascade.cascade_delete_response(database, MagicMock(), "plant", uuid7(), "v1:x")
    assert response.status_code == 200
    assert calls == ["commit", f"cleanup:{ {asset} }"]

    totals = CascadeTotals(
        primary_records_deleted=101,
        rows_deleted=101,
        detached=0,
        media_files_deleted=0,
        media_links_unlinked=0,
        by_kind={"plants": 101},
    )

    def refuse(*_args: Any) -> Any:
        raise CascadeConflictError("cascade_limit_exceeded", "Too many", totals)

    monkeypatch.setattr(cascade, "cascade_delete", refuse)
    with pytest.raises(HTTPException) as error:
        cascade.cascade_delete_response(database, MagicMock(), "plant", uuid7(), None)
    assert error.value.status_code == 409
    detail = cast(dict[str, Any], error.value.detail)
    assert detail["code"] == "cascade_limit_exceeded"
    assert detail["totals"]["primary_records_deleted"] == 101


def test_cleanup_media_defers_failures(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from florabase.media import service as media_service

    good, bad = uuid7(), uuid7()
    deleted: list[Any] = []

    def delete_asset(_db: Any, _storage: Any, asset_id: Any) -> None:
        if asset_id == bad:
            raise OSError("disk")
        deleted.append(asset_id)

    monkeypatch.setattr(media_service, "delete_asset", delete_asset)
    database = MagicMock()
    with caplog.at_level(logging.WARNING, logger="florabase.lineage.cascade"):
        cascade.cleanup_media(database, MagicMock(), {good, bad})
    assert deleted == [good]
    database.rollback.assert_called_once()
    assert "cascade_media_cleanup_deferred" in caplog.text


def test_preview_route_refuses_demo_and_maps_not_found(monkeypatch: pytest.MonkeyPatch) -> None:
    router = APIRouter()
    cascade.add_delete_preview_route(router, "/{record_id}/delete-preview", "plant", "getX")
    route = router.routes[0]
    handler = cast(Any, route).endpoint
    actor = SimpleNamespace(owner=True)
    with pytest.raises(HTTPException) as demo:
        handler(uuid7(), actor, MagicMock(), SimpleNamespace(demo_readonly=True))
    assert demo.value.status_code == 403

    def missing(*_args: Any) -> Any:
        raise MaterialNotFoundError("plant_not_found", "Plant not found")

    monkeypatch.setattr(cascade, "delete_preview", missing)
    with pytest.raises(HTTPException) as not_found:
        handler(uuid7(), actor, MagicMock(), SimpleNamespace(demo_readonly=False))
    assert not_found.value.status_code == 404
    sentinel = object()
    monkeypatch.setattr(cascade, "delete_preview", lambda *_args: sentinel)
    assert handler(uuid7(), actor, MagicMock(), SimpleNamespace(demo_readonly=False)) is sentinel


def test_plan_walks_the_registry_and_detaches_surviving_pollen_crosses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    plant, event, kept_cross, gone_cross = uuid7(), uuid7(), uuid7(), uuid7()
    children = {
        ("events", "plant_id"): [(event, plant)],
        ("crosses", "seed_plant_id"): [(gone_cross, plant)],
        ("crosses", "pollen_plant_id"): [(kept_cross, plant), (gone_cross, plant)],
    }

    def fake_children(_db: Any, child: str, column: str, ids: set[Any]) -> list[Any]:
        return [edge for edge in children.get((child, column), []) if edge[1] in ids]

    monkeypatch.setattr(cascade, "_children", fake_children)
    for helper in ("_plan_conversions", "_plan_media", "_plan_drafts"):
        monkeypatch.setattr(cascade, helper, lambda *_a, **_k: None)
    plan = cascade._plan(MagicMock(), "plants", plant)
    assert plan.deleted["events"] == {event}
    assert plan.discovered_from[("events", event)] == ("plants", plant)
    assert plan.pollen_detach == {kept_cross: "pollen_plant_id"}


def test_plan_conversions_restore_only_safe_reversals(monkeypatch: pytest.MonkeyPatch) -> None:
    from florabase.harvests import conversion_service

    safe, blocked, covered, reversed_ = uuid7(), uuid7(), uuid7(), uuid7()
    inventory, disposition, covered_inventory, compensated = (uuid7() for _ in range(4))
    rows = {
        safe: SimpleNamespace(inventory_id=inventory, disposition_id=disposition, status="applied"),
        blocked: SimpleNamespace(inventory_id=uuid7(), disposition_id=uuid7(), status="applied"),
        covered: SimpleNamespace(
            inventory_id=covered_inventory, disposition_id=uuid7(), status="applied"
        ),
        reversed_: SimpleNamespace(
            inventory_id=uuid7(), disposition_id=compensated, status="reversed"
        ),
    }
    database = MagicMock()
    database.get.side_effect = lambda _model, row_id: rows[row_id]
    monkeypatch.setattr(
        conversion_service,
        "evaluate",
        lambda _db, row_id, lock: (
            None,
            SimpleNamespace(status="safe" if row_id == safe else "blocked"),
        ),
    )
    plan = _Plan()
    plan.deleted["harvest_seed_lot_conversions"].update(rows)
    plan.deleted["harvest_material_inventory"].add(covered_inventory)
    cascade._plan_conversions(database, plan)
    assert plan.restore_inventory == {disposition: inventory}
    # A reversed conversion's disposition goes with it; its stock was already given back.
    assert plan.deleted["harvest_material_dispositions"] == {disposition, compensated}
    assert plan.kept_conversions == {blocked}


def test_plan_media_counts_shared_and_orphaned_assets(monkeypatch: pytest.MonkeyPatch) -> None:
    from florabase.media import service as media_service

    shared, orphan, drafted = uuid7(), uuid7(), uuid7()
    assets = {
        shared: SimpleNamespace(attachment_id=None),
        orphan: SimpleNamespace(attachment_id=None),
        drafted: SimpleNamespace(attachment_id=uuid7()),
    }
    database = MagicMock()
    database.get.side_effect = lambda _model, row_id: assets[row_id]
    monkeypatch.setattr(media_service, "reference_counts", lambda _db, _id: (0, 0))
    plan = _Plan()
    cascade._plan_media(database, plan)  # no links: nothing to do
    database.scalars.assert_not_called()
    plan.deleted["record_media_links"].add(uuid7())
    # Per asset: surviving link count, then (only with an attachment) an open draft.
    for asset_id, scalars in ((shared, [1]), (orphan, [0]), (drafted, [0, uuid7()])):
        database.scalars.return_value = [asset_id]
        database.scalar.side_effect = scalars
        cascade._plan_media(database, plan)
    assert plan.orphan_assets == {orphan}
    assert plan.shared_links == 2


def test_plan_drafts_and_parent_side_effects() -> None:
    sowing, seed_lot, draft = uuid7(), uuid7(), uuid7()
    database = MagicMock()
    database.scalars.return_value = [draft]
    plan = _Plan()
    plan.deleted["sowings"].add(sowing)
    cascade._plan_drafts(database, plan)
    assert plan.drafts == {draft}
    database.scalars.return_value = [seed_lot]
    assert cascade._parent_side_effects(database, plan) is True
    plan.deleted["seed_lots"].add(seed_lot)
    assert cascade._parent_side_effects(database, plan) is False
    plan.kept_conversions.add(uuid7())
    assert cascade._parent_side_effects(database, plan) is True


def test_preview_tree_detached_and_kept_acquisitions(monkeypatch: pytest.MonkeyPatch) -> None:
    seed_lot, sowing, event, plant = uuid7(), uuid7(), uuid7(), uuid7()
    cross, inventory, conversion, draft, acquisition = (uuid7() for _ in range(5))
    plan = _Plan()
    plan.deleted["seed_lots"].add(seed_lot)
    plan.deleted["sowings"].add(sowing)
    plan.deleted["events"].add(event)
    plan.deleted["plants"].add(plant)
    plan.discovered_from[("sowings", sowing)] = ("seed_lots", seed_lot)
    plan.discovered_from[("events", event)] = ("sowings", sowing)
    plan.discovered_from[("plants", plant)] = ("events", event)
    plan.pollen_detach[cross] = "pollen_plant_id"
    plan.restore_inventory[uuid7()] = inventory
    plan.kept_conversions.add(conversion)
    plan.drafts.add(draft)
    monkeypatch.setattr(
        cascade, "_label_href", lambda _db, table, row_id: (f"{table}:{row_id}", None)
    )
    tree = cascade._tree(MagicMock(), plan, "seed_lots", seed_lot)
    assert [child.id for child in tree.children] == [sowing]
    assert [child.id for child in tree.children[0].children] == [plant]
    detached = cascade._detached(MagicMock(), plan)
    assert [item.reason for item in detached] == [
        "pollen_parent_cleared",
        "harvest_stock_restored",
        "harvest_conversion_removed",
        "field_capture_draft_discarded",
    ]
    database = MagicMock()
    assert cascade._kept_acquisitions(database, _Plan()) == []
    database.scalars.return_value = [acquisition]
    database.execute.return_value = [(acquisition, 2)]
    database.get.return_value = SimpleNamespace(accession_number=None)
    kept = cascade._kept_acquisitions(database, plan)
    assert kept[0].id == acquisition
    assert kept[0].remaining_linked == 2 * len(cascade._ACQUISITION_TABLES)
    assert kept[0].href == f"#/acquisitions/{acquisition}"


def test_label_href_names_primary_and_secondary_rows(monkeypatch: pytest.MonkeyPatch) -> None:
    from florabase.media import service as media_service

    row = uuid7()
    label, href = cascade._label_href(MagicMock(), "harvest_material_inventory", row)
    assert label == f"Harvest material inventory · {str(row)[-8:]}"
    assert href is None
    monkeypatch.setattr(media_service, "target_label", lambda _record, kind: f"label {kind}")
    monkeypatch.setattr(media_service, "target_url", lambda kind, row_id: f"#/{kind}/{row_id}")
    assert cascade._label_href(MagicMock(), "plants", row) == ("label plant", f"#/plant/{row}")
    assert cascade._primary_model("propagation_attempts").__tablename__ == "propagation_attempts"


def test_lock_root_and_preview_assemble_the_response(monkeypatch: pytest.MonkeyPatch) -> None:
    record = uuid7()
    database = MagicMock()
    database.scalar.return_value = None
    with pytest.raises(MaterialNotFoundError):
        cascade._lock_root(database, "plant", record, lock=False)
    locks: list[Any] = []
    monkeypatch.setattr(cascade, "lock_lineage_writes", locks.append)
    database.scalar.return_value = object()
    assert cascade._lock_root(database, "plant", record) == "plants"
    assert locks == [database]

    plan = _Plan()
    plan.deleted["plants"].add(record)
    monkeypatch.setattr(cascade, "_plan", lambda *_a, **_k: plan)
    monkeypatch.setattr(cascade, "_label_href", lambda *_: ("Plant", "#/plants/x"))
    monkeypatch.setattr(cascade, "_is_reversible_creation", lambda *_: True)
    monkeypatch.setattr(cascade, "_parent_side_effects", lambda *_: False)
    preview = cascade.delete_preview(database, "plant", record)
    assert preview.root.id == record
    assert preview.reverse_instead is True
    assert preview.exceeds_cap is False
    assert preview.preview_token == plan.token(("plants", record))


def test_cascade_delete_detaches_deletes_and_marks_orphan_media(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from florabase.harvests import inventory_service

    record, cross, draft, asset = uuid7(), uuid7(), uuid7(), uuid7()
    disposition, inventory = uuid7(), uuid7()
    plan = _Plan()
    plan.deleted["plants"].add(record)
    plan.pollen_detach[cross] = "pollen_plant_id"
    plan.restore_inventory[disposition] = inventory
    plan.drafts.add(draft)
    plan.orphan_assets.add(asset)
    rows = {
        disposition: SimpleNamespace(before_state="available"),
        inventory: SimpleNamespace(state="consumed"),
    }
    database = MagicMock()
    database.scalar.return_value = object()
    database.get.side_effect = lambda _model, row_id: rows[row_id]
    restored: list[Any] = []
    monkeypatch.setattr(cascade, "lock_lineage_writes", lambda _db: None)
    monkeypatch.setattr(cascade, "_plan", lambda *_a, **_k: plan)
    monkeypatch.setattr(cascade, "_delete_order", lambda *_: [("plants", {record})])
    monkeypatch.setattr(inventory_service, "quantity", lambda _row, _field: 10)
    monkeypatch.setattr(
        inventory_service, "set_quantity", lambda row, value: restored.append((row, value))
    )
    with caplog.at_level(logging.INFO, logger=cascade.logger.name):
        result, orphans = cascade.cascade_delete(
            database, "plant", record, plan.token(("plants", record))
        )
    assert orphans == {asset}
    assert result.detached_count == 3
    assert result.media_files_deleted == 1
    assert rows[inventory].state == "available"
    assert restored == [(rows[inventory], 10)]
    assert "material_record_cascade_deleted" in caplog.text
    # crosses, drafts, the delete layer, media assets and attachments
    assert database.execute.call_count == 5


def test_surviving_crosses_and_cross_labels() -> None:
    kept, gone = uuid7(), uuid7()
    plan = _Plan()
    database = MagicMock()
    assert cascade._surviving_crosses(database, plan) == set()
    plan.deleted["seed_lots"].add(uuid7())
    plan.deleted["crosses"].add(gone)
    database.scalars.return_value = [kept, gone]
    assert cascade._surviving_crosses(database, plan) == {kept}
    database.get.return_value = SimpleNamespace(code="X-12")
    assert cascade._label_href(database, "crosses", kept) == ("X-12", None)


def test_response_maps_concurrent_fk_and_deadlock_errors_to_stale(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from sqlalchemy.exc import DBAPIError

    def failing(state: str) -> Any:
        def run(*_args: object) -> Any:
            raise DBAPIError("DELETE", {}, cast(Any, SimpleNamespace(sqlstate=state)))

        return run

    database = MagicMock()
    for state in ("23503", "40P01"):
        monkeypatch.setattr(cascade, "cascade_delete", failing(state))
        with pytest.raises(HTTPException) as raised:
            cascade.cascade_delete_response(database, MagicMock(), "plant", uuid7(), "v1:x")
        assert raised.value.status_code == 409
        assert cast(dict[str, Any], raised.value.detail)["code"] == "delete_preview_stale"
    monkeypatch.setattr(cascade, "cascade_delete", failing("22001"))
    with pytest.raises(DBAPIError):
        cascade.cascade_delete_response(database, MagicMock(), "plant", uuid7(), "v1:x")
    database.commit.assert_not_called()


def test_material_delete_409_documents_every_refusal() -> None:
    from florabase.main import app

    schema = app.openapi()
    codes = {"record_has_dependents", "delete_preview_stale", "cascade_limit_exceeded"}
    for path in (
        "/api/v1/plants/{plant_id}",
        "/api/v1/plant-groups/{plant_group_id}",
        "/api/v1/seed-lots/{seed_lot_id}",
        "/api/v1/sowings/{sowing_id}",
        "/api/v1/vegetative-lots/{lot_id}",
    ):
        content = schema["paths"][path]["delete"]["responses"]["409"]["content"]
        documented: set[str] = set()
        for option in content["application/json"]["schema"]["anyOf"]:
            response = schema["components"]["schemas"][option["$ref"].rsplit("/", 1)[1]]
            detail_name = response["properties"]["detail"]["$ref"].rsplit("/", 1)[1]
            code = schema["components"]["schemas"][detail_name]["properties"]["code"]
            documented |= set(code.get("enum", [code.get("const")]))
        assert documented == codes, path
