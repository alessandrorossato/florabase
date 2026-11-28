"""Shared test helper for raw-ORM fixtures that bypass collection create services."""

from sqlalchemy.orm import Session

from florabase.cuttings.model import VegetativeLot
from florabase.identifications.model import (
    Identification,
    IdentificationBasis,
    IdentificationQualifier,
    IdentificationTargetKind,
)
from florabase.identifications.service import create_initial_identification
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot


def attach_initial_identification(
    database: Session,
    record: Plant | PlantGroup | SeedLot | VegetativeLot,
    *,
    basis: IdentificationBasis = IdentificationBasis.UNKNOWN,
    qualifier: IdentificationQualifier = IdentificationQualifier.NONE,
    received_as: bool = False,
) -> Identification:
    """Attach an initial Identification row matching a raw-ORM material record."""
    target_kind: IdentificationTargetKind
    if isinstance(record, Plant):
        target_kind = "plant"
    elif isinstance(record, PlantGroup):
        target_kind = "plant_group"
    elif isinstance(record, SeedLot):
        target_kind = "seed_lot"
    else:
        target_kind = "vegetative_lot"
    return create_initial_identification(
        database,
        target_kind=target_kind,
        target_id=record.id,
        botanical_identity_id=record.botanical_identity_id,
        basis=basis,
        qualifier=qualifier,
        received_as=received_as,
        created_at=record.created_at,
    )
