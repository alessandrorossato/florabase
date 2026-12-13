"""ENTRY-FLOW-001: atomic acquisition orchestration across existing domain services."""

from dataclasses import dataclass
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy.orm import Session

from florabase.acquisitions import service as acquisitions
from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.cuttings.model import VegetativeLot
from florabase.cuttings.schemas import VegetativeLotCreate
from florabase.cuttings.service import create_lot
from florabase.entry.schemas import (
    EntryAcquireRequest,
    EntryAcquireResponse,
    EntryOrderChoice,
    EntrySupplierChoice,
)
from florabase.orders.model import Order
from florabase.orders.schemas import OrderCreate
from florabase.orders.service import create_order
from florabase.plants.model import Plant, PlantGroup
from florabase.plants.schemas import PlantCreate, PlantGroupCreate
from florabase.plants.service import create_plant, create_plant_group
from florabase.quick_add.service import resolve_identity
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import SeedLotCreate
from florabase.seed_lots.service import create_seed_lot
from florabase.suppliers.model import Supplier
from florabase.suppliers.service import create_supplier
from florabase.taxonomy.source import WfoSource


@dataclass(frozen=True)
class EntryError(Exception):
    status: int
    code: str
    message: str


def _resolve_supplier(
    database: Session, choice: EntrySupplierChoice | None
) -> tuple[UUID | None, bool]:
    if choice is None:
        return None, False
    if choice.new is not None:
        created_supplier = create_supplier(database, choice.new)
        return created_supplier.id, True
    assert choice.existing_id is not None
    supplier = database.get(Supplier, choice.existing_id)
    if supplier is None:
        raise EntryError(404, "supplier_not_found", "Supplier not found.")
    return supplier.id, False


def _resolve_order(
    database: Session,
    choice: EntryOrderChoice | None,
    supplier_id: UUID | None,
) -> tuple[UUID | None, bool, UUID | None]:
    """Resolve or create an order; inherits order's supplier when top-level supplier is omitted."""
    if choice is None:
        return None, False, supplier_id
    if choice.new is not None:
        order_payload = OrderCreate.model_validate(
            choice.new.model_dump() | {"supplier_id": supplier_id}
        )
        created_order = create_order(database, order_payload)
        return created_order.id, True, supplier_id
    assert choice.existing_id is not None
    order = database.get(Order, choice.existing_id)
    if order is None:
        raise EntryError(404, "order_not_found", "Order not found.")
    if (
        order.supplier_id is not None
        and supplier_id is not None
        and order.supplier_id != supplier_id
    ):
        raise EntryError(
            409,
            "order_supplier_conflict",
            "Supplier must match the Order Supplier when both are known.",
        )
    effective_supplier_id = supplier_id if supplier_id is not None else order.supplier_id
    return order.id, False, effective_supplier_id


def entry_acquire(
    database: Session,
    payload: EntryAcquireRequest,
    source: WfoSource,
    *,
    actor_user_id: UUID | None = None,
) -> EntryAcquireResponse:
    """Resolve identity/supplier/order/acquisition and create one material in one transaction."""
    resolved = resolve_identity(database, payload.identity, source)
    identity = resolved.identity
    identity_id: UUID = identity.id

    supplier_id, supplier_created = _resolve_supplier(database, payload.supplier)
    order_id, order_created, supplier_id = _resolve_order(database, payload.order, supplier_id)

    material = payload.material
    common = material.model_dump(exclude={"kind"})
    common["botanical_identity_id"] = identity_id
    common["supplier_id"] = supplier_id
    if material.kind in {"seed_lot", "vegetative_lot"}:
        common["order_id"] = order_id

    record: SeedLot | Plant | PlantGroup | VegetativeLot
    try:
        if material.kind == "seed_lot":
            record = create_seed_lot(
                database,
                SeedLotCreate.model_validate(common),
                actor_user_id=actor_user_id,
            )
        elif material.kind == "plant":
            record = create_plant(
                database,
                PlantCreate.model_validate(common),
                actor_user_id=actor_user_id,
            )
        elif material.kind == "plant_group":
            record = create_plant_group(
                database,
                PlantGroupCreate.model_validate(common),
                actor_user_id=actor_user_id,
            )
        else:
            record = create_lot(
                database,
                VegetativeLotCreate.model_validate(common),
                actor_user_id=actor_user_id,
            )
    except ValidationError as error:
        raise EntryError(
            422,
            "invalid_record",
            "; ".join(str(item["msg"]) for item in error.errors()),
        ) from error

    acquisition_id: UUID | None = None
    acquisition_created = False
    if payload.acquisition is not None:
        acquisitions.attach_on_create(
            database,
            material.kind,
            record,
            acquisition_id=payload.acquisition.existing_id,
            acquisition=payload.acquisition.new,
            actor_user_id=actor_user_id,
        )
        acquisition_id = record.acquisition_id
        acquisition_created = payload.acquisition.new is not None

    return EntryAcquireResponse(
        record_kind=material.kind,
        record_id=record.id,
        identity_id=identity_id,
        identity_display_label=format_identity_display_label(
            identity.scientific_name, identity.cultivar_name, identity.cultivar_group
        ),
        identity_created=resolved.created,
        wfo_linked=resolved.wfo_linked,
        supplier_id=supplier_id,
        supplier_created=supplier_created,
        order_id=order_id,
        order_created=order_created,
        acquisition_id=acquisition_id,
        acquisition_created=acquisition_created,
    )
