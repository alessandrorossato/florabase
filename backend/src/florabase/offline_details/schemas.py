"""What each record's own page shows beyond its row in the collection lists."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from florabase.acquisitions.schemas import AcquisitionDetail
from florabase.botanical_identities.schemas import IdentityHistoricalNameResponse
from florabase.botanical_profiles.schemas import (
    BotanicalNativeRangeResponse,
    BotanicalProfileResponse,
)
from florabase.collection_photos.schemas import (
    BotanicalIdentityCoverResponse,
    CollectionPhotoResponse,
    PrimaryPhotoResponse,
)
from florabase.cuttings.schemas import (
    CuttingPropagationSummary,
    PropagationAttemptDetail,
    VegetativeLotDetail,
)
from florabase.external_botany.schemas import ExternalTaxonLinkResponse
from florabase.identifications.schemas import IdentificationHistoryResponse
from florabase.moves.schemas import MoveHistoryResponse
from florabase.orders.schemas import OrderDetailResponse
from florabase.propagation.schemas import SowingPropagationSummary
from florabase.sowings.germination_schemas import SowingGerminationDetail
from florabase.species_articles.schemas import IdentityAboutResponse
from florabase.suppliers.schemas import SupplierDetailResponse

DetailKind = Literal[
    "plant",
    "plant_group",
    "seed_lot",
    "sowing",
    "vegetative_lot",
    "propagation_attempt",
    "harvest",
    "supplier",
    "order",
    "acquisition",
    "event",
    "botanical_identity",
]


class _Details(BaseModel):
    id: UUID


class _PhotoDetails(_Details):
    photos: list[CollectionPhotoResponse]


class MaterialDetails(_PhotoDetails):
    kind: Literal["plant", "plant_group", "seed_lot"]
    primary_photo: PrimaryPhotoResponse | None
    moves: MoveHistoryResponse
    identifications: IdentificationHistoryResponse


class SowingDetails(_PhotoDetails):
    kind: Literal["sowing"] = "sowing"
    moves: MoveHistoryResponse
    germination: SowingGerminationDetail
    propagation: SowingPropagationSummary


class VegetativeLotDetails(_PhotoDetails):
    kind: Literal["vegetative_lot"] = "vegetative_lot"
    primary_photo: PrimaryPhotoResponse | None
    moves: MoveHistoryResponse
    identifications: IdentificationHistoryResponse
    detail: VegetativeLotDetail


class PropagationAttemptDetails(_PhotoDetails):
    kind: Literal["propagation_attempt"] = "propagation_attempt"
    primary_photo: PrimaryPhotoResponse | None
    detail: PropagationAttemptDetail
    propagation: CuttingPropagationSummary


class HarvestDetails(_PhotoDetails):
    kind: Literal["harvest"] = "harvest"
    primary_photo: PrimaryPhotoResponse | None


class SupplierDetails(_PhotoDetails):
    kind: Literal["supplier"] = "supplier"
    detail: SupplierDetailResponse


class OrderDetails(_Details):
    kind: Literal["order"] = "order"
    # With all of its lots, whatever their number.
    detail: OrderDetailResponse


class AcquisitionDetails(_Details):
    kind: Literal["acquisition"] = "acquisition"
    detail: AcquisitionDetail


class EventDetails(_PhotoDetails):
    kind: Literal["event"] = "event"


class IdentityDetails(_Details):
    kind: Literal["botanical_identity"] = "botanical_identity"
    names: list[IdentityHistoricalNameResponse]
    # Null when the identity has none, which its own endpoint answers with 404.
    profile: BotanicalProfileResponse | None
    native_ranges: list[BotanicalNativeRangeResponse]
    about: IdentityAboutResponse
    external_taxon_link: ExternalTaxonLinkResponse | None
    cover: BotanicalIdentityCoverResponse | None
    # The cover's address stays the same when its image changes; this does not.
    cover_hash: str | None


OfflineRecordDetails = Annotated[
    MaterialDetails
    | SowingDetails
    | VegetativeLotDetails
    | PropagationAttemptDetails
    | HarvestDetails
    | SupplierDetails
    | OrderDetails
    | AcquisitionDetails
    | EventDetails
    | IdentityDetails,
    Field(discriminator="kind"),
]


class OfflineDetailsPage(BaseModel):
    items: list[OfflineRecordDetails]
    # The id to continue after; null on the last page.
    next_after: UUID | None
