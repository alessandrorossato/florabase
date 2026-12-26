"""What a cutting's own page shows, read for several cuttings at a time."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from florabase.acquisitions import service as acquisitions
from florabase.cuttings import service
from florabase.cuttings.model import PropagationAttempt, RootingObservation, VegetativeLot
from florabase.cuttings.schemas import (
    CuttingPropagationSummary,
    CuttingQuantity,
    EstablishedCutting,
    PropagationAttemptDetail,
    VegetativeLotDetail,
)
from florabase.identifications.model import IdentificationQualifier
from florabase.identifications.service import current_qualifiers_for_targets
from florabase.plants.model import Plant, PlantGroup
from florabase.reversals.model import OperationKind, OperationReceipt


def lot_details(
    database: Session, lots: Sequence[VegetativeLot]
) -> dict[UUID, VegetativeLotDetail]:
    lot_ids = [lot.id for lot in lots]
    qualifiers = current_qualifiers_for_targets(database, "vegetative_lot", lot_ids)
    attempts: dict[UUID, list[PropagationAttempt]] = {lot_id: [] for lot_id in lot_ids}
    for attempt in database.scalars(
        select(PropagationAttempt)
        .where(PropagationAttempt.vegetative_lot_id.in_(lot_ids))
        .order_by(PropagationAttempt.id.desc())
    ):
        attempts[attempt.vegetative_lot_id].append(attempt)
    details = [
        VegetativeLotDetail(
            **service.lot_response(
                lot, qualifier=qualifiers.get(lot.id, IdentificationQualifier.NONE)
            ).model_dump(),
            attempts=[service.attempt_response(attempt) for attempt in attempts[lot.id]],
        )
        for lot in lots
    ]
    return {
        detail.id: detail for detail in acquisitions.decorate(database, "vegetative_lot", details)
    }


def attempt_details(
    database: Session, attempts: Sequence[PropagationAttempt]
) -> dict[UUID, PropagationAttemptDetail]:
    attempt_ids = [attempt.id for attempt in attempts]
    lots = {
        lot.id: lot
        for lot in database.scalars(
            select(VegetativeLot).where(
                VegetativeLot.id.in_({attempt.vegetative_lot_id for attempt in attempts})
            )
        )
    }
    observations: dict[UUID, list[RootingObservation]] = {item: [] for item in attempt_ids}
    for observation in database.scalars(
        select(RootingObservation)
        .where(RootingObservation.propagation_attempt_id.in_(attempt_ids))
        .order_by(
            RootingObservation.observed_on_year.desc().nulls_last(),
            RootingObservation.observed_on_month.desc().nulls_last(),
            RootingObservation.observed_on_day.desc().nulls_last(),
            RootingObservation.id.desc(),
        )
    ):
        observations[observation.propagation_attempt_id].append(observation)
    receipts = {
        attempt_id: receipt_id
        for attempt_id, receipt_id in database.execute(
            select(OperationReceipt.propagation_attempt_id, OperationReceipt.id).where(
                OperationReceipt.propagation_attempt_id.in_(attempt_ids),
                OperationReceipt.kind == OperationKind.VEGETATIVE_LOT_TO_PROPAGATION_ATTEMPT,
            )
        )
        if attempt_id is not None
    }
    return {
        attempt.id: PropagationAttemptDetail(
            **service.attempt_response(attempt).model_dump(),
            vegetative_lot=service.lot_response(lots[attempt.vegetative_lot_id]),
            operation_receipt_id=receipts.get(attempt.id),
            observations=[
                service.observation_response(observation)
                for observation in observations[attempt.id]
            ],
        )
        for attempt in attempts
    }


def propagation_summaries(
    database: Session, attempts: Sequence[PropagationAttempt]
) -> dict[UUID, CuttingPropagationSummary]:
    offspring: dict[UUID, list[EstablishedCutting]] = {attempt.id: [] for attempt in attempts}
    group_ids: list[UUID] = []
    for model, receipt_column, kind, operation in (
        (Plant, OperationReceipt.plant_id, "plant", OperationKind.PROPAGATION_ATTEMPT_TO_PLANT),
        (
            PlantGroup,
            OperationReceipt.plant_group_id,
            "plant_group",
            OperationKind.PROPAGATION_ATTEMPT_TO_PLANT_GROUP,
        ),
    ):
        for record, receipt_id in database.execute(
            select(model, OperationReceipt.id)
            .outerjoin(
                OperationReceipt,
                (receipt_column == model.id) & (OperationReceipt.kind == operation),
            )
            .where(model.originating_propagation_attempt_id.in_(list(offspring)))
            .order_by(model.id)
        ):
            quantity = None
            if isinstance(record, PlantGroup):
                group_ids.append(record.id)
                if record.quantity_value is not None:
                    quantity = CuttingQuantity(
                        value=record.quantity_value,
                        is_approximate=bool(record.quantity_is_approximate),
                    )
            offspring[record.originating_propagation_attempt_id].append(
                EstablishedCutting(
                    id=record.id,
                    kind=kind,
                    label=record.label,
                    lifecycle=record.lifecycle,
                    quantity=quantity,
                    operation_receipt_id=receipt_id,
                )
            )
    # Count descendants extracted from rooted groups through the existing explicit links.
    extracted: dict[UUID, int] = {}
    if group_ids:
        extracted = {
            group_id: count
            for group_id, count in database.execute(
                select(Plant.originating_plant_group_id, func.count())
                .where(
                    Plant.originating_plant_group_id.in_(group_ids),
                    Plant.lifecycle.not_in(("reversed", "reintegrated")),
                )
                .group_by(Plant.originating_plant_group_id)
            )
            if group_id is not None
        }
    return {attempt.id: _summary(attempt, offspring[attempt.id], extracted) for attempt in attempts}


def _summary(
    attempt: PropagationAttempt, offspring: list[EstablishedCutting], extracted: dict[UUID, int]
) -> CuttingPropagationSummary:
    live = [item for item in offspring if item.lifecycle != "reversed"]
    groups = [item for item in live if item.kind == "plant_group"]
    return CuttingPropagationSummary(
        attempt_id=attempt.id,
        lifecycle=attempt.lifecycle,
        rooted_count=attempt.rooted_count,
        offspring=offspring,
        exact_descendant_count=sum(extracted.get(item.id, 0) for item in groups)
        + sum(
            1
            if item.kind == "plant"
            else item.quantity.value
            if item.quantity and not item.quantity.is_approximate
            else 0
            for item in live
        ),
        approximate_plant_group_count=sum(
            item.quantity is not None and item.quantity.is_approximate for item in groups
        ),
        unknown_plant_group_count=sum(item.quantity is None for item in groups),
    )
