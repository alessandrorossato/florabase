"""Guarded deletion of mistaken material records with zero dependents (RECORD-DELETE-001)."""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from fastapi import HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import Select, delete, func, or_, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from florabase.collection_photos.model import CollectionPrimaryPhoto, RecordMediaLink
from florabase.crosses.model import Cross
from florabase.cuttings.model import PropagationAttempt, VegetativeLot
from florabase.events.model import Event
from florabase.harvests.conversion_model import HarvestSeedLotConversion
from florabase.harvests.model import Harvest
from florabase.identifications.model import Identification
from florabase.lineage.service import lock_lineage_writes
from florabase.moves.model import MaterialMovement
from florabase.plants.model import Plant, PlantGroup
from florabase.reversals.model import OperationKind, OperationReceipt
from florabase.schedule.model import ScheduledActivity
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import GerminationObservation, Sowing

logger = logging.getLogger(__name__)

MaterialKind = Literal["plant", "plant_group", "seed_lot", "sowing", "vegetative_lot"]

MaterialBlockerKind = Literal[
    "sowings",
    "plants",
    "plant_groups",
    "seed_lots",
    "vegetative_lots",
    "propagation_attempts",
    "events",
    "harvests",
    "crosses",
    "movements",
    "germination_observations",
    "photos",
    "scheduled_activities",
    "identifications",
    "operation_receipts",
    "harvest_conversions",
]


class MaterialDeleteBlocker(BaseModel):
    kind: MaterialBlockerKind
    count: int = Field(ge=1)


class MaterialDeleteConflictDetail(BaseModel):
    code: Literal["record_has_dependents"] = "record_has_dependents"
    message: str
    blockers: list[MaterialDeleteBlocker]
    reverse_instead: bool = False


class MaterialDeleteConflictResponse(BaseModel):
    detail: MaterialDeleteConflictDetail


class MaterialNotFoundError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class MaterialHasDependentsError(Exception):
    def __init__(
        self,
        record_kind: MaterialKind,
        blockers: tuple[MaterialDeleteBlocker, ...],
        *,
        reverse_instead: bool = False,
    ) -> None:
        message = (
            "This record was created by a reversible operation; "
            "reverse that operation instead of deleting."
            if reverse_instead
            else "This record has dependent history or links and cannot be deleted."
        )
        super().__init__(message)
        self.code = "record_has_dependents"
        self.record_kind = record_kind
        self.message = message
        self.blockers = blockers
        self.reverse_instead = reverse_instead


@dataclass(frozen=True)
class BlockerSpec:
    kind: MaterialBlockerKind
    covered_fks: tuple[tuple[str, str], ...]
    count: Callable[[Session, UUID], int]


MATERIAL_MODELS: dict[
    MaterialKind,
    tuple[
        type[Plant] | type[PlantGroup] | type[SeedLot] | type[Sowing] | type[VegetativeLot],
        str,
        str,
    ],
] = {
    "plant": (Plant, "plants", "Plant"),
    "plant_group": (PlantGroup, "plant_groups", "Plant group"),
    "seed_lot": (SeedLot, "seed_lots", "Seed lot"),
    "sowing": (Sowing, "sowings", "Sowing"),
    "vegetative_lot": (VegetativeLot, "vegetative_lots", "Vegetative lot"),
}

MATERIAL_TABLES: frozenset[str] = frozenset(table for _, table, _ in MATERIAL_MODELS.values())

# FKs owned exclusively by the record and deleted with it in the same transaction
# when the record has no other dependents (see ADR 0017).
OWNED_DELETE_ALLOWLIST: frozenset[tuple[str, str, str]] = frozenset(
    {
        ("plants", "identifications", "plant_id"),
        ("plant_groups", "identifications", "plant_group_id"),
        ("seed_lots", "identifications", "seed_lot_id"),
        ("vegetative_lots", "identifications", "vegetative_lot_id"),
    }
)


def _count(database: Session, statement: Select[tuple[int]]) -> int:
    return int(database.scalar(statement) or 0)


def _photos_count(
    database: Session,
    link_col: InstrumentedAttribute[UUID | None],
    primary_col: InstrumentedAttribute[UUID | None] | None,
    target_id: UUID,
) -> int:
    links = _count(
        database, select(func.count()).select_from(RecordMediaLink).where(link_col == target_id)
    )
    if primary_col is None:
        return links
    primaries = _count(
        database,
        select(func.count()).select_from(CollectionPrimaryPhoto).where(primary_col == target_id),
    )
    return max(links, primaries)


BLOCKER_REGISTRY: dict[MaterialKind, tuple[BlockerSpec, ...]] = {
    "plant": (
        BlockerSpec(
            kind="seed_lots",
            covered_fks=(("seed_lots", "producer_plant_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count()).select_from(SeedLot).where(SeedLot.producer_plant_id == rid),
            ),
        ),
        BlockerSpec(
            kind="vegetative_lots",
            covered_fks=(("vegetative_lots", "mother_plant_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(VegetativeLot)
                .where(VegetativeLot.mother_plant_id == rid),
            ),
        ),
        BlockerSpec(
            kind="events",
            covered_fks=(
                ("events", "plant_id"),
                ("events", "resulting_plant_id"),
                ("events", "plant_group_id"),
            ),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(Event)
                .where(or_(Event.plant_id == rid, Event.resulting_plant_id == rid)),
            ),
        ),
        BlockerSpec(
            kind="harvests",
            covered_fks=(("harvests", "plant_id"),),
            count=lambda db, rid: _count(
                db, select(func.count()).select_from(Harvest).where(Harvest.plant_id == rid)
            ),
        ),
        BlockerSpec(
            kind="crosses",
            covered_fks=(("crosses", "seed_plant_id"), ("crosses", "pollen_plant_id")),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(Cross)
                .where(or_(Cross.seed_plant_id == rid, Cross.pollen_plant_id == rid)),
            ),
        ),
        BlockerSpec(
            kind="photos",
            covered_fks=(
                ("record_media_links", "plant_id"),
                ("collection_primary_photos", "plant_id"),
            ),
            count=lambda db, rid: _photos_count(
                db, RecordMediaLink.plant_id, CollectionPrimaryPhoto.plant_id, rid
            ),
        ),
        BlockerSpec(
            kind="scheduled_activities",
            covered_fks=(("scheduled_activities", "plant_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(ScheduledActivity)
                .where(ScheduledActivity.plant_id == rid),
            ),
        ),
        BlockerSpec(
            kind="operation_receipts",
            covered_fks=(("operation_receipts", "plant_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(OperationReceipt)
                .where(OperationReceipt.plant_id == rid),
            ),
        ),
    ),
    "plant_group": (
        BlockerSpec(
            kind="plants",
            covered_fks=(("plants", "originating_plant_group_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(Plant)
                .where(Plant.originating_plant_group_id == rid),
            ),
        ),
        BlockerSpec(
            kind="seed_lots",
            covered_fks=(("seed_lots", "producer_plant_group_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(SeedLot)
                .where(SeedLot.producer_plant_group_id == rid),
            ),
        ),
        BlockerSpec(
            kind="vegetative_lots",
            covered_fks=(("vegetative_lots", "mother_plant_group_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(VegetativeLot)
                .where(VegetativeLot.mother_plant_group_id == rid),
            ),
        ),
        BlockerSpec(
            kind="events",
            covered_fks=(("events", "plant_group_id"),),
            count=lambda db, rid: _count(
                db, select(func.count()).select_from(Event).where(Event.plant_group_id == rid)
            ),
        ),
        BlockerSpec(
            kind="harvests",
            covered_fks=(("harvests", "plant_group_id"),),
            count=lambda db, rid: _count(
                db, select(func.count()).select_from(Harvest).where(Harvest.plant_group_id == rid)
            ),
        ),
        BlockerSpec(
            kind="crosses",
            covered_fks=(
                ("crosses", "seed_plant_group_id"),
                ("crosses", "pollen_plant_group_id"),
            ),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(Cross)
                .where(
                    or_(
                        Cross.seed_plant_group_id == rid,
                        Cross.pollen_plant_group_id == rid,
                    )
                ),
            ),
        ),
        BlockerSpec(
            kind="photos",
            covered_fks=(
                ("record_media_links", "plant_group_id"),
                ("collection_primary_photos", "plant_group_id"),
            ),
            count=lambda db, rid: _photos_count(
                db,
                RecordMediaLink.plant_group_id,
                CollectionPrimaryPhoto.plant_group_id,
                rid,
            ),
        ),
        BlockerSpec(
            kind="scheduled_activities",
            covered_fks=(("scheduled_activities", "plant_group_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(ScheduledActivity)
                .where(ScheduledActivity.plant_group_id == rid),
            ),
        ),
        BlockerSpec(
            kind="operation_receipts",
            covered_fks=(("operation_receipts", "plant_group_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(OperationReceipt)
                .where(OperationReceipt.plant_group_id == rid),
            ),
        ),
    ),
    "seed_lot": (
        BlockerSpec(
            kind="sowings",
            covered_fks=(("sowings", "seed_lot_id"),),
            count=lambda db, rid: _count(
                db, select(func.count()).select_from(Sowing).where(Sowing.seed_lot_id == rid)
            ),
        ),
        BlockerSpec(
            kind="harvest_conversions",
            covered_fks=(("harvest_seed_lot_conversions", "seed_lot_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(HarvestSeedLotConversion)
                .where(HarvestSeedLotConversion.seed_lot_id == rid),
            ),
        ),
        BlockerSpec(
            kind="movements",
            covered_fks=(("material_movements", "seed_lot_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(MaterialMovement)
                .where(MaterialMovement.seed_lot_id == rid),
            ),
        ),
        BlockerSpec(
            kind="photos",
            covered_fks=(
                ("record_media_links", "seed_lot_id"),
                ("collection_primary_photos", "seed_lot_id"),
            ),
            count=lambda db, rid: _photos_count(
                db, RecordMediaLink.seed_lot_id, CollectionPrimaryPhoto.seed_lot_id, rid
            ),
        ),
        BlockerSpec(
            kind="scheduled_activities",
            covered_fks=(("scheduled_activities", "seed_lot_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(ScheduledActivity)
                .where(ScheduledActivity.seed_lot_id == rid),
            ),
        ),
        BlockerSpec(
            kind="operation_receipts",
            covered_fks=(("operation_receipts", "seed_lot_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(OperationReceipt)
                .where(OperationReceipt.seed_lot_id == rid),
            ),
        ),
    ),
    "sowing": (
        BlockerSpec(
            kind="plants",
            covered_fks=(("plants", "originating_sowing_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count()).select_from(Plant).where(Plant.originating_sowing_id == rid),
            ),
        ),
        BlockerSpec(
            kind="plant_groups",
            covered_fks=(("plant_groups", "originating_sowing_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(PlantGroup)
                .where(PlantGroup.originating_sowing_id == rid),
            ),
        ),
        BlockerSpec(
            kind="germination_observations",
            covered_fks=(("germination_observations", "sowing_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(GerminationObservation)
                .where(GerminationObservation.sowing_id == rid),
            ),
        ),
        BlockerSpec(
            kind="movements",
            covered_fks=(("material_movements", "sowing_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(MaterialMovement)
                .where(MaterialMovement.sowing_id == rid),
            ),
        ),
        BlockerSpec(
            kind="photos",
            covered_fks=(("record_media_links", "sowing_id"),),
            count=lambda db, rid: _photos_count(db, RecordMediaLink.sowing_id, None, rid),
        ),
        BlockerSpec(
            kind="scheduled_activities",
            covered_fks=(("scheduled_activities", "sowing_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(ScheduledActivity)
                .where(ScheduledActivity.sowing_id == rid),
            ),
        ),
        BlockerSpec(
            kind="operation_receipts",
            covered_fks=(("operation_receipts", "sowing_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(OperationReceipt)
                .where(OperationReceipt.sowing_id == rid),
            ),
        ),
    ),
    "vegetative_lot": (
        BlockerSpec(
            kind="propagation_attempts",
            covered_fks=(("propagation_attempts", "vegetative_lot_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(PropagationAttempt)
                .where(PropagationAttempt.vegetative_lot_id == rid),
            ),
        ),
        BlockerSpec(
            kind="movements",
            covered_fks=(("material_movements", "vegetative_lot_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(MaterialMovement)
                .where(MaterialMovement.vegetative_lot_id == rid),
            ),
        ),
        BlockerSpec(
            kind="photos",
            covered_fks=(
                ("record_media_links", "vegetative_lot_id"),
                ("collection_primary_photos", "vegetative_lot_id"),
            ),
            count=lambda db, rid: _photos_count(
                db,
                RecordMediaLink.vegetative_lot_id,
                CollectionPrimaryPhoto.vegetative_lot_id,
                rid,
            ),
        ),
        BlockerSpec(
            kind="scheduled_activities",
            covered_fks=(("scheduled_activities", "vegetative_lot_id"),),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(ScheduledActivity)
                .where(ScheduledActivity.vegetative_lot_id == rid),
            ),
        ),
        BlockerSpec(
            kind="operation_receipts",
            covered_fks=(
                ("operation_receipts", "vegetative_lot_id"),
                ("operation_receipts", "source_vegetative_lot_id"),
            ),
            count=lambda db, rid: _count(
                db,
                select(func.count())
                .select_from(OperationReceipt)
                .where(
                    or_(
                        OperationReceipt.vegetative_lot_id == rid,
                        OperationReceipt.source_vegetative_lot_id == rid,
                    )
                ),
            ),
        ),
    ),
}

_IDENTIFICATION_COLUMNS = {
    "plant": Identification.plant_id,
    "plant_group": Identification.plant_group_id,
    "seed_lot": Identification.seed_lot_id,
    "vegetative_lot": Identification.vegetative_lot_id,
}


def _is_reversible_creation(database: Session, kind: MaterialKind, record_id: UUID) -> bool:
    """Return True only if an owning creation receipt/conversion is currently reversible."""
    if kind == "seed_lot":
        from florabase.harvests import conversion_service

        conversion_id = database.scalar(
            select(HarvestSeedLotConversion.id).where(
                HarvestSeedLotConversion.seed_lot_id == record_id,
                HarvestSeedLotConversion.status == "applied",
            )
        )
        if conversion_id is None:
            return False
        _, _, _, _, eligibility = conversion_service.evaluate(database, conversion_id, lock=False)
        return eligibility.status == "safe"

    if kind == "sowing":
        from florabase.propagation import reversal

        receipt = database.scalar(
            select(OperationReceipt).where(
                OperationReceipt.kind == OperationKind.SEED_LOT_TO_SOWING.value,
                OperationReceipt.sowing_id == record_id,
            )
        )
        if receipt is None:
            return False
        return reversal.evaluate(
            database, "sowing", record_id, lock=False, cutting=False
        ).eligibility.status in {"safe", "confirmation_required"}

    if kind == "plant":
        from florabase.plants.schemas import ReintegrationEligibilityStatus
        from florabase.plants.service import evaluate_reintegration
        from florabase.propagation import reversal

        receipt = database.scalar(
            select(OperationReceipt).where(
                OperationReceipt.plant_id == record_id,
                OperationReceipt.kind.in_(
                    (
                        OperationKind.SOWING_TO_PLANT.value,
                        OperationKind.PROPAGATION_ATTEMPT_TO_PLANT.value,
                        OperationKind.PLANT_GROUP_EXTRACTION.value,
                    )
                ),
            )
        )
        if receipt is None:
            return False
        if receipt.kind == OperationKind.PLANT_GROUP_EXTRACTION.value:
            return evaluate_reintegration(database, record_id, lock=False).status in {
                ReintegrationEligibilityStatus.SAFE,
                ReintegrationEligibilityStatus.CONFIRMATION_REQUIRED,
            }
        cutting = receipt.kind == OperationKind.PROPAGATION_ATTEMPT_TO_PLANT.value
        return reversal.evaluate(
            database, "plant", record_id, lock=False, cutting=cutting
        ).eligibility.status in {"safe", "confirmation_required"}

    if kind == "plant_group":
        from florabase.propagation import reversal

        receipt = database.scalar(
            select(OperationReceipt).where(
                OperationReceipt.plant_group_id == record_id,
                OperationReceipt.kind.in_(
                    (
                        OperationKind.SOWING_TO_PLANT_GROUP.value,
                        OperationKind.PROPAGATION_ATTEMPT_TO_PLANT_GROUP.value,
                    )
                ),
            )
        )
        if receipt is None:
            return False
        cutting = receipt.kind == OperationKind.PROPAGATION_ATTEMPT_TO_PLANT_GROUP.value
        return reversal.evaluate(
            database, "plant_group", record_id, lock=False, cutting=cutting
        ).eligibility.status in {"safe", "confirmation_required"}

    return False


def delete_material_record(database: Session, kind: MaterialKind, record_id: UUID) -> None:
    """Delete a material record only when it has zero dependent history or links."""
    model, _table_name, label = MATERIAL_MODELS[kind]
    lock_lineage_writes(database)
    row = database.scalar(
        select(model)
        .where(model.id == record_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise MaterialNotFoundError(f"{kind}_not_found", f"{label} not found")

    blockers: list[MaterialDeleteBlocker] = []
    for spec in BLOCKER_REGISTRY[kind]:
        count = spec.count(database, record_id)
        if count > 0:
            blockers.append(MaterialDeleteBlocker(kind=spec.kind, count=count))

    id_col = _IDENTIFICATION_COLUMNS.get(kind)
    id_count = 0
    if id_col is not None:
        id_count = _count(
            database,
            select(func.count()).select_from(Identification).where(id_col == record_id),
        )
        if id_count > 1:
            blockers.append(MaterialDeleteBlocker(kind="identifications", count=id_count))

    if blockers:
        reverse_instead = _is_reversible_creation(database, kind, record_id)
        raise MaterialHasDependentsError(kind, tuple(blockers), reverse_instead=reverse_instead)

    if id_col is not None and id_count > 0:
        database.execute(delete(Identification).where(id_col == record_id))
    database.delete(row)
    database.flush()
    logger.info(
        "material_record_deleted",
        extra={"record_kind": kind, "record_id": str(record_id)},
    )


def material_delete_conflict_http(error: MaterialHasDependentsError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=MaterialDeleteConflictDetail(
            code="record_has_dependents",
            message=error.message,
            blockers=list(error.blockers),
            reverse_instead=error.reverse_instead,
        ).model_dump(),
    )
