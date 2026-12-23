from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid7

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, aliased
from sqlalchemy.sql import Select

from florabase.acquisitions.service import decorate as decorate_acquisitions
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import BotanicalIdentityResponse
from florabase.botanical_identities.service import get_active_botanical_identity
from florabase.collection_photos.primary import primary_summaries
from florabase.geographic_places.model import GeographicPlace
from florabase.geographic_places.service import display_path as geographic_display_path
from florabase.geographic_places.service import list_geographic_places
from florabase.identifications.model import (
    IdentificationBasis,
    IdentificationQualifier,
    IdentificationTargetKind,
)
from florabase.identifications.service import (
    EXTERNAL_SEED_LOT_ORIGINS,
    append_identification_on_update,
    create_initial_identification,
    current_qualifier_for_target,
    current_qualifiers_for_targets,
    default_initial_basis_and_received,
)
from florabase.lineage.service import lock_lineage_writes, validate_producer_assignment
from florabase.locations.model import Location
from florabase.locations.schemas import LocationUsageScope
from florabase.locations.service import (
    LocationIntegrityError,
    LocationNotFoundError,
    list_locations,
    require_location_for_scope,
    validate_location_scope,
)
from florabase.locations.service import display_path as location_display_path
from florabase.moves.edits import keep_omitted_location, record_edit_move
from florabase.orders.model import Order
from florabase.plants.model import Plant, PlantGroup
from florabase.provenance_sites.model import ProvenanceSite
from florabase.provenance_sites.schemas import ProvenanceSiteSummary
from florabase.provenance_sites.service import responses as provenance_site_responses
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import (
    BotanicalIdentitySummary,
    GeographicPlaceSummary,
    LocationSummary,
    OrderSummary,
    PartialDate,
    ProducerPlantGroupSummary,
    ProducerPlantSummary,
    SeedLotCreate,
    SeedLotCrossSummary,
    SeedLotResponse,
    SeedLotUpdate,
    SeedQuantity,
    SupplierSummary,
)
from florabase.suppliers.model import Supplier


@dataclass(frozen=True)
class SeedLotReferenceNotFoundError(Exception):
    code: str
    message: str


@dataclass(frozen=True)
class SeedLotDomainConflictError(Exception):
    code: str
    message: str


@dataclass(frozen=True)
class SeedLotProjection:
    seed_lot: SeedLot
    botanical_identity: BotanicalIdentity
    supplier: Supplier | None
    material_provenance: GeographicPlace | None
    location: Location | None
    producer_plant: Plant | None = None
    producer_plant_identity: BotanicalIdentity | None = None
    producer_plant_group: PlantGroup | None = None
    producer_plant_group_identity: BotanicalIdentity | None = None
    provenance_site: ProvenanceSite | None = None


def _require_references(
    database: Session, payload: SeedLotCreate | SeedLotUpdate
) -> tuple[
    BotanicalIdentity,
    Supplier | None,
    GeographicPlace | None,
    ProvenanceSite | None,
    Location | None,
    Plant | None,
    PlantGroup | None,
]:
    botanical_identity = get_active_botanical_identity(database, payload.botanical_identity_id)
    if botanical_identity is None:
        raise SeedLotReferenceNotFoundError(
            "botanical_identity_not_found", "Botanical identity not found"
        )
    if payload.order_id is not None:
        order = database.scalar(
            select(Order)
            .where(Order.id == payload.order_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if order is None:
            raise SeedLotReferenceNotFoundError("order_not_found", "Order not found")
        if payload.source_kind.value not in {"purchased", "purchased_fruit"}:
            raise SeedLotDomainConflictError(
                "order_source_conflict",
                "Only purchased or purchased-fruit SeedLots can link to an Order",
            )
        if (
            order.supplier_id is not None
            and payload.supplier_id is not None
            and order.supplier_id != payload.supplier_id
        ):
            raise SeedLotDomainConflictError(
                "order_supplier_conflict",
                "SeedLot Supplier must match the Order Supplier when both are known",
            )
    supplier = database.get(Supplier, payload.supplier_id) if payload.supplier_id else None
    if payload.supplier_id is not None and supplier is None:
        raise SeedLotReferenceNotFoundError("supplier_not_found", "Supplier not found")
    place = (
        database.get(GeographicPlace, payload.material_provenance_place_id)
        if payload.material_provenance_place_id
        else None
    )
    if payload.material_provenance_place_id is not None and place is None:
        raise SeedLotReferenceNotFoundError(
            "geographic_place_not_found", "Geographic place not found"
        )
    site = (
        database.get(ProvenanceSite, payload.provenance_site_id)
        if payload.provenance_site_id
        else None
    )
    if payload.provenance_site_id is not None and site is None:
        raise SeedLotReferenceNotFoundError("provenance_site_not_found", "ProvenanceSite not found")
    try:
        location = require_location_for_scope(
            database, payload.location_id, LocationUsageScope.SEED_LOTS
        )
    except LocationNotFoundError as error:
        raise SeedLotReferenceNotFoundError("location_not_found", "Location not found") from error
    except LocationIntegrityError as error:
        raise SeedLotDomainConflictError(error.code, error.message) from error
    producer_plant = (
        database.get(Plant, payload.producer_plant_id) if payload.producer_plant_id else None
    )
    if payload.producer_plant_id is not None and producer_plant is None:
        raise SeedLotReferenceNotFoundError("producer_plant_not_found", "Producer Plant not found")
    producer_group = (
        database.get(PlantGroup, payload.producer_plant_group_id)
        if payload.producer_plant_group_id
        else None
    )
    if payload.producer_plant_group_id is not None and producer_group is None:
        raise SeedLotReferenceNotFoundError(
            "producer_plant_group_not_found", "Producer PlantGroup not found"
        )
    return botanical_identity, supplier, place, site, location, producer_plant, producer_group


def _partial_date_values(prefix: str, value: PartialDate | None) -> dict[str, object]:
    return {
        f"{prefix}_precision": value.precision.value if value else None,
        f"{prefix}_year": value.year if value else None,
        f"{prefix}_month": value.month if value else None,
        f"{prefix}_day": value.day if value else None,
    }


def _quantity_values(value: SeedQuantity | None) -> dict[str, object]:
    return {
        "quantity_kind": value.kind.value if value else None,
        "quantity_value": value.value if value else None,
        "quantity_unit": value.unit.value if value and value.unit else None,
        "quantity_is_approximate": value.is_approximate if value else None,
    }


def _write_values(payload: SeedLotCreate | SeedLotUpdate) -> dict[str, object]:
    values: dict[str, object] = {
        "botanical_identity_id": payload.botanical_identity_id,
        "label": payload.label,
        "source_kind": payload.source_kind.value,
        "source_detail": payload.source_detail,
        "producer_plant_id": payload.producer_plant_id,
        "producer_plant_group_id": payload.producer_plant_group_id,
        "supplier_id": payload.supplier_id,
        "order_id": payload.order_id,
        "material_provenance_place_id": payload.material_provenance_place_id,
        "provenance_site_id": payload.provenance_site_id,
        "location_id": payload.location_id,
        "lifecycle": payload.lifecycle.value,
        "notes": payload.notes,
    }
    values.update(_partial_date_values("acquisition_date", payload.acquisition_date))
    values.update(_partial_date_values("harvest_date", payload.harvest_date))
    values.update(
        _partial_date_values("expected_viability_until", payload.expected_viability_until)
    )
    values.update(_quantity_values(payload.quantity))
    return values


def _resolve_initial_seed_lot_identification(
    database: Session,
    seed_lot: SeedLot,
    *,
    initial_basis: IdentificationBasis | None,
    initial_qualifier: IdentificationQualifier | None,
    initial_received_as: bool | None,
) -> tuple[IdentificationBasis, IdentificationQualifier, bool]:
    if initial_basis is not None:
        return (
            initial_basis,
            initial_qualifier or IdentificationQualifier.NONE,
            bool(initial_received_as) if initial_received_as is not None else False,
        )
    if seed_lot.source_kind == "collection_produced" and (
        seed_lot.producer_plant_id is not None or seed_lot.producer_plant_group_id is not None
    ):
        producer: Plant | PlantGroup | None
        producer_kind: IdentificationTargetKind
        if seed_lot.producer_plant_id is not None:
            producer = database.get(Plant, seed_lot.producer_plant_id)
            producer_kind = "plant"
        else:
            assert seed_lot.producer_plant_group_id is not None
            producer = database.get(PlantGroup, seed_lot.producer_plant_group_id)
            producer_kind = "plant_group"
        if (
            producer is not None
            and producer.botanical_identity_id == seed_lot.botanical_identity_id
        ):
            return (
                IdentificationBasis.LINEAGE_DEFAULT,
                current_qualifier_for_target(database, producer_kind, producer.id),
                False,
            )
        return IdentificationBasis.UNKNOWN, IdentificationQualifier.NONE, False
    basis, received_as = default_initial_basis_and_received(
        is_external_receipt=seed_lot.source_kind in EXTERNAL_SEED_LOT_ORIGINS,
        is_lineage_derived=False,
    )
    return basis, IdentificationQualifier.NONE, received_as


def create_seed_lot(
    database: Session,
    payload: SeedLotCreate,
    *,
    initial_basis: IdentificationBasis | None = None,
    initial_qualifier: IdentificationQualifier | None = None,
    initial_received_as: bool | None = None,
    actor_user_id: UUID | None = None,
) -> SeedLot:
    if payload.lifecycle.value == "reversed":
        raise SeedLotDomainConflictError(
            "reversed_lifecycle_immutable",
            "Reversed lifecycle is assigned only by conversion reversal",
        )
    lock_lineage_writes(database)
    _lock_new_producers(database, payload)
    _require_references(database, payload)
    seed_lot = SeedLot(id=uuid7(), cross_id=payload.cross_id, **_write_values(payload))
    validate_producer_assignment(
        database, seed_lot.id, payload.producer_plant_id, payload.producer_plant_group_id
    )
    _validate_cross(database, seed_lot.id, payload, payload.cross_id)
    database.add(seed_lot)
    database.flush()
    _refresh_crosses(database, payload.cross_id)
    basis, qualifier, received_as = _resolve_initial_seed_lot_identification(
        database,
        seed_lot,
        initial_basis=initial_basis,
        initial_qualifier=initial_qualifier,
        initial_received_as=initial_received_as,
    )
    create_initial_identification(
        database,
        target_kind="seed_lot",
        target_id=seed_lot.id,
        botanical_identity_id=seed_lot.botanical_identity_id,
        basis=basis,
        qualifier=qualifier,
        received_as=received_as,
        created_at=seed_lot.created_at,
        created_by_user_id=actor_user_id,
    )
    return seed_lot


def _validate_cross(
    database: Session,
    seed_lot_id: UUID,
    payload: SeedLotCreate | SeedLotUpdate,
    cross_id: UUID | None,
) -> None:
    """CROSS-001: the cross's seed parent is the producer and its pollen line stays acyclic."""
    if cross_id is None:
        return
    from florabase.crosses.service import (
        CrossConflictError,
        CrossNotFoundError,
        validate_seed_lot_cross,
    )

    try:
        validate_seed_lot_cross(
            database,
            seed_lot_id=seed_lot_id,
            cross_id=cross_id,
            producer_plant_id=payload.producer_plant_id,
            producer_plant_group_id=payload.producer_plant_group_id,
        )
    except CrossNotFoundError as error:
        raise SeedLotReferenceNotFoundError(error.code, error.message) from error
    except CrossConflictError as error:
        raise SeedLotDomainConflictError(error.code, error.message) from error


def _refresh_crosses(database: Session, *cross_ids: UUID | None) -> None:
    from florabase.crosses.service import refresh_status

    for cross_id in dict.fromkeys(cross_ids):
        if cross_id is not None:
            refresh_status(database, cross_id)


def assign_location(seed_lot: SeedLot, location: Location | None) -> None:
    """Assign a scope-validated Location without altering origin, quantity or lifecycle."""
    if location is not None:
        validate_location_scope(location, LocationUsageScope.SEED_LOTS)
    seed_lot.location_id = location.id if location else None
    seed_lot.updated_at = datetime.now(UTC)


def update_seed_lot(
    database: Session,
    seed_lot: SeedLot,
    payload: SeedLotUpdate,
    *,
    actor_user_id: UUID | None = None,
) -> SeedLot:
    lock_lineage_writes(database)
    database.refresh(seed_lot, with_for_update=True)
    previous_cross_id = seed_lot.cross_id
    cross_id = payload.cross_id if "cross_id" in payload.model_fields_set else previous_cross_id
    payload = keep_omitted_location(payload, seed_lot.location_id)
    previous_identity_id = seed_lot.botanical_identity_id
    from florabase.harvests.conversion_model import HarvestSeedLotConversion

    converted = database.scalar(
        select(HarvestSeedLotConversion.id).where(
            HarvestSeedLotConversion.seed_lot_id == seed_lot.id
        )
    )
    if converted and (
        payload.source_kind.value,
        payload.producer_plant_id,
        payload.producer_plant_group_id,
    ) != (seed_lot.source_kind, seed_lot.producer_plant_id, seed_lot.producer_plant_group_id):
        raise SeedLotDomainConflictError(
            "harvest_conversion_origin_immutable",
            "Production origin from harvested seeds cannot be changed",
        )
    if (seed_lot.lifecycle == "reversed") != (payload.lifecycle.value == "reversed"):
        raise SeedLotDomainConflictError(
            "reversed_lifecycle_immutable",
            "Reversed lifecycle is assigned only by conversion reversal and cannot be changed",
        )
    _lock_new_producers(database, payload, seed_lot)
    location = _require_references(database, payload)[4]
    validate_producer_assignment(
        database, seed_lot.id, payload.producer_plant_id, payload.producer_plant_group_id
    )
    _validate_cross(database, seed_lot.id, payload, cross_id)
    previous_location_id = seed_lot.location_id
    for field, value in _write_values(payload).items():
        if field != "location_id":
            setattr(seed_lot, field, value)
    seed_lot.cross_id = cross_id
    assign_location(seed_lot, location)
    database.flush()
    _refresh_crosses(database, previous_cross_id, cross_id)
    record_edit_move(
        database,
        kind="seed_lot",
        record_id=seed_lot.id,
        from_location_id=previous_location_id,
        to_location_id=seed_lot.location_id,
        correction=payload.location_correction,
        actor_user_id=actor_user_id,
    )
    if seed_lot.botanical_identity_id != previous_identity_id:
        append_identification_on_update(
            database,
            target_kind="seed_lot",
            target_id=seed_lot.id,
            botanical_identity_id=seed_lot.botanical_identity_id,
            created_by_user_id=actor_user_id,
        )
    return seed_lot


def _projection_statement() -> Select[
    tuple[
        SeedLot,
        BotanicalIdentity,
        Supplier,
        GeographicPlace,
        Location,
        Plant,
        BotanicalIdentity,
        PlantGroup,
        BotanicalIdentity,
        ProvenanceSite,
    ]
]:
    supplier = aliased(Supplier)
    place = aliased(GeographicPlace)
    site = aliased(ProvenanceSite)
    location = aliased(Location)
    producer_plant = aliased(Plant)
    producer_plant_identity = aliased(BotanicalIdentity)
    producer_group = aliased(PlantGroup)
    producer_group_identity = aliased(BotanicalIdentity)
    return (
        select(
            SeedLot,
            BotanicalIdentity,
            supplier,
            place,
            location,
            producer_plant,
            producer_plant_identity,
            producer_group,
            producer_group_identity,
            site,
        )
        .join(BotanicalIdentity, BotanicalIdentity.id == SeedLot.botanical_identity_id)
        .outerjoin(supplier, supplier.id == SeedLot.supplier_id)
        .outerjoin(place, place.id == SeedLot.material_provenance_place_id)
        .outerjoin(location, location.id == SeedLot.location_id)
        .outerjoin(producer_plant, producer_plant.id == SeedLot.producer_plant_id)
        .outerjoin(
            producer_plant_identity,
            producer_plant_identity.id == producer_plant.botanical_identity_id,
        )
        .outerjoin(producer_group, producer_group.id == SeedLot.producer_plant_group_id)
        .outerjoin(
            producer_group_identity,
            producer_group_identity.id == producer_group.botanical_identity_id,
        )
        .outerjoin(site, site.id == SeedLot.provenance_site_id)
    )


def get_seed_lot(database: Session, seed_lot_id: UUID) -> SeedLotProjection | None:
    row = database.execute(_projection_statement().where(SeedLot.id == seed_lot_id)).one_or_none()
    return SeedLotProjection(*row) if row is not None else None


def list_seed_lots(
    database: Session, botanical_identity_id: UUID | None = None
) -> list[SeedLotProjection]:
    statement = _projection_statement()
    if botanical_identity_id is not None:
        statement = statement.where(SeedLot.botanical_identity_id == botanical_identity_id)
    statement = statement.order_by(
        case((SeedLot.lifecycle == "active", 0), else_=1),
        func.lower(BotanicalIdentity.scientific_name),
        func.lower(BotanicalIdentity.cultivar_name).nulls_first(),
        func.lower(SeedLot.label).nulls_first(),
        SeedLot.id,
    )
    return [SeedLotProjection(*row) for row in database.execute(statement)]


def _partial_date(seed_lot: SeedLot, prefix: str) -> PartialDate | None:
    precision = getattr(seed_lot, f"{prefix}_precision")
    if precision is None:
        return None
    return PartialDate(
        precision=precision,
        year=getattr(seed_lot, f"{prefix}_year"),
        month=getattr(seed_lot, f"{prefix}_month"),
        day=getattr(seed_lot, f"{prefix}_day"),
    )


def _quantity(seed_lot: SeedLot) -> SeedQuantity | None:
    if seed_lot.quantity_kind is None:
        return None
    assert isinstance(seed_lot.quantity_value, Decimal)
    assert seed_lot.quantity_is_approximate is not None
    return SeedQuantity(
        kind=seed_lot.quantity_kind,
        value=seed_lot.quantity_value,
        unit=seed_lot.quantity_unit,
        is_approximate=seed_lot.quantity_is_approximate,
    )


def _cross_summaries(database: Session, cross_ids: list[UUID]) -> dict[UUID, SeedLotCrossSummary]:
    if not cross_ids:
        return {}
    from florabase.crosses.model import Cross
    from florabase.lineage.service import cross_evidence

    crosses = list(database.scalars(select(Cross).where(Cross.id.in_(set(cross_ids)))))
    result: dict[UUID, SeedLotCrossSummary] = {}
    for cross_id, item in cross_evidence(database, crosses).items():
        parent = item.pollen_parent
        result[cross_id] = SeedLotCrossSummary(
            id=item.id,
            code=item.code,
            occurred_on=item.occurred_on,
            status=item.status,
            pollen_kind=item.pollen_kind,
            pollen_parent_kind=parent.kind if parent else None,
            pollen_parent_id=parent.id if parent else None,
            pollen_label=(
                parent.label
                if parent
                else item.external_parent.name
                if item.external_parent
                else None
            ),
        )
    return result


def responses(database: Session, projections: list[SeedLotProjection]) -> list[SeedLotResponse]:
    from florabase.harvests.conversion_model import HarvestSeedLotConversion

    conversion_by_lot: dict[UUID, UUID] = {}
    if projections:
        for lot_id, conversion_id in database.execute(
            select(HarvestSeedLotConversion.seed_lot_id, HarvestSeedLotConversion.id).where(
                HarvestSeedLotConversion.seed_lot_id.in_([item.seed_lot.id for item in projections])
            )
        ):
            conversion_by_lot[lot_id] = conversion_id
    from florabase.orders.service import ordered_on

    order_ids = {item.seed_lot.order_id for item in projections if item.seed_lot.order_id}
    orders = (
        {
            order.id: order
            for order in database.scalars(select(Order).where(Order.id.in_(order_ids)))
        }
        if order_ids
        else {}
    )
    lot_ids = [item.seed_lot.id for item in projections]
    cross_by_id = _cross_summaries(
        database, [item.seed_lot.cross_id for item in projections if item.seed_lot.cross_id]
    )
    primary_by_id = primary_summaries(database, "seed_lot", lot_ids)
    qualifiers_by_id = current_qualifiers_for_targets(database, "seed_lot", lot_ids)
    places = (
        list_geographic_places(database)
        if any(item.material_provenance for item in projections)
        else []
    )
    locations = (
        {location.id: location for location in list_locations(database)}
        if any(item.location for item in projections)
        else {}
    )
    place_by_id = {place.id: place for place in places}
    site_models = list(
        {
            item.provenance_site.id: item.provenance_site
            for item in projections
            if item.provenance_site
        }.values()
    )
    site_by_id = (
        {
            response.id: response
            for response in provenance_site_responses(database, site_models, places=places or None)
        }
        if site_models
        else {}
    )
    result: list[SeedLotResponse] = []
    for item in projections:
        seed_lot = item.seed_lot
        botanical = BotanicalIdentityResponse.from_model(item.botanical_identity)
        result.append(
            SeedLotResponse(
                id=seed_lot.id,
                harvest_conversion_id=conversion_by_lot.get(seed_lot.id),
                primary_photo=primary_by_id.get(seed_lot.id),
                botanical_identity_id=seed_lot.botanical_identity_id,
                botanical_identity=BotanicalIdentitySummary(
                    id=botanical.id, display_label=botanical.display_label
                ),
                identification_qualifier=qualifiers_by_id.get(
                    seed_lot.id, IdentificationQualifier.NONE
                ),
                label=seed_lot.label,
                source_kind=seed_lot.source_kind,
                source_detail=seed_lot.source_detail,
                producer_plant_id=seed_lot.producer_plant_id,
                producer_plant=(
                    ProducerPlantSummary(
                        id=item.producer_plant.id,
                        label=item.producer_plant.label,
                        lifecycle=item.producer_plant.lifecycle,
                        botanical_identity=BotanicalIdentitySummary(
                            id=item.producer_plant_identity.id,
                            display_label=BotanicalIdentityResponse.from_model(
                                item.producer_plant_identity
                            ).display_label,
                        ),
                    )
                    if item.producer_plant and item.producer_plant_identity
                    else None
                ),
                cross_id=seed_lot.cross_id,
                cross=cross_by_id.get(seed_lot.cross_id) if seed_lot.cross_id else None,
                producer_plant_group_id=seed_lot.producer_plant_group_id,
                producer_plant_group=(
                    ProducerPlantGroupSummary(
                        id=item.producer_plant_group.id,
                        label=item.producer_plant_group.label,
                        lifecycle=item.producer_plant_group.lifecycle,
                        botanical_identity=BotanicalIdentitySummary(
                            id=item.producer_plant_group_identity.id,
                            display_label=BotanicalIdentityResponse.from_model(
                                item.producer_plant_group_identity
                            ).display_label,
                        ),
                    )
                    if item.producer_plant_group and item.producer_plant_group_identity
                    else None
                ),
                order_id=seed_lot.order_id,
                order=OrderSummary(
                    id=orders[seed_lot.order_id].id,
                    order_reference=orders[seed_lot.order_id].order_reference,
                    ordered_on=ordered_on(orders[seed_lot.order_id]),
                )
                if seed_lot.order_id in orders
                else None,
                supplier_id=seed_lot.supplier_id,
                supplier=(
                    SupplierSummary(id=item.supplier.id, name=item.supplier.name)
                    if item.supplier
                    else None
                ),
                material_provenance_place_id=seed_lot.material_provenance_place_id,
                material_provenance=(
                    GeographicPlaceSummary(
                        id=item.material_provenance.id,
                        display_path=geographic_display_path(item.material_provenance, place_by_id),
                    )
                    if item.material_provenance
                    else None
                ),
                provenance_site_id=seed_lot.provenance_site_id,
                provenance_site=(
                    ProvenanceSiteSummary.model_validate(
                        site_by_id[item.provenance_site.id].model_dump()
                    )
                    if item.provenance_site
                    else None
                ),
                acquisition_date=_partial_date(seed_lot, "acquisition_date"),
                harvest_date=_partial_date(seed_lot, "harvest_date"),
                quantity=_quantity(seed_lot),
                expected_viability_until=_partial_date(seed_lot, "expected_viability_until"),
                location_id=seed_lot.location_id,
                location=(
                    LocationSummary(
                        id=item.location.id,
                        display_path=location_display_path(item.location, locations),
                    )
                    if item.location
                    else None
                ),
                lifecycle=seed_lot.lifecycle,
                notes=seed_lot.notes,
                created_at=seed_lot.created_at,
                updated_at=seed_lot.updated_at,
            )
        )
    return list(decorate_acquisitions(database, "seed_lot", result))


def _lock_new_producers(
    database: Session, payload: SeedLotCreate | SeedLotUpdate, existing: SeedLot | None = None
) -> None:
    for model, field in ((PlantGroup, "producer_plant_group_id"), (Plant, "producer_plant_id")):
        producer_id = getattr(payload, field)
        if producer_id is None or (
            existing is not None and producer_id == getattr(existing, field)
        ):
            continue
        producer = database.scalar(
            select(model)
            .where(model.id == producer_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        assert producer is None or isinstance(producer, (Plant, PlantGroup))
        if producer is not None and producer.lifecycle in {"reversed", "reintegrated"}:
            raise SeedLotReferenceNotFoundError(
                "producer_is_historical",
                "A reversed or reintegrated record cannot produce a new SeedLot",
            )
