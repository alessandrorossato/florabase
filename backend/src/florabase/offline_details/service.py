"""Set-based reads: a page costs the same number of queries for one record or a hundred."""

from collections.abc import Sequence
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from florabase.acquisitions.model import Acquisition
from florabase.acquisitions.service import details as acquisition_details
from florabase.attachments.model import AttachmentState
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.reconciliation import historical_name_response
from florabase.botanical_identities.service import recorded_names
from florabase.botanical_profiles.service import native_ranges_of, profile_responses
from florabase.collection_photos.model import ExternalImageReference
from florabase.collection_photos.primary import primary_summaries
from florabase.collection_photos.schemas import CollectionPhotoResponse, ExternalImageResponse
from florabase.collection_photos.service import (
    TargetType,
    cover_response,
    identity_covers,
    photos_of,
)
from florabase.cuttings import details as cuttings
from florabase.cuttings.model import PropagationAttempt, VegetativeLot
from florabase.events.model import Event
from florabase.external_botany.service import link_response, links_of
from florabase.harvests.model import Harvest
from florabase.identifications.service import identification_histories
from florabase.moves.service import histories
from florabase.offline_details.schemas import (
    AcquisitionDetails,
    DetailKind,
    EventDetails,
    HarvestDetails,
    IdentityDetails,
    MaterialDetails,
    OfflineDetailsPage,
    OfflineRecordDetails,
    OrderDetails,
    PropagationAttemptDetails,
    SowingDetails,
    SupplierDetails,
    VegetativeLotDetails,
)
from florabase.orders.model import Order
from florabase.orders.service import whole_details
from florabase.plants.model import Plant, PlantGroup
from florabase.propagation.service import propagation_summaries
from florabase.seed_lots.model import SeedLot
from florabase.sowings.germination_service import germination_details
from florabase.sowings.model import Sowing
from florabase.species_articles.service import identity_abouts
from florabase.suppliers.model import Supplier
from florabase.suppliers.service import supplier_details

MODELS: dict[DetailKind, Any] = {
    "plant": Plant,
    "plant_group": PlantGroup,
    "seed_lot": SeedLot,
    "sowing": Sowing,
    "vegetative_lot": VegetativeLot,
    "propagation_attempt": PropagationAttempt,
    "harvest": Harvest,
    "supplier": Supplier,
    "order": Order,
    "acquisition": Acquisition,
    "event": Event,
    "botanical_identity": BotanicalIdentity,
}


def details_page(
    database: Session, kind: DetailKind, after: UUID | None, limit: int, link_ttl_seconds: int
) -> OfflineDetailsPage:
    model = MODELS[kind]
    statement = select(model).order_by(model.id).limit(limit + 1)
    if after is not None:
        statement = statement.where(model.id > after)
    rows = list(database.scalars(statement))
    page = rows[:limit]
    return OfflineDetailsPage(
        items=_details(database, kind, page, link_ttl_seconds) if page else [],
        next_after=page[-1].id if len(rows) > limit else None,
    )


def _details(
    database: Session, kind: DetailKind, rows: Sequence[Any], link_ttl_seconds: int
) -> Sequence[OfflineRecordDetails]:
    ids: list[UUID] = [row.id for row in rows]
    match kind:
        case "plant" | "plant_group" | "seed_lot":
            return _materials(database, kind, ids)
        case "sowing":
            return _sowings(database, rows)
        case "vegetative_lot":
            return _vegetative_lots(database, rows)
        case "propagation_attempt":
            return _propagation_attempts(database, rows)
        case "harvest":
            photos = _photos(database, kind, ids)
            primary = primary_summaries(database, kind, ids)
            return [
                HarvestDetails(id=item, photos=photos[item], primary_photo=primary.get(item))
                for item in ids
            ]
        case "supplier":
            photos = _photos(database, kind, ids)
            suppliers = supplier_details(database, rows)
            return [
                SupplierDetails(id=item, photos=photos[item], detail=suppliers[item])
                for item in ids
            ]
        case "order":
            orders = whole_details(database, ids)
            return [OrderDetails(id=item, detail=orders[item]) for item in ids if item in orders]
        case "acquisition":
            acquisitions = acquisition_details(database, rows)
            return [AcquisitionDetails(id=item, detail=acquisitions[item]) for item in ids]
        case "event":
            photos = _photos(database, kind, ids)
            return [EventDetails(id=item, photos=photos[item]) for item in ids]
        case "botanical_identity":
            return _identities(database, rows, link_ttl_seconds)


def _photos(
    database: Session, kind: TargetType, ids: Sequence[UUID]
) -> dict[UUID, list[CollectionPhotoResponse]]:
    return {
        target_id: [
            ExternalImageResponse.model_validate(item, from_attributes=True)
            if isinstance(item, ExternalImageReference)
            else item
            for item in items
        ]
        for target_id, items in photos_of(database, kind, ids).items()
    }


def _materials(
    database: Session, kind: Literal["plant", "plant_group", "seed_lot"], ids: list[UUID]
) -> list[MaterialDetails]:
    photos = _photos(database, kind, ids)
    primary = primary_summaries(database, kind, ids)
    moves = histories(database, kind, ids)
    identifications = identification_histories(database, kind, ids)
    return [
        MaterialDetails(
            kind=kind,
            id=item,
            photos=photos[item],
            primary_photo=primary.get(item),
            moves=moves[item],
            identifications=identifications[item],
        )
        for item in ids
        # Without one, the record was deleted while this page was being read.
        if item in identifications
    ]


def _sowings(database: Session, rows: Sequence[Sowing]) -> list[SowingDetails]:
    ids = [row.id for row in rows]
    photos = _photos(database, "sowing", ids)
    moves = histories(database, "sowing", ids)
    germination = germination_details(database, rows)
    propagation = propagation_summaries(database, rows)
    return [
        SowingDetails(
            id=item,
            photos=photos[item],
            moves=moves[item],
            germination=germination[item],
            propagation=propagation[item],
        )
        for item in ids
    ]


def _vegetative_lots(
    database: Session, rows: Sequence[VegetativeLot]
) -> list[VegetativeLotDetails]:
    ids = [row.id for row in rows]
    photos = _photos(database, "vegetative_lot", ids)
    primary = primary_summaries(database, "vegetative_lot", ids)
    moves = histories(database, "vegetative_lot", ids)
    identifications = identification_histories(database, "vegetative_lot", ids)
    details = cuttings.lot_details(database, rows)
    return [
        VegetativeLotDetails(
            id=item,
            photos=photos[item],
            primary_photo=primary.get(item),
            moves=moves[item],
            identifications=identifications[item],
            detail=details[item],
        )
        for item in ids
        if item in identifications
    ]


def _propagation_attempts(
    database: Session, rows: Sequence[PropagationAttempt]
) -> list[PropagationAttemptDetails]:
    ids = [row.id for row in rows]
    photos = _photos(database, "propagation_attempt", ids)
    primary = primary_summaries(database, "propagation_attempt", ids)
    details = cuttings.attempt_details(database, rows)
    propagation = cuttings.propagation_summaries(database, rows)
    return [
        PropagationAttemptDetails(
            id=item,
            photos=photos[item],
            primary_photo=primary.get(item),
            detail=details[item],
            propagation=propagation[item],
        )
        for item in ids
    ]


def _identities(
    database: Session, rows: Sequence[BotanicalIdentity], link_ttl_seconds: int
) -> list[IdentityDetails]:
    ids = [row.id for row in rows]
    names = recorded_names(database, ids)
    profiles = profile_responses(database, ids)
    ranges = native_ranges_of(database, ids)
    abouts = identity_abouts(database, rows)
    links = links_of(database, ids)
    covers = identity_covers(database, ids)
    found: list[IdentityDetails] = []
    for row in rows:
        link = links.get(row.id)
        cover, attachment = covers.get(row.id, (None, None))
        found.append(
            IdentityDetails(
                id=row.id,
                names=[historical_name_response(name) for name in names[row.id]],
                profile=profiles.get(row.id),
                native_ranges=ranges[row.id],
                about=abouts[row.id],
                external_taxon_link=None
                if link is None
                else link_response(link, row, link_ttl_seconds),
                cover=None if cover is None else cover_response(cover, attachment),
                cover_hash=attachment.sha256
                if attachment is not None and attachment.state == AttachmentState.ACTIVE
                else None,
            )
        )
    return found
