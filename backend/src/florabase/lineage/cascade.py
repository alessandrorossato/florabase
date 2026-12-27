"""Previewed cascade deletion of material records and their dependents (RECORD-DELETE-002).

See ADR 0023. The impact graph is driven by ``CASCADE_REGISTRY`` (one entry per single-column
foreign key into a cascade-deletable table); a contract test keeps it in step with the schema.
"""

from __future__ import annotations

import hashlib
import json
import logging
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import Table, delete, func, select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from florabase.acquisitions.model import Acquisition
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.demo_readonly import raise_demo_readonly
from florabase.auth.dependencies import AuthenticatedActor, require_owner
from florabase.collection_photos.model import MediaAsset, RecordMediaLink
from florabase.core.config import Settings, get_settings
from florabase.db.base import Base
from florabase.db.session import get_database_session
from florabase.field_captures.model import FieldCaptureDraft
from florabase.lineage.deletion import (
    MATERIAL_MODELS,
    MaterialDeleteConflictResponse,
    MaterialKind,
    MaterialNotFoundError,
    _is_reversible_creation,
)
from florabase.lineage.service import lock_lineage_writes

logger = logging.getLogger(__name__)

CASCADE_CAP = 100


class CascadeAction(StrEnum):
    DELETE = "delete"
    DETACH = "detach"


# Tables whose rows a cascade may delete. Media assets/attachments are handled by refcount.
PRIMARY_TABLES: dict[str, str] = {
    "plants": "plant",
    "plant_groups": "plant_group",
    "seed_lots": "seed_lot",
    "sowings": "sowing",
    "vegetative_lots": "vegetative_lot",
    "propagation_attempts": "propagation_attempt",
}

_D, _X = CascadeAction.DELETE, CascadeAction.DETACH

# (child table, child column, parent table) -> action. Composite FKs are redundant with a
# single-column FK to the same parent row (asserted by the contract test).
CASCADE_REGISTRY: dict[tuple[str, str, str], CascadeAction] = {
    ("collection_primary_photos", "harvest_id", "harvests"): _D,
    ("collection_primary_photos", "local_collection_photo_id", "record_media_links"): _D,
    ("collection_primary_photos", "external_image_reference_id", "record_media_links"): _D,
    ("collection_primary_photos", "plant_group_id", "plant_groups"): _D,
    ("collection_primary_photos", "plant_id", "plants"): _D,
    ("collection_primary_photos", "propagation_attempt_id", "propagation_attempts"): _D,
    ("collection_primary_photos", "seed_lot_id", "seed_lots"): _D,
    ("collection_primary_photos", "vegetative_lot_id", "vegetative_lots"): _D,
    ("crosses", "seed_plant_group_id", "plant_groups"): _D,
    ("crosses", "seed_plant_id", "plants"): _D,
    ("crosses", "pollen_plant_group_id", "plant_groups"): _X,
    ("crosses", "pollen_plant_id", "plants"): _X,
    ("event_measurement_corrections", "event_id", "events"): _D,
    ("events", "plant_group_id", "plant_groups"): _D,
    ("events", "plant_id", "plants"): _D,
    ("events", "resulting_plant_id", "plants"): _D,
    ("events", "reversed_operation_receipt_id", "operation_receipts"): _D,
    ("germination_observations", "sowing_id", "sowings"): _D,
    ("harvest_items", "harvest_id", "harvests"): _D,
    ("harvest_material_dispositions", "inventory_id", "harvest_material_inventory"): _D,
    ("harvest_material_inventory", "harvest_item_id", "harvest_items"): _D,
    ("harvest_seed_lot_conversions", "disposition_id", "harvest_material_dispositions"): _D,
    ("harvest_seed_lot_conversions", "inventory_id", "harvest_material_inventory"): _D,
    ("harvest_seed_lot_conversions", "seed_lot_id", "seed_lots"): _D,
    ("harvests", "event_id", "events"): _D,
    ("harvests", "plant_group_id", "plant_groups"): _D,
    ("harvests", "plant_id", "plants"): _D,
    ("identifications", "plant_group_id", "plant_groups"): _D,
    ("identifications", "plant_id", "plants"): _D,
    ("identifications", "seed_lot_id", "seed_lots"): _D,
    ("identifications", "vegetative_lot_id", "vegetative_lots"): _D,
    ("material_movements", "harvest_inventory_id", "harvest_material_inventory"): _D,
    ("material_movements", "seed_lot_id", "seed_lots"): _D,
    ("material_movements", "sowing_id", "sowings"): _D,
    ("material_movements", "vegetative_lot_id", "vegetative_lots"): _D,
    ("operation_receipts", "event_id", "events"): _D,
    ("operation_receipts", "plant_group_id", "plant_groups"): _D,
    ("operation_receipts", "plant_id", "plants"): _D,
    ("operation_receipts", "propagation_attempt_id", "propagation_attempts"): _D,
    ("operation_receipts", "seed_lot_id", "seed_lots"): _D,
    ("operation_receipts", "source_vegetative_lot_id", "vegetative_lots"): _D,
    ("operation_receipts", "sowing_id", "sowings"): _D,
    ("operation_receipts", "vegetative_lot_id", "vegetative_lots"): _D,
    ("plant_groups", "originating_propagation_attempt_id", "propagation_attempts"): _D,
    ("plant_groups", "originating_sowing_id", "sowings"): _D,
    ("plants", "originating_plant_group_id", "plant_groups"): _D,
    ("plants", "originating_propagation_attempt_id", "propagation_attempts"): _D,
    ("plants", "originating_sowing_id", "sowings"): _D,
    ("propagation_attempts", "vegetative_lot_id", "vegetative_lots"): _D,
    ("record_media_links", "event_id", "events"): _D,
    ("record_media_links", "harvest_id", "harvests"): _D,
    ("record_media_links", "plant_group_id", "plant_groups"): _D,
    ("record_media_links", "plant_id", "plants"): _D,
    ("record_media_links", "propagation_attempt_id", "propagation_attempts"): _D,
    ("record_media_links", "seed_lot_id", "seed_lots"): _D,
    ("record_media_links", "sowing_id", "sowings"): _D,
    ("record_media_links", "vegetative_lot_id", "vegetative_lots"): _D,
    ("rooting_observations", "propagation_attempt_id", "propagation_attempts"): _D,
    ("scheduled_activities", "linked_event_id", "events"): _D,
    ("scheduled_activities", "plant_group_id", "plant_groups"): _D,
    ("scheduled_activities", "plant_id", "plants"): _D,
    ("scheduled_activities", "propagation_attempt_id", "propagation_attempts"): _D,
    ("scheduled_activities", "seed_lot_id", "seed_lots"): _D,
    ("scheduled_activities", "sowing_id", "sowings"): _D,
    ("scheduled_activities", "vegetative_lot_id", "vegetative_lots"): _D,
    ("seed_lots", "cross_id", "crosses"): _D,
    ("seed_lots", "producer_plant_group_id", "plant_groups"): _D,
    ("seed_lots", "producer_plant_id", "plants"): _D,
    ("sowings", "seed_lot_id", "seed_lots"): _D,
    ("vegetative_lots", "mother_plant_group_id", "plant_groups"): _D,
    ("vegetative_lots", "mother_plant_id", "plants"): _D,
}

# Tables that reference media rows; the refcount check below must consider every one.
MEDIA_REFERENCES: frozenset[tuple[str, str]] = frozenset(
    {
        ("record_media_links", "media_assets"),
        ("botanical_identity_cover_images", "media_assets"),
        ("media_assets", "attachments"),
        ("field_capture_drafts", "attachments"),
    }
)
# Soft (non-FK) references to material records.
SOFT_REFERENCES: frozenset[str] = frozenset({"field_capture_drafts", "field_capture_idempotency"})

_ACQUISITION_TABLES = ("plants", "plant_groups", "seed_lots", "vegetative_lots")
_ORIGIN_COLUMNS = {
    "sowings": ("seed_lot_id", "seed_lots"),
    "plants": ("originating_plant_group_id", "plant_groups"),
    "propagation_attempts": ("vegetative_lot_id", "vegetative_lots"),
}

DetachReason = Literal[
    "pollen_parent_cleared",
    "harvest_stock_restored",
    "harvest_conversion_removed",
    "field_capture_draft_discarded",
]


class CascadeNode(BaseModel):
    kind: str
    id: UUID
    label: str
    href: str | None
    children: list[CascadeNode]


class CascadeDetached(BaseModel):
    kind: str
    id: UUID
    label: str
    href: str | None
    reason: DetachReason


class CascadeKeptAcquisition(BaseModel):
    id: UUID
    label: str
    href: str
    remaining_linked: int


class CascadeTotals(BaseModel):
    primary_records_deleted: int
    rows_deleted: int
    detached: int
    media_files_deleted: int
    media_links_unlinked: int
    by_kind: dict[str, int]


class DeletePreviewResponse(BaseModel):
    root: CascadeNode
    detached: list[CascadeDetached]
    kept_acquisitions: list[CascadeKeptAcquisition]
    totals: CascadeTotals
    reverse_instead: bool
    parent_side_effects_warning: bool
    exceeds_cap: bool
    cap_limit: int
    preview_token: str


class CascadeDeleteResult(BaseModel):
    deleted_count: int
    detached_count: int
    media_files_deleted: int


CascadeConflictCode = Literal["delete_preview_stale", "cascade_limit_exceeded"]


class CascadeConflictDetail(BaseModel):
    code: CascadeConflictCode
    message: str
    totals: CascadeTotals | None


class CascadeConflictResponse(BaseModel):
    detail: CascadeConflictDetail


# Every 409 of a material delete: the plain delete refuses, the cascade needs a new preview.
MaterialDeleteRefusal = MaterialDeleteConflictResponse | CascadeConflictResponse


class CascadeConflictError(Exception):
    def __init__(
        self, code: CascadeConflictCode, message: str, totals: CascadeTotals | None = None
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.totals = totals


@dataclass
class _Plan:
    deleted: dict[str, set[UUID]] = field(default_factory=lambda: defaultdict(set))
    discovered_from: dict[tuple[str, UUID], tuple[str, UUID]] = field(default_factory=dict)
    pollen_detach: dict[UUID, str] = field(default_factory=dict)
    restore_inventory: dict[UUID, UUID] = field(default_factory=dict)  # disposition -> inventory
    kept_conversions: set[UUID] = field(default_factory=set)
    drafts: set[UUID] = field(default_factory=set)
    orphan_assets: set[UUID] = field(default_factory=set)
    shared_links: int = 0

    def has(self, table: str, row_id: UUID) -> bool:
        return row_id in self.deleted.get(table, ())

    def primary_count(self) -> int:
        return sum(len(self.deleted.get(table, ())) for table in PRIMARY_TABLES)

    def token(self, root: tuple[str, UUID]) -> str:
        lines = [f"{t}:{i}:delete" for t, ids in self.deleted.items() for i in ids]
        lines += [f"crosses:{i}:detach" for i in self.pollen_detach]
        lines += [
            f"harvest_material_inventory:{i}:restore" for i in self.restore_inventory.values()
        ]
        lines += [f"field_capture_drafts:{i}:detach" for i in self.drafts]
        lines += [f"media_assets:{i}:delete" for i in self.orphan_assets]
        payload = json.dumps({"root": f"{root[0]}:{root[1]}", "rows": sorted(lines)})
        return "v1:" + hashlib.sha256(payload.encode()).hexdigest()


def _table(name: str) -> Table:
    return Base.metadata.tables[name]


def _children(
    database: Session, child: str, column: str, ids: set[UUID]
) -> list[tuple[UUID, UUID]]:
    table = _table(child)
    return [
        (row[0], row[1])
        for row in database.execute(
            select(table.c.id, table.c[column]).where(table.c[column].in_(ids))
        )
    ]


def _plan(database: Session, root_table: str, root_id: UUID, *, lock: bool = False) -> _Plan:
    plan = _Plan()
    plan.deleted[root_table].add(root_id)
    frontier: dict[str, set[UUID]] = {root_table: {root_id}}
    while frontier:
        found: dict[str, set[UUID]] = defaultdict(set)
        for (child, column, parent), action in CASCADE_REGISTRY.items():
            parent_ids = frontier.get(parent)
            if not parent_ids:
                continue
            for child_id, parent_id in _children(database, child, column, parent_ids):
                if action is CascadeAction.DETACH:
                    plan.pollen_detach[child_id] = column
                elif not plan.has(child, child_id):
                    plan.deleted[child].add(child_id)
                    found[child].add(child_id)
                    plan.discovered_from[(child, child_id)] = (parent, parent_id)
        frontier = found
    for cross_id in plan.deleted.get("crosses", set()):
        plan.pollen_detach.pop(cross_id, None)
    _plan_conversions(database, plan, lock=lock)
    _plan_media(database, plan)
    _plan_drafts(database, plan)
    return plan


def _plan_conversions(database: Session, plan: _Plan, *, lock: bool = False) -> None:
    """R3: a seed-lot-only delete restores harvest stock only when reversal would be safe.

    An already reversed conversion takes its (already compensated) disposition with it. With
    ``lock`` the inventory rows are locked, so the restore cannot overwrite a concurrent change.
    """
    from florabase.harvests import conversion_service
    from florabase.harvests.conversion_model import HarvestSeedLotConversion

    for conversion_id in plan.deleted.get("harvest_seed_lot_conversions", set()).copy():
        conversion = database.get(HarvestSeedLotConversion, conversion_id)
        assert conversion is not None
        if plan.has("harvest_material_inventory", conversion.inventory_id):
            continue
        if conversion.status == "reversed":
            plan.deleted["harvest_material_dispositions"].add(conversion.disposition_id)
            continue
        *_, eligibility = conversion_service.evaluate(database, conversion_id, lock=lock)
        if eligibility.status == "safe":
            plan.deleted["harvest_material_dispositions"].add(conversion.disposition_id)
            plan.restore_inventory[conversion.disposition_id] = conversion.inventory_id
        else:
            plan.kept_conversions.add(conversion_id)


def _plan_media(database: Session, plan: _Plan) -> None:
    link_ids = plan.deleted.get("record_media_links", set())
    if not link_ids:
        return
    from florabase.media.service import reference_counts

    asset_ids = set(
        database.scalars(
            select(RecordMediaLink.media_asset_id).where(RecordMediaLink.id.in_(link_ids))
        )
    )
    for asset_id in asset_ids:
        surviving_links = database.scalar(
            select(func.count())
            .select_from(RecordMediaLink)
            .where(RecordMediaLink.media_asset_id == asset_id, RecordMediaLink.id.not_in(link_ids))
        )
        _, covers = reference_counts(database, asset_id)
        asset = database.get(MediaAsset, asset_id)
        assert asset is not None
        open_draft = asset.attachment_id is not None and database.scalar(
            select(FieldCaptureDraft.id)
            .where(
                FieldCaptureDraft.photo_attachment_id == asset.attachment_id,
                FieldCaptureDraft.status == "open",
            )
            .limit(1)
        )
        if surviving_links or covers or open_draft:
            plan.shared_links += 1
        else:
            plan.orphan_assets.add(asset_id)


def _plan_drafts(database: Session, plan: _Plan) -> None:
    for table, kind in PRIMARY_TABLES.items():
        ids = plan.deleted.get(table)
        if not ids:
            continue
        plan.drafts.update(
            database.scalars(
                select(FieldCaptureDraft.id).where(
                    FieldCaptureDraft.completed_record_kind == kind,
                    FieldCaptureDraft.completed_record_id.in_(ids),
                )
            )
        )


def _label_href(database: Session, table: str, row_id: UUID) -> tuple[str, str | None]:
    from florabase.media.service import target_label, target_url

    kind = PRIMARY_TABLES.get(table)
    if kind is None:
        if table == "crosses":
            from florabase.crosses.model import Cross

            cross = database.get(Cross, row_id)
            if cross is not None and cross.code:
                return cross.code, None
        return f"{table.replace('_', ' ').capitalize()} · {str(row_id)[-8:]}", None
    model = _primary_model(table)
    record = database.get(model, row_id)
    return target_label(record, kind), target_url(kind, row_id)  # type: ignore[arg-type]


def _primary_model(table: str) -> type[Base]:
    from florabase.cuttings.model import PropagationAttempt

    if table == "propagation_attempts":
        return PropagationAttempt
    return next(model for model, name, _ in MATERIAL_MODELS.values() if name == table)


def _tree(database: Session, plan: _Plan, root_table: str, root_id: UUID) -> CascadeNode:
    def nearest_primary(key: tuple[str, UUID]) -> tuple[str, UUID]:
        parent = plan.discovered_from[key]
        while parent[0] not in PRIMARY_TABLES:
            parent = plan.discovered_from[parent]
        return parent

    def node(table: str, row_id: UUID) -> CascadeNode:
        label, href = _label_href(database, table, row_id)
        return CascadeNode(
            kind=PRIMARY_TABLES[table], id=row_id, label=label, href=href, children=[]
        )

    nodes = {(root_table, root_id): node(root_table, root_id)}
    for table in PRIMARY_TABLES:
        for row_id in sorted(plan.deleted.get(table, ())):
            if (table, row_id) not in nodes:
                nodes[(table, row_id)] = node(table, row_id)
    for key, value in nodes.items():
        if key != (root_table, root_id):
            nodes[nearest_primary(key)].children.append(value)
    return nodes[(root_table, root_id)]


def _detached(database: Session, plan: _Plan) -> list[CascadeDetached]:
    items: list[CascadeDetached] = []
    for cross_id in sorted(plan.pollen_detach):
        label, _ = _label_href(database, "crosses", cross_id)
        items.append(
            CascadeDetached(
                kind="cross", id=cross_id, label=label, href=None, reason="pollen_parent_cleared"
            )
        )
    for inventory_id in sorted(plan.restore_inventory.values()):
        items.append(
            CascadeDetached(
                kind="harvest_inventory",
                id=inventory_id,
                label=_label_href(database, "harvest_material_inventory", inventory_id)[0],
                href=None,
                reason="harvest_stock_restored",
            )
        )
    for conversion_id in sorted(plan.kept_conversions):
        items.append(
            CascadeDetached(
                kind="harvest_conversion",
                id=conversion_id,
                label=_label_href(database, "harvest_seed_lot_conversions", conversion_id)[0],
                href=None,
                reason="harvest_conversion_removed",
            )
        )
    for draft_id in sorted(plan.drafts):
        items.append(
            CascadeDetached(
                kind="field_capture_draft",
                id=draft_id,
                label=_label_href(database, "field_capture_drafts", draft_id)[0],
                href=None,
                reason="field_capture_draft_discarded",
            )
        )
    return items


def _kept_acquisitions(database: Session, plan: _Plan) -> list[CascadeKeptAcquisition]:
    remaining: dict[UUID, int] = {}
    for table in _ACQUISITION_TABLES:
        ids = plan.deleted.get(table)
        if not ids:
            continue
        rows = _table(table)
        for acquisition_id in database.scalars(
            select(rows.c.acquisition_id).where(
                rows.c.id.in_(ids), rows.c.acquisition_id.is_not(None)
            )
        ):
            remaining.setdefault(acquisition_id, 0)
    if not remaining:
        return []
    for table in _ACQUISITION_TABLES:
        rows = _table(table)
        for acquisition_id, count in database.execute(
            select(rows.c.acquisition_id, func.count())
            .where(
                rows.c.acquisition_id.in_(remaining),
                rows.c.id.not_in(plan.deleted.get(table, set())),
            )
            .group_by(rows.c.acquisition_id)
        ):
            remaining[acquisition_id] += count
    result = []
    for acquisition_id, count in sorted(remaining.items()):
        acquisition = database.get(Acquisition, acquisition_id)
        assert acquisition is not None
        result.append(
            CascadeKeptAcquisition(
                id=acquisition_id,
                label=acquisition.accession_number or f"Acquisition · {str(acquisition_id)[-8:]}",
                href=f"#/acquisitions/{acquisition_id}",
                remaining_linked=count,
            )
        )
    return result


def _parent_side_effects(database: Session, plan: _Plan) -> bool:
    """R5: a deleted record consumed quantity from a parent that survives the cascade."""
    if plan.kept_conversions:
        return True  # harvest stock stays consumed by a seed lot that no longer exists
    for table, (column, parent_table) in _ORIGIN_COLUMNS.items():
        ids = plan.deleted.get(table)
        if not ids:
            continue
        rows = _table(table)
        if any(
            parent_id is not None and not plan.has(parent_table, parent_id)
            for parent_id in database.scalars(select(rows.c[column]).where(rows.c.id.in_(ids)))
        ):
            return True
    return False


def _totals(plan: _Plan) -> CascadeTotals:
    by_kind = {table: len(ids) for table, ids in sorted(plan.deleted.items()) if ids}
    detached = (
        len(plan.pollen_detach)
        + len(plan.restore_inventory)
        + len(plan.kept_conversions)
        + len(plan.drafts)
    )
    return CascadeTotals(
        primary_records_deleted=plan.primary_count(),
        rows_deleted=sum(by_kind.values()),
        detached=detached,
        media_files_deleted=len(plan.orphan_assets),
        media_links_unlinked=plan.shared_links,
        by_kind=by_kind,
    )


def _lock_root(database: Session, kind: MaterialKind, record_id: UUID, *, lock: bool = True) -> str:
    model, table, label = MATERIAL_MODELS[kind]
    query = select(model).where(model.id == record_id)
    if lock:
        lock_lineage_writes(database)
        query = query.with_for_update().execution_options(populate_existing=True)
    row = database.scalar(query)
    if row is None:
        raise MaterialNotFoundError(f"{kind}_not_found", f"{label} not found")
    return table


def delete_preview(database: Session, kind: MaterialKind, record_id: UUID) -> DeletePreviewResponse:
    table = _lock_root(database, kind, record_id, lock=False)
    plan = _plan(database, table, record_id)
    totals = _totals(plan)
    return DeletePreviewResponse(
        root=_tree(database, plan, table, record_id),
        detached=_detached(database, plan),
        kept_acquisitions=_kept_acquisitions(database, plan),
        totals=totals,
        reverse_instead=_is_reversible_creation(database, kind, record_id),
        parent_side_effects_warning=_parent_side_effects(database, plan),
        exceeds_cap=plan.primary_count() > CASCADE_CAP,
        cap_limit=CASCADE_CAP,
        preview_token=plan.token((table, record_id)),
    )


def _delete_order(database: Session, plan: _Plan) -> list[tuple[str, set[UUID]]]:
    """Kahn layers over the row-level FK graph: rows nobody still references go first."""
    references: dict[tuple[str, UUID], set[tuple[str, UUID]]] = defaultdict(set)
    referenced_by: dict[tuple[str, UUID], int] = defaultdict(int)
    for child, column, parent in CASCADE_REGISTRY:
        child_ids, parent_ids = plan.deleted.get(child), plan.deleted.get(parent)
        if not child_ids or not parent_ids:
            continue
        table = _table(child)
        for child_id, parent_id in database.execute(
            select(table.c.id, table.c[column]).where(
                table.c.id.in_(child_ids), table.c[column].in_(parent_ids)
            )
        ):
            edge_to = (parent, parent_id)
            if edge_to not in references[(child, child_id)]:
                references[(child, child_id)].add(edge_to)
                referenced_by[edge_to] += 1
    pending = {(table, row_id) for table, ids in plan.deleted.items() for row_id in ids}
    layers: list[tuple[str, set[UUID]]] = []
    while pending:
        ready = {key for key in pending if referenced_by[key] == 0}
        if not ready:
            raise RuntimeError("cascade_delete_cycle")
        by_table: dict[str, set[UUID]] = defaultdict(set)
        for key in ready:
            by_table[key[0]].add(key[1])
            for target in references[key]:
                referenced_by[target] -= 1
        layers.extend(sorted(by_table.items()))
        pending -= ready
    return layers


def _surviving_crosses(database: Session, plan: _Plan) -> set[UUID]:
    """Crosses that lose a seed lot but stay: their harvested status is refreshed (R3)."""
    lots = plan.deleted.get("seed_lots")
    if not lots:
        return set()
    rows = _table("seed_lots")
    return {
        cross_id
        for cross_id in database.scalars(
            select(rows.c.cross_id).where(rows.c.id.in_(lots), rows.c.cross_id.is_not(None))
        )
        if not plan.has("crosses", cross_id)
    }


def _affected_routines(database: Session, plan: _Plan) -> set[UUID]:
    """Routines that lose scheduled activities in this cascade delete."""
    activities = plan.deleted.get("scheduled_activities")
    if not activities:
        return set()
    rows = _table("scheduled_activities")
    return set(
        database.scalars(
            select(rows.c.routine_id).where(
                rows.c.id.in_(activities), rows.c.routine_id.is_not(None)
            )
        )
    )


def _apply_detaches(database: Session, plan: _Plan) -> None:
    from florabase.crosses.model import Cross
    from florabase.harvests import inventory_service as stock
    from florabase.harvests.inventory_model import HarvestMaterialDisposition as Disposition
    from florabase.harvests.inventory_model import HarvestMaterialInventory as Inventory

    if plan.pollen_detach:
        database.execute(
            update(Cross)
            .where(Cross.id.in_(plan.pollen_detach))
            .values(pollen_kind="unknown", pollen_plant_id=None, pollen_plant_group_id=None)
        )
    for disposition_id, inventory_id in plan.restore_inventory.items():
        disposition = database.get(Disposition, disposition_id)
        inventory = database.get(Inventory, inventory_id)
        assert disposition is not None
        assert inventory is not None
        inventory.state = disposition.before_state
        stock.set_quantity(inventory, stock.quantity(disposition, "before_quantity"))
        inventory.updated_at = datetime.now(UTC)
    if plan.drafts:
        database.execute(
            update(FieldCaptureDraft)
            .where(FieldCaptureDraft.id.in_(plan.drafts))
            .values(status="discarded", completed_record_kind=None, completed_record_id=None)
        )
    database.flush()


def cascade_delete(
    database: Session, kind: MaterialKind, record_id: UUID, preview_token: str
) -> tuple[CascadeDeleteResult, set[UUID]]:
    """Delete the previewed impact set in this transaction.

    Returns the result and the orphaned media asset ids, marked ``pending_delete``; the
    caller removes their files only after commit (R8).
    """
    table = _lock_root(database, kind, record_id)
    plan = _plan(database, table, record_id, lock=True)
    totals = _totals(plan)
    if plan.primary_count() > CASCADE_CAP:
        raise CascadeConflictError(
            "cascade_limit_exceeded",
            f"This delete would remove {plan.primary_count()} records; the limit is {CASCADE_CAP}.",
            totals,
        )
    if plan.token((table, record_id)) != preview_token:
        raise CascadeConflictError(
            "delete_preview_stale",
            "The records changed since the preview was shown; refresh the preview.",
            totals,
        )
    surviving_crosses = _surviving_crosses(database, plan)
    affected_routines = _affected_routines(database, plan)
    _apply_detaches(database, plan)
    for layer_table, ids in _delete_order(database, plan):
        rows = _table(layer_table)
        database.execute(delete(rows).where(rows.c.id.in_(ids)))
    if affected_routines:
        from florabase.schedule.model import ScheduledActivity, ScheduleRoutine

        database.flush()
        now = datetime.now(UTC)
        for routine_id in sorted(affected_routines):
            remaining = int(
                database.scalar(
                    select(func.count())
                    .select_from(ScheduledActivity)
                    .where(ScheduledActivity.routine_id == routine_id)
                )
                or 0
            )
            if remaining == 0:
                database.execute(delete(ScheduleRoutine).where(ScheduleRoutine.id == routine_id))
            else:
                has_planned = database.scalar(
                    select(ScheduledActivity.id)
                    .where(
                        ScheduledActivity.routine_id == routine_id,
                        ScheduledActivity.status == "planned",
                    )
                    .limit(1)
                )
                if has_planned is None:
                    database.execute(
                        update(ScheduleRoutine)
                        .where(
                            ScheduleRoutine.id == routine_id,
                            ScheduleRoutine.state == "active",
                        )
                        .values(
                            state="ended",
                            version=ScheduleRoutine.version + 1,
                            updated_at=now,
                        )
                    )
    if surviving_crosses:
        from florabase.crosses.service import refresh_status

        database.flush()
        for cross_id in sorted(surviving_crosses):
            refresh_status(database, cross_id)
    if plan.orphan_assets:
        from florabase.attachments.model import Attachment, AttachmentState

        database.execute(
            update(MediaAsset)
            .where(MediaAsset.id.in_(plan.orphan_assets))
            .values(state="pending_delete")
        )
        database.execute(
            update(Attachment)
            .where(
                Attachment.id.in_(
                    select(MediaAsset.attachment_id).where(MediaAsset.id.in_(plan.orphan_assets))
                )
            )
            .values(state=AttachmentState.PENDING_DELETE)
        )
    database.flush()
    database.expire_all()
    logger.info(
        "material_record_cascade_deleted",
        extra={
            "root_kind": kind,
            "root_id": str(record_id),
            "counts_by_kind": totals.by_kind,
            "detached_count": totals.detached,
            "media_files_deleted": totals.media_files_deleted,
        },
    )
    return (
        CascadeDeleteResult(
            deleted_count=totals.rows_deleted,
            detached_count=totals.detached,
            media_files_deleted=totals.media_files_deleted,
        ),
        plan.orphan_assets,
    )


def cleanup_media(database: Session, storage: AttachmentStorage, asset_ids: set[UUID]) -> None:
    """Post-commit file removal; failures stay ``pending_delete`` for a later media delete."""
    from florabase.media.service import delete_asset

    for asset_id in sorted(asset_ids):
        try:
            delete_asset(database, storage, asset_id)
        except Exception:
            database.rollback()
            logger.warning(
                "cascade_media_cleanup_deferred", extra={"media_asset_id": str(asset_id)}
            )


def cascade_delete_response(
    database: Session,
    storage: AttachmentStorage,
    kind: MaterialKind,
    record_id: UUID,
    preview_token: str | None,
) -> JSONResponse:
    """``DELETE ...?cascade=true``: commit, then remove orphaned media files (R8)."""
    try:
        result, assets = cascade_delete(database, kind, record_id, preview_token or "")
    except DBAPIError as error:
        # A writer outside the lineage lock added a child mid-delete (23503) or deadlocked
        # (40P01): nothing was applied, so ask for a fresh preview.
        if getattr(error.orig, "sqlstate", None) not in {"23503", "40P01"}:
            raise
        database.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=CascadeConflictDetail(
                code="delete_preview_stale",
                message="The records changed during the delete; refresh the preview.",
                totals=None,
            ).model_dump(),
        ) from error
    except CascadeConflictError as error:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=CascadeConflictDetail(
                code=error.code, message=error.message, totals=error.totals
            ).model_dump(),
        ) from error
    database.commit()
    cleanup_media(database, storage, assets)
    return JSONResponse(result.model_dump())


def add_delete_preview_route(
    router: APIRouter, path: str, kind: MaterialKind, operation_id: str
) -> None:
    def preview(
        record_id: UUID,
        _actor: Annotated[AuthenticatedActor, Depends(require_owner)],
        database: Annotated[Session, Depends(get_database_session, scope="function")],
        settings: Annotated[Settings, Depends(get_settings)],
    ) -> DeletePreviewResponse:
        if settings.demo_readonly:
            raise_demo_readonly()
        try:
            return delete_preview(database, kind, record_id)
        except MaterialNotFoundError as error:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND, detail={"code": error.code, "message": error.message}
            ) from error

    router.add_api_route(
        path,
        preview,
        methods=["GET"],
        operation_id=operation_id,
        response_model=DeletePreviewResponse,
    )
