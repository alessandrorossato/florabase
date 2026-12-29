"""TEST-DATA-001 golden dataset runtime; generates isolated copies in disposable PostgreSQL only."""

from __future__ import annotations

import argparse
import asyncio
import atexit
import fcntl
import hashlib
import io
import json
import os
import random
import re
import resource
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from collections import Counter
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta, tzinfo
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from typing import Any, ClassVar, NoReturn
from urllib.parse import urlsplit
from uuid import UUID

import golden_plan
import httpx
import review_dataset_v5 as v5
import uat_fixture as v4
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import UploadFile
from PIL import Image, ImageDraw
from sqlalchemy import Table, create_engine, event, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session
from starlette.datastructures import Headers

from florabase.acquisitions import service as acquisitions_service
from florabase.acquisitions.model import Acquisition
from florabase.acquisitions.schemas import AcquisitionCreate
from florabase.application_settings.model import ApplicationSettings
from florabase.attachments.model import Attachment
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.dependencies import AuthenticatedActor
from florabase.auth.model import User
from florabase.auth.service import bootstrap_owner
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.reconciliation import correct_accepted_name
from florabase.botanical_identities.schemas import (
    AcceptedNameCorrectionWrite,
    BotanicalIdentityUpdate,
)
from florabase.botanical_identities.service import (
    list_botanical_identities,
    update_botanical_identity,
)
from florabase.botanical_profiles import enrichment as profile_enrichment
from florabase.botanical_profiles.model import BotanicalProfileNativeRange
from florabase.botanical_profiles.schemas import ProfileFieldApplyRequest
from florabase.bulk import service as bulk
from florabase.bulk.schemas import (
    BulkLocationApplyRequest,
    BulkLocationPreviewRequest,
    BulkPrecondition,
    BulkReference,
)
from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset
from florabase.collection_photos.schemas import (
    ExternalCoverWrite,
    PrimaryPhotoSelection,
)
from florabase.collection_photos.service import (
    set_external_identity_cover,
    set_local_identity_cover,
)
from florabase.collection_views.dashboard import overview
from florabase.core.config import Environment, Settings, get_settings
from florabase.crosses import service as crosses_service
from florabase.crosses.model import Cross, ExternalParent
from florabase.crosses.schemas import CrossCreate, ExternalParentWrite
from florabase.cuttings import service as cuttings
from florabase.cuttings.model import (
    PropagationAttempt,
    RootingObservation,
    VegetativeLot,
)
from florabase.cuttings.schemas import (
    AttemptCreate,
    EstablishPlant,
    EstablishPlantGroup,
    PropagationAttemptUpdate,
    RootingObservationWrite,
    VegetativeLotCreate,
    VegetativeLotUpdate,
)
from florabase.db.base import Base
from florabase.db.session import get_engine
from florabase.enrichment_sources import state as enrichment_state
from florabase.events.model import Event, EventKind, MeasurementCorrection
from florabase.events.schemas import EventUpdate, TransferCreate
from florabase.events.service import update_event
from florabase.external_botany import occurrence_grid
from florabase.external_botany import service as external_botany
from florabase.external_botany.model import ExternalTaxonLink, OccurrenceDensityGrid
from florabase.external_botany.provider import GbifBotanicalProvider
from florabase.external_botany.service import confirm_link
from florabase.field_captures import service as field_captures_service
from florabase.field_captures.model import FieldCaptureDraft
from florabase.field_captures.schemas import FieldCaptureDraftCreate
from florabase.harvests import conversion_service
from florabase.harvests.conversion_model import HarvestSeedLotConversion
from florabase.harvests.conversion_schemas import ConversionCreate
from florabase.harvests.inventory_model import HarvestMaterialDisposition
from florabase.harvests.inventory_schemas import DispositionCreate
from florabase.harvests.inventory_service import list_inventory, record_disposition
from florabase.history.schemas import HistoryCategory
from florabase.history.service import list_history
from florabase.identifications import service as identifications_service
from florabase.identifications.model import Identification
from florabase.identifications.schemas import IdentificationCreate
from florabase.lineage.service import ancestry, lineage
from florabase.locations.model import Location
from florabase.locations.service import list_locations
from florabase.media import copies as media_copies
from florabase.media.schemas import AssetMetadataWrite, AssetUpdate, ExternalAssetCreate
from florabase.moves import service as moves_service
from florabase.native_range_enrichment import service as enrichment
from florabase.native_range_enrichment.model import (
    NativeRangeApplication,
    NativeRangeProposal,
    WcvpLink,
)
from florabase.native_range_enrichment.schemas import ApplyWrite
from florabase.native_range_enrichment.snapshot import (
    DISTRIBUTION_FIELDS,
    NAMES_FIELDS,
)
from florabase.native_range_enrichment.snapshot import build_index as build_wcvp_index
from florabase.native_range_enrichment.source import (
    SourceMetadata,
    WcvpSource,
    WcvpVersion,
)
from florabase.plants.model import Plant, PlantGroup
from florabase.propagation import reversal
from florabase.propagation import service as propagation
from florabase.propagation.schemas import (
    PlantFromSowingCreate,
    PlantGroupFromSowingCreate,
    SeedLotSowingTransitionCreate,
)
from florabase.provenance_sites.model import ProvenanceSite
from florabase.provenance_sites.service import collection_provenance_map
from florabase.saved_views.model import SavedView
from florabase.saved_views.schemas import SavedViewCreate
from florabase.saved_views.service import create_view
from florabase.schedule.model import ScheduledActivity, ScheduleRoutine
from florabase.schedule.schemas import ScheduleComplete, ScheduleUpdate
from florabase.search.schemas import SearchKind
from florabase.search.service import SearchFilters
from florabase.search.service import search as global_search
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import PartialDate
from florabase.sowings.model import Sowing
from florabase.species_articles import service as species_articles_service
from florabase.species_articles import taxa as species_articles_taxa
from florabase.species_articles.fetch import FetchedArticle
from florabase.species_articles.model import TaxonSummary
from florabase.species_articles.parser import ArticleSection
from florabase.species_articles.schemas import IdentityNotesPut
from florabase.suppliers.model import Supplier
from florabase.taxonomy import service as taxonomy
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyLinkWrite
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CHECKSUM as WFO_CHECKSUM
from florabase.taxonomy.source import WfoMetadata, WfoSource

LEDGER = ".golden-dataset.json"
COPY_ROOT = Path("/tmp/florabase-golden")
# COPY_NAME can never match this directory and retirement removes only COPY_ROOT/<name>.
LOCK_ROOT = COPY_ROOT / ".locks"
COPY_NAME = re.compile(r"golden_[a-z0-9_]{1,40}")
OWNER_PASSWORD = "disposable-golden-owner-password"
MODELS: dict[str, type[Base]] = {
    **v5.MODELS,
    "acquisition": Acquisition,
    "conversion": HarvestSeedLotConversion,
    "cover": BotanicalIdentityCoverImage,
    "cross": Cross,
    "disposition": HarvestMaterialDisposition,
    "external_parent": ExternalParent,
    "field_capture_draft": FieldCaptureDraft,
    "identification": Identification,
    "routine": ScheduleRoutine,
    "saved_view": SavedView,
    "taxon": ExternalTaxonLink,
    "wfo_link": WfoLink,
    "wcvp_link": WcvpLink,
    "proposal": NativeRangeProposal,
    "application": NativeRangeApplication,
    "cutting_lot": VegetativeLot,
    "cutting_attempt": PropagationAttempt,
    "cutting_observation": RootingObservation,
}
# Session state never describes the dataset and generation writes none, so these tables are empty.
# This is the only timestamp exclusion: generation's clock makes every other timestamp reproducible.
# A salted hash and a random object name differ per copy.
# Media bytes are hashed separately, so excluding the object name hides no content.
EXCLUDED_TABLES = {"auth_sessions", "login_throttles", "personal_access_tokens"}
EXCLUDED_COLUMNS = {("users", "password_hash"), ("attachments", "storage_key")}
# Random per copy like an id, and the only UUIDs that identify a row without being its key.
VERSION_UUID_COLUMNS = {"wcvp_links": "version", "wfo_links": "version"}
# Shared by the rows of one request and keyed nowhere; UUIDv7, so value order is creation order.
BATCH_UUID_COLUMNS = {"material_movements": "batch_id"}
UUID_PATTERN = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
EXIT_DOMAIN_INVALID = 1
EXIT_BASELINE_MODIFIED = 3
EXIT_BASELINE_UNAVAILABLE = 4
EXIT_BUSY = 75
SYNTHETIC_LABELS: tuple[tuple[type[Any], Any], ...] = (
    (SeedLot, SeedLot.label),
    (Sowing, Sowing.label),
    (VegetativeLot, VegetativeLot.label),
    (Plant, Plant.label),
    (PlantGroup, PlantGroup.label),
    (Supplier, Supplier.name),
    (Location, Location.name),
    (ProvenanceSite, ProvenanceSite.name),
    (ExternalParent, ExternalParent.name),
)
Operation = Callable[[Session, AttachmentStorage, dict[str, Any], dict[str, Any]], Any]


class GoldenError(RuntimeError):
    pass


class GoldenBusy(GoldenError):
    """Another lifecycle action holds this copy; the loser changed nothing and may simply retry."""


class _FrozenType(type):
    def __instancecheck__(cls, value: object) -> bool:
        return isinstance(value, datetime)


class FrozenDatetime(datetime, metaclass=_FrozenType):
    """Stands in for `datetime` in application modules while a golden copy is generated."""

    instant: ClassVar[datetime]

    @classmethod
    def now(cls, tz: tzinfo | None = None) -> datetime:  # type: ignore[override]
        if tz is None:
            raise GoldenError("A naive clock read would not be reproducible")
        return cls.instant.astimezone(tz)


def anchor_instant(plan: dict[str, Any]) -> datetime:
    return datetime.fromisoformat(f"{plan['anchor_date']}T12:00:00+00:00")


def freeze_clock() -> Callable[[], None]:
    """Give services a plan-derived clock and return how to restore the real one.

    Each node has one instant, one second after the previous node, so stored timestamps depend on
    neither the wall clock nor the order of clock reads inside a node, and later nodes stay strictly
    later. A clock source this misses shows up as differing copies, not as a silent pass.
    """
    modules = [
        module
        for name, module in sys.modules.items()
        if name.split(".")[0] in {"florabase", "uat_fixture", "review_dataset_v5"}
        and getattr(module, "datetime", None) is datetime
    ]
    for module in modules:
        module.datetime = FrozenDatetime  # type: ignore[attr-defined]

    def thaw() -> None:
        for module in modules:
            module.datetime = datetime  # type: ignore[attr-defined]

    return thaw


def owner_node(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> User:
    return bootstrap_owner(
        database, payload["login_name"], OWNER_PASSWORD, payload.get("display_name")
    )


IMAGE_TYPES = {
    "PNG": ("png", "image/png"),
    "JPEG": ("jpg", "image/jpeg"),
    "WEBP": ("webp", "image/webp"),
}


def generated_upload(payload: dict[str, Any]) -> tuple[bytes, str, str]:
    """Bytes, file name and media type; a texture approximates a photo's compressibility."""
    size = (payload["width"], payload["height"])
    if "texture" in payload:
        coarse = (max(2, size[0] // 8), max(2, size[1] // 8))
        noise = random.Random(payload["texture"]).randbytes(coarse[0] * coarse[1] * 3)
        image = Image.frombytes("RGB", coarse, noise).resize(size, Image.Resampling.BILINEAR)
    else:
        image = Image.new("RGB", size, tuple(payload["colour"]))
    ImageDraw.Draw(image).line([(0, 0), (size[0] - 1, size[1] - 1)], fill="#47663a")
    buffer = io.BytesIO()
    kind = payload.get("format", "PNG")
    image.save(buffer, format=kind)
    extension, media_type = IMAGE_TYPES[kind]
    return buffer.getvalue(), f"golden-generated.{extension}", media_type


def generated_asset(
    database: Session, storage: AttachmentStorage, payload: dict[str, Any], ledger: dict[str, Any]
) -> MediaAsset:
    content, filename, media_type = generated_upload(payload)
    row: MediaAsset = v4.media.upload_asset(
        database,
        storage,
        UploadFile(
            file=io.BytesIO(content),
            filename=filename,
            headers=Headers({"content-type": media_type}),
        ),
        AssetMetadataWrite(
            title=payload["title"],
            attribution="Repository-generated geometric fixture",
            licence_label="CC0-1.0",
        ),
        commit=False,
    )
    attachment = database.get(Attachment, row.attachment_id)
    assert attachment is not None
    ledger["created_files"].append(attachment.storage_key)
    return row


def external_asset(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Any:
    return v4.media.create_external_asset(
        database, ExternalAssetCreate.model_validate(payload), commit=False
    )


def offline_gbif(payload: dict[str, Any]) -> GbifBotanicalProvider:
    """Same offline provider as UAT v4: it sees only this fixed snapshot or fixed failure."""
    snapshot: dict[str, Any] = {
        "usage": {
            "key": payload["external_id"],
            "name": payload["scientific_name"],
            "canonicalName": payload["canonical_name"],
            "authorship": payload["authorship"],
            "rank": "SPECIES",
            "status": payload.get("status", "ACCEPTED"),
        },
        "classification": [
            {"name": "Plantae", "rank": "KINGDOM"},
            {"name": payload["family"], "rank": "FAMILY"},
            {"name": payload["genus"], "rank": "GENUS"},
        ],
        "diagnostics": {"matchType": "EXACT", "confidence": 98},
    }
    if "accepted" in payload:
        snapshot["acceptedUsage"] = payload["accepted"]

    def offline(request: httpx.Request) -> httpx.Response:
        if request.url.host != "api.gbif.org":
            raise GoldenError("Unexpected synthetic taxon request")
        return httpx.Response(payload.get("provider_status", 200), json=snapshot)

    return GbifBotanicalProvider(v4.get_settings(), transport=httpx.MockTransport(offline))


def taxon_link(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    return asyncio.run(
        confirm_link(
            database,
            offline_gbif(payload),
            payload["identity_id"],
            payload["external_id"],
            payload["scientific_name"],
            86400,
        )
    )


def taxon_refresh(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    link = external_botany.get_link(database, payload["identity_id"])
    if link is None:
        raise GoldenError("Refreshing a taxon link that does not exist")
    asyncio.run(external_botany.refresh_link(database, offline_gbif(payload), link, 86400))


def taxon_unlink(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> None:
    external_botany.unlink(database, payload["identity_id"])


# The synthetic reference indexes live only beside a run, outside the copy's media root. Their
# content is in the plan, and what a confirmation copies from them is in the digest.
SOURCES: dict[str, Path] = {}


def source_path(name: str) -> Path:
    if not SOURCES:
        directory = tempfile.TemporaryDirectory(prefix="florabase-golden-sources-")
        SOURCES["directory"] = Path(directory.name)
        atexit.register(directory.cleanup)
    return SOURCES["directory"] / f"{name}.sqlite"


def taxonomy_source_node(
    _: Session, __: AttachmentStorage, payload: dict[str, Any], ___: Any
) -> None:
    build_wfo_index(
        source_path("wfo"),
        payload["names"],
        payload["concepts"],
        payload["synonyms"],
        WfoMetadata(retrieved_at=payload["retrieved_at"]),
    )


def wfo_link(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    identity = v4.identities.get_botanical_identity(database, payload["identity_id"])
    if identity is None:
        raise GoldenError("Confirming WFO for an identity that does not exist")
    current = database.get(WfoLink, identity.id)
    taxonomy.confirm(
        database,
        identity.id,
        TaxonomyLinkWrite(
            source_taxon_id=payload["source_taxon_id"],
            checksum=WFO_CHECKSUM,
            expected_version=current.version if current else None,
            identity_updated_at=identity.updated_at,
        ),
        WfoSource(source_path("wfo")),
    )
    return SimpleNamespace(id=identity.id)


def wfo_unlink(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> None:
    link = database.get(WfoLink, payload["identity_id"])
    if link is None:
        raise GoldenError("Unlinking a WFO link that does not exist")
    taxonomy.unlink(database, payload["identity_id"], link.version)


def identity_update(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    identity = v4.identities.get_botanical_identity(database, payload.pop("identity_id"))
    if identity is None:
        raise GoldenError("Updating an identity that does not exist")
    update_botanical_identity(database, identity, BotanicalIdentityUpdate.model_validate(payload))


def wcvp_source_node(_: Session, __: AttachmentStorage, payload: dict[str, Any], ___: Any) -> None:
    build_wcvp_index(
        source_path(f"wcvp-{payload['version']}"),
        [dict.fromkeys(NAMES_FIELDS, "") | row for row in payload["names"]],
        [dict.fromkeys(DISTRIBUTION_FIELDS, "") | row for row in payload["rows"]],
        SourceMetadata.for_release(payload["version"], payload["retrieved_at"]),
    )


def wcvp_source(version: WcvpVersion) -> WcvpSource:
    return WcvpSource(source_path(f"wcvp-{version}"), version)


def wcvp_link(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    source = wcvp_source(payload["version"])
    enrichment.confirm_link(
        database,
        payload["identity_id"],
        payload["external_id"],
        source.metadata().checksum,
        source,
    )
    return SimpleNamespace(id=payload["identity_id"])


def wcvp_propose(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    return enrichment.propose(database, payload["identity_id"], wcvp_source(payload["version"]))


def wcvp_apply(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    applied = enrichment.apply(
        database,
        payload["identity_id"],
        payload["proposal_id"],
        ApplyWrite(selected_place_ids=payload["selected_place_ids"]),
    )
    return SimpleNamespace(id=applied.proposal_id)


def retire_place(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> None:
    v4.places.set_geographic_place_retired(database, payload["place_id"], retired=True)


def retire_location(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    v4.locations.set_location_retired(database, payload["location_id"], retired=True)


def bulk_move(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> None:
    """Preview then apply, carrying the preview's preconditions as the API client does."""
    target = payload["target_location_id"]
    preview = bulk.preview(
        database,
        BulkLocationPreviewRequest(
            records=[BulkReference.model_validate(row) for row in payload["records"]],
            target_location_id=target,
        ),
    )
    bulk.apply(
        database,
        BulkLocationApplyRequest(
            records=[
                BulkPrecondition(kind=row.kind, id=row.id, expected_updated_at=row.updated_at)
                for row in preview.rows
            ],
            target_location_id=target,
            expected_target_updated_at=preview.target_updated_at,
        ),
    )


def group_event(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    target = payload.pop("plant_group_id")
    return v4.events.create_event(
        database, "plant_group", target, v4.EventCreate.model_validate(payload)
    )


def refused(
    database: Session, storage: AttachmentStorage, payload: dict[str, Any], ledger: dict[str, Any]
) -> None:
    """A domain rule the plan keeps exercising: nothing is stored, and not refusing fails the run."""
    inner = {"key": "op:refused", "kind": payload["kind"], "payload": payload["payload"]}
    try:
        with database.begin_nested():
            apply_node(database, storage, inner, {}, ledger)
    except Exception as error:
        if type(error).__name__ != payload["error"]:
            raise GoldenError(f"Expected {payload['error']}, got {error!r}") from error
        return
    raise GoldenError(f"{payload['kind']} was not refused as {payload['error']}")


def local_cover(
    database: Session, storage: AttachmentStorage, payload: dict[str, Any], ledger: dict[str, Any]
) -> Any:
    content, filename, media_type = generated_upload(payload)
    identity = payload["identity_id"]
    set_local_identity_cover(
        database,
        storage,
        identity,
        UploadFile(
            file=io.BytesIO(content),
            filename=filename,
            headers=Headers({"content-type": media_type}),
        ),
    )
    return database.scalars(
        select(BotanicalIdentityCoverImage).where(
            BotanicalIdentityCoverImage.botanical_identity_id == identity
        )
    ).one()


def media_copy(
    database: Session, storage: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    """The real save path with the one network call replaced by fixed bytes."""
    content, _, media_type = generated_upload(payload)
    fetch = media_copies.fetch_image
    media_copies.fetch_image = lambda _url, _limit, _contact=None: (content, media_type)
    try:
        media_copies.save_copy(database, storage, payload["asset_id"], refresh=payload["refresh"])
    finally:
        media_copies.fetch_image = fetch


def media_copy_remove(
    database: Session, storage: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    media_copies.remove_copy(database, storage, payload["asset_id"])


def schedule_update(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    identifier = payload.pop("activity_id")
    v4.schedule.update(database, identifier, ScheduleUpdate.model_validate(payload))


def retire_supplier(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    supplier = database.get(Supplier, payload["supplier_id"])
    assert supplier is not None
    v4.suppliers.set_supplier_retired(database, supplier, retired=True)


def sow_transition(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Any:
    source = payload.pop("seed_lot_id")
    return propagation.create_sowing_from_seed_lot(
        database, source, SeedLotSowingTransitionCreate.model_validate(payload)
    )[0]


def plant_from_sowing(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Any:
    return propagation.create_plant_from_sowing(
        database,
        payload["sowing_id"],
        PlantFromSowingCreate.model_validate(payload["plant"]),
        payload["resulting_sowing_lifecycle"],
    )[0]


def group_from_sowing(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Any:
    return propagation.create_plant_group_from_sowing(
        database,
        payload["sowing_id"],
        PlantGroupFromSowingCreate.model_validate(payload["plant_group"]),
        payload["resulting_sowing_lifecycle"],
    )[0]


def propagation_reverse(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    reversal.reverse(database, payload["result_type"], payload["result_id"], confirm=True)


def transfer(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    target_type, target_id = payload.pop("target_type"), payload.pop("target_id")
    return v4.events.transfer_target(
        database, target_type, target_id, TransferCreate.model_validate(payload)
    )[0]


def reintegrate(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    return v4.plants.reintegrate_plant(
        database, payload["plant_id"], confirm_retained_observations=True
    )[2]


def disposition(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    inventory = payload.pop("inventory_id")
    return record_disposition(database, inventory, DispositionCreate.model_validate(payload))


def conversion(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    inventory = payload.pop("inventory_id")
    return conversion_service.create(database, inventory, ConversionCreate.model_validate(payload))


def conversion_reverse(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    conversion_service.reverse(database, payload["conversion_id"])


def schedule_complete(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    identifier = payload.pop("activity_id")
    v4.schedule.complete(database, identifier, ScheduleComplete.model_validate(payload))


def schedule_cancel(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    v4.schedule.cancel(database, payload["activity_id"], payload["version"])


def saved_view(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Any:
    owner = payload.pop("owner_id")

    def stringify_uuids(value: Any) -> Any:
        if isinstance(value, UUID):
            return str(value)
        if isinstance(value, list):
            return [stringify_uuids(item) for item in value]
        if isinstance(value, dict):
            return {k: stringify_uuids(v) for k, v in value.items()}
        return value

    # Saved state is JSON, where an API client's reference is already text.
    payload["state"] = stringify_uuids(payload["state"])
    return create_view(database, owner, SavedViewCreate.model_validate(payload))


def primary_photo(
    database: Session, storage: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    v4.primary.set_primary(
        database,
        storage,
        payload["target"],
        payload["target_id"],
        PrimaryPhotoSelection(kind="local", photo_id=payload["link_id"]),
    )


def external_cover(
    database: Session, storage: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Any:
    identity = payload.pop("identity_id")
    set_external_identity_cover(database, storage, identity, ExternalCoverWrite(**payload))
    return database.scalars(
        select(BotanicalIdentityCoverImage).where(
            BotanicalIdentityCoverImage.botanical_identity_id == identity
        )
    ).one()


def cutting_lot(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> VegetativeLot:
    return cuttings.create_lot(database, VegetativeLotCreate.model_validate(payload))


def cutting_attempt(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> PropagationAttempt:
    lot_id = payload.pop("lot_id")
    _, attempt, _ = cuttings.start_attempt(database, lot_id, AttemptCreate.model_validate(payload))
    return attempt


def cutting_observation(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> RootingObservation:
    attempt_id = payload.pop("attempt_id")
    return cuttings.save_observation(
        database, attempt_id, RootingObservationWrite.model_validate(payload)
    )


def cutting_fail(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> None:
    attempt_id = payload["attempt_id"]
    attempt = cuttings.require_record(database, PropagationAttempt, attempt_id)
    setup = cuttings.attempt_response(attempt).model_dump(
        include={"started_on", "quantity", "substrate", "temperature_min_c", "temperature_max_c"}
    )
    cuttings.update_attempt(
        database,
        attempt_id,
        PropagationAttemptUpdate.model_validate(
            {
                **setup,
                "expected_updated_at": attempt.updated_at,
                "lifecycle": "failed",
                "rooted_count": 0,
            }
        ),
    )


def cutting_establish(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Plant | PlantGroup:
    attempt_id = payload.pop("attempt_id")
    row, _ = cuttings.establish(database, attempt_id, EstablishPlant.model_validate(payload))
    return row


def cutting_establish_group(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Plant | PlantGroup:
    attempt_id = payload.pop("attempt_id")
    row, _ = cuttings.establish(database, attempt_id, EstablishPlantGroup.model_validate(payload))
    return row


def cutting_lot_update(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    lot_id = payload.pop("lot_id")
    lot = cuttings.require_record(database, VegetativeLot, lot_id)
    existing = cuttings.lot_response(lot).model_dump(
        include={
            "botanical_identity_id",
            "label",
            "material_type",
            "source_kind",
            "source_detail",
            "mother_plant_id",
            "mother_plant_group_id",
            "supplier_id",
            "order_id",
            "material_provenance_place_id",
            "provenance_site_id",
            "location_id",
            "taken_on",
            "notes",
        }
    )
    cuttings.update_lot(
        database,
        lot_id,
        VegetativeLotUpdate.model_validate(
            {
                **existing,
                **payload,
                "expected_updated_at": lot.updated_at,
            }
        ),
    )


def settings_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    row = database.get(ApplicationSettings, 1)
    if row is None:
        row = ApplicationSettings(id=1)
        database.add(row)
    for field, value in payload.items():
        setattr(row, field, value)
    database.flush()


def acquisition_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Acquisition:
    return acquisitions_service.create_acquisition(
        database, AcquisitionCreate.model_validate(payload), actor_user_id=None
    )


def external_parent_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> ExternalParent:
    return crosses_service.create_external_parent(
        database, ExternalParentWrite.model_validate(payload), actor_user_id=None
    )


def cross_node(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> Cross:
    return crosses_service.create_cross(
        database, CrossCreate.model_validate(payload), actor_user_id=None
    )


def reidentify_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Any:
    target_kind = payload.pop("target_kind")
    target_id = payload.pop("target_id")
    response = identifications_service.reidentify(
        database,
        target_kind,
        target_id,
        IdentificationCreate.model_validate(payload),
        actor_user_id=None,
    )
    return SimpleNamespace(id=response.id)


def move_node(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> None:
    kind_models: dict[str, type[Any]] = {
        "seed_lot": SeedLot,
        "sowing": Sowing,
        "vegetative_lot": VegetativeLot,
        "plant": Plant,
        "plant_group": PlantGroup,
    }
    targets: list[tuple[Any, UUID, datetime]] = []
    for item in payload["targets"]:
        row = database.get(kind_models[item["kind"]], item["id"])
        assert row is not None
        targets.append((item["kind"], item["id"], row.updated_at))
    occurred = (
        PartialDate.model_validate(payload["occurred_on"]) if payload.get("occurred_on") else None
    )
    moves_service.move(
        database,
        targets,
        payload["to_location_id"],
        occurred_on=occurred,
        reason=payload.get("reason"),
        actor_user_id=None,
    )


def routine_pause_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    v4.schedule.pause_routine(database, payload["routine_id"], payload["expected_version"])


def identity_notes_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    identity_id = payload.pop("identity_id")
    body = IdentityNotesPut.model_validate(payload)
    species_articles_service.put_identity_notes(
        database, identity_id, body.text, expected_updated_at=body.expected_updated_at
    )


def media_update_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    asset_id = payload.pop("asset_id")
    v4.media.update_asset(database, asset_id, AssetUpdate.model_validate(payload))


def field_capture_draft_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> Any:
    owner_id = payload.pop("owner_id")
    idempotency_key = payload.pop("idempotency_key")
    owner = database.get(User, owner_id)
    assert owner is not None
    actor = AuthenticatedActor(
        user_id=owner.id,
        login_name=owner.login_name,
        display_name=owner.display_name,
        owner=owner.owner,
        session=None,
    )
    response = field_captures_service.create_field_capture_draft(
        database,
        FieldCaptureDraftCreate.model_validate(payload),
        idempotency_key=idempotency_key,
        actor=actor,
    )
    return SimpleNamespace(id=response.id)


def profile_field_apply_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    identity_id = payload["identity_id"]
    source = wcvp_source(payload["version"])
    link = database.get(WcvpLink, identity_id)
    assert link is not None
    profile_enrichment.apply_profile_field_enrichment(
        database,
        identity_id,
        ProfileFieldApplyRequest(
            field=payload["field"],
            provider="wcvp",
            action=payload["action"],
            expected_current_hash=None,
            expected_link_version=link.version,
            expected_source_record_id=link.external_id,
            expected_source_checksum=source.metadata().checksum,
        ),
        get_settings(),
        actor_user_id=None,
        source_override=source,
    )


def enrichment_state_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    enrichment_state.record_state(
        database,
        payload["identity_id"],
        payload["source_key"],
        enrichment_state.SourceResult(
            status=payload["status"],
            reason_code=payload.get("reason_code"),
            reason=payload.get("reason"),
            details=payload.get("details"),
        ),
    )


def occurrence_grid_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    points: list[tuple[float, float]] = [(float(pt[0]), float(pt[1])) for pt in payload["points"]]
    lats = [pt[0] for pt in points]
    lons = [pt[1] for pt in points]
    resolution = 256
    xs = [max(0, min(resolution - 1, int((lon + 180.0) / 360.0 * resolution))) for _, lon in points]
    ys = [max(0, min(resolution - 1, int((90.0 - lat) / 180.0 * resolution))) for lat, _ in points]
    bs = [1 + (index % 3) for index in range(len(points))]
    now = FrozenDatetime.instant
    database.add(
        OccurrenceDensityGrid(
            provider=payload["provider"],
            external_taxon_id=payload["external_taxon_id"],
            checklist_key="synthetic-gbif-backbone",
            taxon_scientific_name=payload["taxon_scientific_name"],
            total_matching_records=len(points) * 12,
            eligible_mapped_records=len(points) * 10,
            projection="EPSG:3857",
            grid_resolution=resolution,
            cell_count=len(points),
            bucket_thresholds=list(occurrence_grid.BUCKET_THRESHOLDS),
            bounds=[min(lons), min(lats), max(lons), max(lats)],
            cells={"x": xs, "y": ys, "b": bs},
            fetched_at=now,
            last_refresh_attempt_at=now,
            refresh_error=None,
        )
    )
    database.flush()


def species_article_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    now = FrozenDatetime.instant
    fetched = FetchedArticle(
        language=payload["language"],
        page_id=payload["page_id"],
        title=payload["title"],
        revision_id=payload["revision_id"],
        revision_at=now,
        source_url=payload["source_url"],
        lead=payload["lead"],
        sections=[
            ArticleSection(heading=item["heading"], level=item["level"], text=item["text"])
            for item in payload["sections"]
        ],
    )
    reader = species_articles_service.ArticleReader(
        identity_id=payload["identity_id"],
        scientific_name=payload["scientific_name"],
        wikidata_item=payload.get("wikidata_item"),
    )
    species_articles_service.save_article(database, reader, fetched, retrieved_at=now)


def taxon_article_node(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    now = FrozenDatetime.instant
    fetched = FetchedArticle(
        language=payload["language"],
        page_id=payload["page_id"],
        title=payload["title"],
        revision_id=payload["revision_id"],
        revision_at=now,
        source_url=payload["source_url"],
        lead=payload["lead"],
        sections=[
            ArticleSection(heading=item["heading"], level=item["level"], text=item["text"])
            for item in payload["sections"]
        ],
    )
    species_articles_taxa.save_taxon_article(
        database,
        payload["wfo_id"],
        payload["scientific_name"],
        fetched,
        retrieved_at=now,
    )
    if payload.get("summary_text"):
        database.add(
            TaxonSummary(
                wfo_id=payload["wfo_id"],
                language=payload["language"],
                scientific_name=payload["scientific_name"],
                title=payload["title"],
                text=payload["summary_text"],
                revision_id=payload["revision_id"],
                source_url=payload["source_url"],
                retrieved_at=now,
            )
        )
        database.flush()


def correct_measurement(
    database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any
) -> None:
    row = database.get(Event, payload.pop("event_id"))
    assert row is not None
    update_event(database, row, EventUpdate.model_validate(payload))


def correct_name(database: Session, _: AttachmentStorage, payload: dict[str, Any], __: Any) -> None:
    row = database.get(BotanicalIdentity, payload.pop("identity_id"))
    assert row is not None
    correct_accepted_name(
        database,
        row.id,
        AcceptedNameCorrectionWrite.model_validate(
            {
                **payload,
                "identity_updated_at": row.updated_at,
            }
        ),
    )


OPERATIONS: dict[str, Operation] = {
    "owner": owner_node,
    "settings": settings_node,
    "acquisition": acquisition_node,
    "external_parent": external_parent_node,
    "cross": cross_node,
    "reidentify": reidentify_node,
    "move": move_node,
    "routine_pause": routine_pause_node,
    "identity_notes": identity_notes_node,
    "media_update": media_update_node,
    "field_capture_draft": field_capture_draft_node,
    "profile_field_apply": profile_field_apply_node,
    "enrichment_state": enrichment_state_node,
    "occurrence_grid": occurrence_grid_node,
    "species_article": species_article_node,
    "taxon_article": taxon_article_node,
    "generated_asset": generated_asset,
    "external_asset": external_asset,
    "taxon_link": taxon_link,
    "retire_supplier": retire_supplier,
    "sow_transition": sow_transition,
    "plant_from_sowing": plant_from_sowing,
    "group_from_sowing": group_from_sowing,
    "propagation_reverse": propagation_reverse,
    "transfer": transfer,
    "reintegrate": reintegrate,
    "disposition": disposition,
    "conversion": conversion,
    "conversion_reverse": conversion_reverse,
    "schedule_complete": schedule_complete,
    "schedule_cancel": schedule_cancel,
    "saved_view": saved_view,
    "primary": primary_photo,
    "external_cover": external_cover,
    "taxon_refresh": taxon_refresh,
    "taxon_unlink": taxon_unlink,
    "taxonomy_source": taxonomy_source_node,
    "wfo_link": wfo_link,
    "wfo_unlink": wfo_unlink,
    "identity_update": identity_update,
    "wcvp_source": wcvp_source_node,
    "wcvp_link": wcvp_link,
    "wcvp_propose": wcvp_propose,
    "wcvp_apply": wcvp_apply,
    "retire_place": retire_place,
    "retire_location": retire_location,
    "bulk_move": bulk_move,
    "group_event": group_event,
    "refused": refused,
    "local_cover": local_cover,
    "media_copy": media_copy,
    "media_copy_remove": media_copy_remove,
    "schedule_update": schedule_update,
    "cutting_lot": cutting_lot,
    "cutting_lot_update": cutting_lot_update,
    "cutting_attempt": cutting_attempt,
    "cutting_observation": cutting_observation,
    "cutting_fail": cutting_fail,
    "cutting_establish": cutting_establish,
    "cutting_establish_group": cutting_establish_group,
    "correct_measurement": correct_measurement,
    "correct_name": correct_name,
}
# These owning services always commit, so they run only after the atomic graph has committed.
COMMITTING_KINDS = {
    "primary",
    "external_cover",
    "local_cover",
    "media_copy",
    "media_copy_remove",
    "identity_notes",
    "media_update",
}


ACQUISITION_LINK_KINDS: dict[str, Any] = {
    "seed": "seed_lot",
    "plant": "plant",
    "group": "plant_group",
    "cutting_lot": "vegetative_lot",
}


def apply_node(
    database: Session,
    storage: AttachmentStorage,
    node: dict[str, Any],
    refs: dict[str, Any],
    ledger: dict[str, Any],
) -> None:
    key, kind = node["key"], node["kind"]
    if kind not in OPERATIONS:
        local = key.split(":", 1)[1]
        node = {**node, "extraction_event": f"event:{local}#extraction"}
        v5.apply_node(database, storage, node, refs, ledger, {})
        if kind == "schedule" and "routine" in node["payload"]:
            activity = database.get(ScheduledActivity, refs[key])
            assert activity is not None and activity.routine_id is not None
            refs["routine:" + key] = activity.routine_id
            ledger["records"]["routine:" + key] = str(activity.routine_id)
        if kind in ACQUISITION_LINK_KINDS and node["payload"].get("acquisition_id") is not None:
            resolved = v5.resolve(node["payload"], refs)
            acquisitions_service.link(
                database, resolved["acquisition_id"], ACQUISITION_LINK_KINDS[kind], refs[key]
            )
        return
    resolved = v5.resolve(node["payload"], refs)
    acquisition_id = resolved.get("acquisition_id") if kind in ACQUISITION_LINK_KINDS else None
    row = OPERATIONS[kind](database, storage, resolved, ledger)
    if row is not None:
        refs[key] = row.id
        ledger["records"][key] = str(row.id)
        if acquisition_id is not None:
            acquisitions_service.link(
                database, acquisition_id, ACQUISITION_LINK_KINDS[kind], row.id
            )
    # An earlier node's record that this one deliberately deletes is no longer managed.
    ledger["records"].pop(node["payload"].get("removes"), None)


def refuse_commit(session: Session) -> None:
    """Prove the graph phase is one transaction, so a failure leaves no partial dataset."""
    if not session.in_nested_transaction():
        raise GoldenError("A service committed inside the atomic golden graph")


def deny_network() -> None:
    """Generation and validation never need a provider; a real attempt fails the run."""

    def refused(*_: object, **__: object) -> NoReturn:
        raise GoldenError("Golden dataset attempted unexpected network access")

    socket.create_connection = refused
    httpx.HTTPTransport.handle_request = refused
    httpx.AsyncHTTPTransport.handle_async_request = refused


def code_head() -> str:
    head = ScriptDirectory.from_config(Config(str(Path.cwd() / "alembic.ini"))).get_current_head()
    if head is None:
        raise GoldenError("Alembic has no single code head")
    return str(head)


# MULTIBRANCH-UAT-001: the one persistent target, a per-worktree synthetic UAT instance whose
# own PostgreSQL container holds only this database. The host helper proves Docker identity first.
UAT_INSTANCE_PROJECT = re.compile(r"florabase-uat-branch-[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?")
UAT_INSTANCE_DATABASE = "golden_uat"
UAT_INSTANCE_MEDIA = Path("/var/lib/florabase/attachments")


def uat_instance_target(settings: Settings) -> bool:
    url = make_url(settings.database_url)
    return bool(
        os.environ.get("FLORABASE_WORKFLOW_MODE") == "uat-instance"
        and UAT_INSTANCE_PROJECT.fullmatch(os.environ.get("FLORABASE_UAT_PROJECT", ""))
        and settings.environment is Environment.DEVELOPMENT
        and not settings.database_disposable
        and url.host == "db"
        and url.port in {None, 5432}
        and url.database == url.username == UAT_INSTANCE_DATABASE
        and Path(settings.attachment_storage_root) == UAT_INSTANCE_MEDIA
    )


def configured_copy(settings: Settings) -> str:
    """The copy this configuration names, checked without touching any database or file."""
    name = make_url(settings.database_url).database or ""
    if uat_instance_target(settings):
        return name
    if not (
        settings.database_disposable
        and settings.environment is Environment.TEST
        and not os.environ.get("FLORABASE_WORKFLOW_MODE")
        and COPY_NAME.fullmatch(name)
        and Path(settings.attachment_storage_root) == COPY_ROOT / name
    ):
        raise GoldenError("Golden target refused: not a disposable golden copy; no data changed")
    return name


def lock_copy(name: str) -> int:
    """Hold the copy's one exclusive lifecycle lock until the returned descriptor closes.

    Every action takes it exactly once, before touching the copy, and never waits. The file is never
    removed or replaced, so all actions on a name contend on one inode, and the kernel releases it if
    the holder dies. Python descriptors are not inherited, so a migration child cannot retain it.
    """
    if not COPY_NAME.fullmatch(name):
        raise GoldenError("A golden copy is named golden_<lowercase>; refused")
    LOCK_ROOT.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor = os.open(LOCK_ROOT / f"{name}.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError as error:
        os.close(descriptor)
        raise GoldenBusy(f"Another golden action holds {name}; nothing changed") from error
    return descriptor


def require_target(settings: Settings, database: Session) -> Path:
    """Refuse everything except an explicitly disposable golden copy at the code's schema head."""
    name = configured_copy(settings)
    root = Path(settings.attachment_storage_root)
    if not root.is_dir():
        raise GoldenError(f"Golden media root is missing: {root}; create the copy first")
    actual = database.scalar(text("SELECT current_database()"))
    if actual != name:
        raise GoldenError("Connected database identity refused; no data changed")
    revision = database.scalar(text("SELECT version_num FROM alembic_version"))
    if revision != code_head():
        raise GoldenError(f"Golden copy schema {revision} is not code head; no data changed")
    return root


def read_ledger(root: Path) -> dict[str, Any] | None:
    path = root / LEDGER
    if not path.is_file():
        return None
    value: dict[str, Any] = json.loads(path.read_text())
    return value


def write_ledger(root: Path, ledger: dict[str, Any]) -> None:
    temporary = root / (LEDGER + ".tmp")
    with temporary.open("w") as stream:
        json.dump(ledger, stream, sort_keys=True, indent=2)
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(root / LEDGER)


def media_files(root: Path) -> list[Path]:
    return sorted(
        path
        for path in root.rglob("*")
        if path.is_file() and path.name not in {LEDGER, LEDGER + ".tmp"}
    )


def require_pristine(database: Session, root: Path) -> None:
    v4.require_empty_review_collection(database)
    if database.scalar(select(func.count()).select_from(User)):
        raise GoldenError("Golden target already has users; no data changed")
    if media_files(root):
        raise GoldenError("Golden media root is not empty; no data changed")


def generate(
    database: Session, root: Path, plan: dict[str, Any], *, fail_after: int | None = None
) -> dict[str, Any]:
    digest = golden_plan.plan_digest(plan)
    existing = read_ledger(root)
    if existing is not None:
        if existing.get("plan_sha256") != digest:
            raise GoldenError("A different golden plan owns this copy; no data changed")
        if existing["state"] == "ready":
            return existing
        if existing["state"] != "failed" or not existing.get("clean"):
            raise GoldenError(f"Golden copy is {existing['state']}; retire it instead of repairing")
    require_pristine(database, root)
    ledger: dict[str, Any] = {
        "dataset": plan["dataset"],
        "version": plan["version"],
        "profile": plan["profile"],
        "seed": plan["seed"],
        "anchor_date": plan["anchor_date"],
        "volume": plan["volume"],
        "plan_sha256": digest,
        "schema_revision": code_head(),
        "state": "building",
        "records": {},
        "created_files": [],
    }
    write_ledger(root, ledger)
    refs = v5.canonical_country_refs(database)
    storage = AttachmentStorage(root)
    graph = [node for node in plan["nodes"] if node["kind"] not in COMMITTING_KINDS]
    finishing = [node for node in plan["nodes"] if node["kind"] in COMMITTING_KINDS]
    start = anchor_instant(plan)
    thaw = freeze_clock()
    try:
        event.listen(database, "before_commit", refuse_commit)
        for index, node in enumerate(graph):
            if index == fail_after:
                raise GoldenError("Injected failure before golden completion")
            FrozenDatetime.instant = start + timedelta(seconds=index)
            try:
                apply_node(database, storage, node, refs, ledger)
            except Exception as error:
                raise GoldenError(f"{node['key']}: {type(error).__name__}: {error}") from error
        database.flush()
        event.remove(database, "before_commit", refuse_commit)
        ledger["state"] = "prepared"
        write_ledger(root, ledger)
        database.commit()
        for index, node in enumerate(finishing, start=len(graph)):
            if index == fail_after:
                raise GoldenError("Injected failure after the graph committed")
            FrozenDatetime.instant = start + timedelta(seconds=index)
            apply_node(database, storage, node, refs, ledger)
        database.commit()
    except Exception as error:
        database.rollback()
        ledger["diagnostic"] = f"{type(error).__name__}: {error}"
        # Before the commit, the DB rolled back and this run proved the media root was its own.
        ledger["clean"] = ledger["state"] == "building"
        if ledger["clean"]:
            for child in root.iterdir():
                if child.name != LEDGER:
                    shutil.rmtree(child) if child.is_dir() else child.unlink()
            ledger["records"], ledger["created_files"] = {}, []
        ledger["state"] = "failed"
        write_ledger(root, ledger)
        raise
    finally:
        thaw()
    ledger["state"] = "ready"
    write_ledger(root, ledger)
    return ledger


def application_tables() -> list[Table]:
    return [table for _, table in sorted(Base.metadata.tables.items())]


def uuid_labels(database: Session) -> dict[str, str]:
    """UUIDv7 ids are monotonic per process, so a table ordinal is their stable logical name."""
    labels: dict[str, str] = {}
    for table in application_tables():
        column = table.c.get(VERSION_UUID_COLUMNS.get(table.name, "id"))
        if column is None:
            continue
        if table.name == "geographic_places":
            for identifier, kind, code in database.execute(
                select(column, table.c.place_kind, table.c.source_code)
            ):
                if kind == "canonical":
                    labels[str(identifier)] = f"canonical:{code}"
            custom = select(column).where(table.c.place_kind == "custom").order_by(column)
            rows = list(database.scalars(custom))
        else:
            rows = list(database.scalars(select(column).order_by(column)))
        for ordinal, identifier in enumerate(rows):
            labels[str(identifier)] = f"{table.name}#{ordinal}"
        batch = table.c.get(BATCH_UUID_COLUMNS.get(table.name, ""))
        if batch is not None:
            batches = database.scalars(select(batch).where(batch.is_not(None)).distinct())
            for ordinal, identifier in enumerate(sorted(batches, key=str)):
                labels[str(identifier)] = f"{table.name}.{batch.name}#{ordinal}"
    return labels


UNRESOLVED = "<unresolved-uuid>"


def canonical_value(value: Any, labels: dict[str, str]) -> Any:
    if isinstance(value, datetime):
        return value.astimezone(UTC).isoformat()
    if isinstance(value, UUID):
        return labels.get(str(value), UNRESOLVED)
    if isinstance(value, Decimal):
        return format(value.normalize(), "f")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: canonical_value(item, labels) for key, item in value.items()}
    if isinstance(value, list):
        return [canonical_value(item, labels) for item in value]
    if isinstance(value, str):
        return UUID_PATTERN.sub(lambda match: labels.get(match[0], UNRESOLVED), value)
    return value


def completion_requests(
    database: Session, plan: dict[str, Any], records: dict[str, Any]
) -> dict[str, ScheduleComplete]:
    """What each plan node sent Schedule.complete, rebuilt with this copy's real ids."""
    refs = {**records, **v5.canonical_country_refs(database)}
    requests = {}
    for node in plan["nodes"]:
        if node["kind"] != "schedule_complete":
            continue
        try:
            payload = v5.resolve(node["payload"], refs)
        except KeyError:
            continue  # A damaged ledger: the stored row then has no request, which is reported.
        identifier = payload.pop("activity_id")
        requests[str(identifier)] = ScheduleComplete.model_validate(payload)
    return requests


def completion_fingerprint(request: ScheduleComplete) -> str:
    """Schedule.complete's own contract, so a change there fails every completion loudly."""
    # The conversion check runs this script inside the beta.17 image, which has no such field.
    exclude = {"completed_on"} if getattr(request, "completed_on", None) is None else None
    return hashlib.sha256(request.model_dump_json(exclude=exclude).encode()).hexdigest()


def completion_state(
    database: Session, plan: dict[str, Any], records: dict[str, Any]
) -> tuple[dict[str, ScheduleComplete], list[str]]:
    """Requests whose raw stored fingerprint is proven, and every stored value that is not."""
    requests = completion_requests(database, plan, records)
    verified, problems = {}, []
    for identifier, stored in database.execute(
        select(ScheduledActivity.id, ScheduledActivity.completion_fingerprint)
    ):
        request = requests.get(str(identifier))
        if request is None:
            if stored is not None:
                problems.append(f"completion without a plan request: {identifier}")
        elif stored == completion_fingerprint(request):
            verified[str(identifier)] = request
        else:
            problems.append(f"completion fingerprint differs from its request: {identifier}")
    return verified, sorted(problems)


def canonical_completion(request: ScheduleComplete, labels: dict[str, str]) -> str:
    """Comparable across copies only because the raw value was already proven against it."""
    named = canonical_value(request.model_dump(mode="json"), labels)
    return "verified-request:" + json.dumps(named, sort_keys=True, ensure_ascii=False)


def ledger_plan(ledger: dict[str, Any]) -> dict[str, Any]:
    """The diagnostic digest takes no profile; a ledger it cannot place verifies nothing."""
    try:
        return golden_plan.build_plan(ledger["profile"], volume=ledger.get("volume"))
    except KeyError, golden_plan.PlanError:
        return {"nodes": []}


def canonical_digest(database: Session, root: Path) -> dict[str, Any]:
    """Logical database and media content; only per-copy ids and secrets are normalized."""
    labels = uuid_labels(database)
    tables: dict[str, dict[str, Any]] = {}
    unresolved = 0
    ledger = read_ledger(root) or {}
    verified, completion_problems = completion_state(
        database, ledger_plan(ledger), ledger.get("records", {})
    )
    for table in application_tables():
        if table.name in EXCLUDED_TABLES:
            continue
        lines = []
        for row in database.execute(select(table)).mappings():
            content = {}
            for column in table.columns:
                if (table.name, column.name) in EXCLUDED_COLUMNS:
                    continue
                content[column.name] = canonical_value(row[column.name], labels)
            if table.name == "scheduled_activities" and str(row["id"]) in verified:
                request = verified[str(row["id"])]
                if UUID_PATTERN.search(request.model_dump_json()):
                    content["completion_fingerprint"] = canonical_completion(request, labels)
            line = json.dumps(content, sort_keys=True, ensure_ascii=False, default=str)
            unresolved += line.count(UNRESOLVED)
            lines.append(line)
        lines.sort()
        tables[table.name] = {
            "rows": len(lines),
            "sha256": hashlib.sha256("\n".join(lines).encode()).hexdigest(),
        }
    # Bytes of every file, managed or not; object names are random per copy, so only content counts.
    media = sorted(hashlib.sha256(path.read_bytes()).hexdigest() for path in media_files(root))
    # The reviewed meaning of each stable scenario key: which logical row it names in this copy.
    scenario_keys = canonical_value(ledger.get("records", {}), labels)
    summary: dict[str, Any] = {
        "media_files": len(media),
        "media_sha256": hashlib.sha256("\n".join(media).encode()).hexdigest(),
        "scenario_keys_sha256": hashlib.sha256(
            json.dumps(scenario_keys, sort_keys=True).encode()
        ).hexdigest(),
        "tables": tables,
    }
    combined = json.dumps(summary, sort_keys=True).encode()
    return {
        **summary,
        "canonical_sha256": hashlib.sha256(combined).hexdigest(),
        "schema_revision": database.scalar(text("SELECT version_num FROM alembic_version")),
        # A UUID no table owns would otherwise vanish into a placeholder and hide a real difference.
        "unresolved_uuids": unresolved,
        # Outside the digested summary: a bad value already changes its table's hash.
        "completion_problems": completion_problems,
    }


def table_counts(database: Session) -> dict[str, int]:
    counts = {}
    for table in application_tables():
        # Sign-ins in a long-lived copy (a UAT instance) are session state, as in the digest.
        if table.name in EXCLUDED_TABLES:
            continue
        statement = select(func.count()).select_from(table)
        if table.name == "geographic_places":
            statement = statement.where(table.c.place_kind == "custom")
        count = database.scalar(statement) or 0
        if count:
            counts[table.name] = int(count)
    return counts


def read_projections(database: Session, anchor: date) -> dict[str, Any]:
    """Real read services over the copy, at the fixed anchor rather than the wall clock."""
    dashboard = overview(database, anchor)
    mapped = collection_provenance_map(database)
    return {
        "dashboard.overdue": dashboard.overdue,
        "dashboard.due_today": dashboard.due_today,
        "dashboard.next_seven_days": dashboard.next_seven_days,
        "dashboard.sowings_unknown_germination": dashboard.sowings_unknown_germination,
        "dashboard.sowings_zero_germination": dashboard.sowings_zero_germination,
        "dashboard.purchase_packets_without_order": dashboard.purchase_packets_without_order,
        "identities": len(list_botanical_identities(database)),
        "locations": len(list_locations(database)),
        "seed_lots": len(v4.seeds.list_seed_lots(database)),
        "sowings": len(v4.sowings.list_sowings(database)),
        "plants": len(v4.plants.list_plants(database)),
        "plant_groups": len(v4.plants.list_plant_groups(database)),
        "harvests": len(v4.harvests.list_harvests(database)),
        "stored_material": len(list_inventory(database)),
        "suppliers": len(v4.suppliers.list_suppliers(database)),
        "orders": v4.orders.list_orders(database).total,
        "history": list_history(database).total,
        "media.local": v4.media.list_assets(database, kind="local").total,
        "media.external": v4.media.list_assets(database, kind="external").total,
        "media.unlinked": v4.media.list_assets(database, association="unlinked").total,
        "schedule.planned": v4.schedule.list_activities(database, today=anchor).total,
        "provenance.sites": mapped.total_provenance_sites,
        "provenance.without_coordinates": mapped.coordinate_less_sites,
    }


def restore_sources(plan: dict[str, Any]) -> None:
    """Reading a copy needs the same synthetic indexes generation used; the plan holds their content."""
    for node in plan["nodes"]:
        if node["kind"] in {"taxonomy_source", "wcvp_source"}:
            OPERATIONS[node["kind"]](None, None, dict(node["payload"]), None)  # type: ignore[arg-type]


def smoke_projections(
    database: Session, plan: dict[str, Any], records: dict[str, Any]
) -> dict[str, Any]:
    """Cross-domain read-service checks over the rebuilt smoke copy."""
    restore_sources(plan)
    tree = taxonomy.tree(database, WfoSource(source_path("wfo")))
    reasons: Counter[str] = Counter(
        identity.unresolved_reason or "resolved" for identity in tree.identities
    )
    clone_key = "plant:cuttings-and-vegetative-propagation/clonal-offspring"
    clone_ancestors = (
        [
            node.record.kind
            for node in ancestry(database, ("plant", UUID(records[clone_key]))).ancestors
        ]
        if clone_key in records
        else []
    )
    f1_key = "sowing:crosses-and-external-parents/f1-cross-sowing"
    f1_ancestors = (
        len(lineage(database, ("sowing", UUID(records[f1_key]))).ancestors)
        if f1_key in records
        else 0
    )
    locations = list_locations(database)
    plants = v4.plants.list_plants(database)
    groups = v4.plants.list_plant_groups(database)
    return {
        "acquisitions": database.scalar(select(func.count()).select_from(Acquisition)),
        "crosses": database.scalar(select(func.count()).select_from(Cross)),
        "cutting_lots": database.scalar(select(func.count()).select_from(VegetativeLot)),
        "cutting_attempts": database.scalar(select(func.count()).select_from(PropagationAttempt)),
        "routines": database.scalar(select(func.count()).select_from(ScheduleRoutine)),
        "taxonomy.available": tree.source_available,
        "taxonomy.represented": tree.counts.represented,
        "taxonomy.unresolved": tree.unresolved,
        "taxonomy.synonyms": sorted(
            identity.scientific_name for identity in tree.identities if identity.synonym_of
        ),
        "taxonomy.stale": reasons["Identity changed since source confirmation; review the link"],
        "taxonomy.nodes": len(tree.nodes),
        "lineage.f1_ancestors": f1_ancestors,
        "lineage.cutting_ancestors": clone_ancestors,
        "journal.measurement_corrections": database.scalar(
            select(func.count()).select_from(MeasurementCorrection)
        ),
        "journal.phenology": sorted(
            database.scalars(select(Event.phenophase).where(Event.phenophase.is_not(None)))
        ),
        "search.golden": global_search(database, "Golden", SearchFilters()).total,
        "search.unicode": global_search(database, "植物", SearchFilters()).total,
        "search.synonym_name": global_search(database, "Vetustiflora", SearchFilters()).total,
        "search.retired_supplier": global_search(
            database, "Closed-Down", SearchFilters(kinds=(SearchKind.SUPPLIER,))
        ).total,
        "search.events_death": global_search(
            database, "", SearchFilters(kinds=(SearchKind.EVENT,), event_kind=EventKind.DEATH)
        ).total,
        "plants.by_lifecycle": dict(
            sorted(Counter(item.plant.lifecycle for item in plants).items())
        ),
        "groups.by_lifecycle": dict(
            sorted(Counter(item.plant_group.lifecycle for item in groups).items())
        ),
        "locations.retired": sum(item.retired_at is not None for item in locations),
        **{
            f"history.{category.value}": list_history(database, categories=(category,)).total
            for category in HistoryCategory
        },
        "saved_views": database.scalar(select(func.count()).select_from(SavedView)),
        "media.hidden": database.scalar(
            select(func.count())
            .select_from(MediaAsset)
            .where(MediaAsset.hidden_from_gallery.is_(True))
        ),
        "media.external_with_copy": database.scalar(
            select(func.count())
            .select_from(MediaAsset)
            .where(MediaAsset.kind == "external", MediaAsset.attachment_id.is_not(None))
        ),
    }


def plan_projections(
    database: Session, plan: dict[str, Any], records: dict[str, Any]
) -> dict[str, Any]:
    projections = read_projections(database, date.fromisoformat(plan["anchor_date"]))
    if plan["profile"] == "smoke":
        projections |= smoke_projections(database, plan, records)
    return projections


def check_invariant(
    database: Session, ledger: dict[str, Any], invariant: dict[str, Any]
) -> str | None:
    key, field = invariant["key"], invariant["field"]
    identifier = ledger["records"].get(key)
    if identifier is None:
        return f"{key}: not recorded"
    row = database.get(MODELS[key.split(":", 1)[0]], UUID(identifier))
    if row is None:
        return f"{key}: missing"
    actual = getattr(row, field)
    if "equals_ref" in invariant:
        expected = ledger["records"].get(invariant["equals_ref"])
        return None if str(actual) == expected else f"{key}.{field}: {actual} != {expected}"
    if invariant.get("is_null"):
        return None if actual is None else f"{key}.{field}: expected null"
    if invariant.get("not_null"):
        return None if actual is not None else f"{key}.{field}: expected a value"
    expected = invariant["equals"]
    normalized = canonical_value(actual, {}) if isinstance(actual, Decimal) else actual
    return None if normalized == expected else f"{key}.{field}: {normalized!r} != {expected!r}"


def media_problems(
    database: Session, root: Path, copied: frozenset[str] = frozenset()
) -> list[str]:
    """`copied` names the external assets whose plan saved a local copy; no other may have one."""
    problems = []
    expected: set[Path] = set()
    for attachment in database.scalars(select(Attachment)):
        path = root / attachment.storage_key
        expected.add(path)
        if not path.is_file():
            problems.append(f"media missing: attachment {attachment.id}")
            continue
        content = path.read_bytes()
        if (
            len(content) != attachment.byte_size
            or hashlib.sha256(content).hexdigest() != attachment.sha256
        ):
            problems.append(f"media differs: attachment {attachment.id}")
    assets = list(database.scalars(select(MediaAsset)))
    for asset in assets:
        # The one regenerable derivative of a stored image; bytes are covered by the digest.
        attachment = database.get(Attachment, asset.attachment_id) if asset.attachment_id else None
        if attachment is not None:
            name = f"{asset.id.hex}-320-webp-v1-{attachment.sha256}.webp"
            expected.add(root / ".thumbnails" / name)
    for path in media_files(root):
        if path not in expected:
            problems.append(f"unmanaged media file: {path.relative_to(root)}")
    for asset in assets:
        if asset.kind == "local":
            if asset.attachment_id is None:
                problems.append(f"local asset without attachment: {asset.id}")
            continue
        for url in (asset.image_url, asset.source_url):
            if urlsplit(url or "").hostname != "example.invalid":
                problems.append(f"external asset leaves example.invalid: {asset.id}")
        fetched = asset.fetched_at is not None or asset.attachment_id is not None
        if fetched and str(asset.id) not in copied:
            problems.append(f"external asset was fetched: {asset.id}")
    return problems


def planned_copy_ids(plan: dict[str, Any], records: dict[str, Any]) -> frozenset[str]:
    return frozenset(
        str(records.get(node["payload"]["asset_id"]["$ref"]))
        for node in plan["nodes"]
        if node["kind"] == "media_copy"
    )


def validate(database: Session, root: Path, plan: dict[str, Any]) -> list[str]:
    """Return every detected problem; an empty list is the only success."""
    ledger = read_ledger(root)
    if ledger is None:
        return ["golden ledger is missing"]
    problems = []
    if ledger.get("state") != "ready":
        problems.append(f"golden ledger state is {ledger.get('state')}")
    if ledger.get("plan_sha256") != golden_plan.plan_digest(plan):
        problems.append("golden ledger belongs to a different plan")
    records = ledger.get("records", {})
    removed = {node["payload"].get("removes") for node in plan["nodes"]}
    for node in plan["nodes"]:
        key = node["key"]
        if not key.startswith("op:") and key not in records and key not in removed:
            problems.append(f"plan node not recorded: {key}")
    for key, value in records.items():
        prefix = key.split(":", 1)[0]
        if prefix == "range":
            row = database.get(
                BotanicalProfileNativeRange, (UUID(value["identity"]), UUID(value["place"]))
            )
        else:
            row = database.get(MODELS[prefix], UUID(value))
        if row is None:
            problems.append(f"managed record missing: {key}")
    manifest = golden_plan.load_manifest()
    included = {node["scenario"] for node in plan["nodes"]}
    for entry in manifest["scenarios"]:
        if entry["id"] not in included:
            continue
        for invariant in entry["invariants"]:
            failure = check_invariant(database, ledger, invariant)
            if failure:
                problems.append(f"{entry['id']}: {failure}")
    problems.extend(media_problems(database, root, planned_copy_ids(plan, records)))
    problems.extend(completion_state(database, plan, records)[1])
    for model, column in SYNTHETIC_LABELS:
        unmarked = database.scalars(
            select(column).where(column.is_not(None), column.not_like("Golden%")).limit(1)
        ).first()
        if unmarked is not None:
            problems.append(f"{model.__name__} label is not marked synthetic: {unmarked}")
    profile = manifest["profiles"][plan["profile"]]
    expected = profile.get("expected")
    if expected and plan["volume"] == profile["volume"]:
        if expected["plan_sha256"] != golden_plan.plan_digest(plan):
            problems.append("plan digest differs from the reviewed manifest pin")
        actual = table_counts(database)
        if actual != expected["tables"]:
            problems.append(f"table counts differ from the pin: {actual}")
        try:
            projections = plan_projections(database, plan, records)
        except Exception as error:
            # Damage may break a read; report it beside every other problem found so far.
            database.rollback()
            problems.append(f"read projections failed: {type(error).__name__}: {error}")
        else:
            if projections != expected["projections"]:
                problems.append(f"read projections differ from the pin: {projections}")
    return problems


def baseline_unavailable(plan: dict[str, Any], current: dict[str, Any]) -> str | None:
    """Why no reviewed baseline applies; never falls back to anything read from the target."""
    profile = golden_plan.load_manifest()["profiles"][plan["profile"]]
    baseline = profile.get("expected", {}).get("baseline")
    if baseline is None:
        return f"profile {plan['profile']} has no reviewed baseline"
    if plan["volume"] != baseline["volume"]:
        return f"volume {plan['volume']} has no reviewed baseline; pinned {baseline['volume']}"
    if golden_plan.plan_digest(plan) != baseline["plan_sha256"]:
        return "plan differs from the reviewed baseline's plan"
    if current["schema_revision"] != baseline["schema_revision"]:
        return (
            f"schema {current['schema_revision']} has no reviewed baseline; "
            f"pinned {baseline['schema_revision']}"
        )
    return None


def baseline_differences(baseline: dict[str, Any], current: dict[str, Any]) -> list[str]:
    differences = [
        f"{field}: {current[field]} != reviewed {baseline[field]}"
        for field in ("media_files", "media_sha256", "scenario_keys_sha256")
        if current[field] != baseline[field]
    ]
    tables = baseline["tables"].keys() | current["tables"].keys()
    differences += [
        f"table {table}: {current['tables'].get(table)} != reviewed {baseline['tables'].get(table)}"
        for table in sorted(tables)
        if current["tables"].get(table) != baseline["tables"].get(table)
    ]
    if current["completion_problems"]:
        differences.append(f"completion fingerprints: {current['completion_problems']}")
    if current["unresolved_uuids"]:
        differences.append(f"unresolved UUIDs: {current['unresolved_uuids']}")
    if not differences and current["canonical_sha256"] != baseline["canonical_sha256"]:
        differences.append("canonical digest differs from the reviewed baseline")
    return differences


def verify_baseline(database: Session, root: Path, plan: dict[str, Any]) -> dict[str, Any]:
    """Domain validation plus comparison with the reviewed, version-controlled digest."""
    problems = validate(database, root, plan)
    current = canonical_digest(database, root)
    unavailable = baseline_unavailable(plan, current)
    differences = []
    if unavailable is None:
        profile = golden_plan.load_manifest()["profiles"][plan["profile"]]
        differences = baseline_differences(profile["expected"]["baseline"], current)
    if problems:
        state = "domain-invalid"
    elif unavailable:
        state = "baseline-unavailable"
    elif differences:
        state = "invariant-valid-baseline-modified"
    else:
        state = "baseline-verified"
    return {
        "baseline_differences": differences,
        "baseline_unavailable": unavailable,
        "canonical_sha256": current["canonical_sha256"],
        "domain_problems": problems,
        "schema_revision": current["schema_revision"],
        "state": state,
    }


def copy_environment(name: str, settings: Settings) -> dict[str, str]:
    if not COPY_NAME.fullmatch(name):
        raise GoldenError("A golden copy is named golden_<lowercase>; refused")
    if not (
        settings.database_disposable
        and settings.environment is Environment.TEST
        and not os.environ.get("FLORABASE_WORKFLOW_MODE")
    ):
        raise GoldenError("Golden copies exist only beside disposable test PostgreSQL; refused")
    url = make_url(settings.database_url).set(database=name)
    return {
        "FLORABASE_DATABASE_URL": url.render_as_string(hide_password=False),
        "FLORABASE_ATTACHMENT_STORAGE_ROOT": str(COPY_ROOT / name),
    }


def maintenance(settings: Settings, statement: str) -> None:
    engine = create_engine(settings.database_url, isolation_level="AUTOCOMMIT")
    try:
        with engine.connect() as connection:
            connection.exec_driver_sql(statement)
    finally:
        engine.dispose()


def create_copy(name: str, settings: Settings) -> None:
    """A new, empty database and media root; the schema always comes from Alembic, never a clone."""
    environment = copy_environment(name, settings)
    if (COPY_ROOT / name).exists():
        raise GoldenError(f"Golden media root already exists: {COPY_ROOT / name}; no data changed")
    maintenance(settings, f'CREATE DATABASE "{name}"')
    (COPY_ROOT / name).mkdir(parents=True, mode=0o700)
    subprocess.run(
        ["alembic", "upgrade", "head"],
        env={**os.environ, **environment},
        check=True,
        capture_output=True,
    )


def retire_copy(name: str, settings: Settings) -> None:
    copy_environment(name, settings)
    maintenance(settings, f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
    shutil.rmtree(COPY_ROOT / name, ignore_errors=True)
    if (COPY_ROOT / name).exists():
        raise GoldenError(f"Golden media root survived retirement: {COPY_ROOT / name}")


def measured(started: float) -> dict[str, Any]:
    return {
        "peak_rss_kib": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        "seconds": round(time.monotonic() - started, 3),
    }


def run_copy_action(args: argparse.Namespace, settings: Settings) -> int:
    deny_network()
    with Session(get_engine()) as database:
        root = require_target(settings, database)
        started = time.monotonic()
        result: dict[str, Any] = {"baseline": "not-checked"}
        if args.action == "digest":
            # Diagnostic only: reports what is there, including on a damaged copy, and claims nothing.
            result |= canonical_digest(database, root)
            result |= measured(started)
            print(json.dumps(result, sort_keys=True))
            return 0
        plan = golden_plan.build_plan(args.profile)
        if args.action == "verify-baseline":
            report = verify_baseline(database, root, plan)
            print(json.dumps(report | measured(started), sort_keys=True))
            return {
                "baseline-verified": 0,
                "domain-invalid": EXIT_DOMAIN_INVALID,
                "invariant-valid-baseline-modified": EXIT_BASELINE_MODIFIED,
                "baseline-unavailable": EXIT_BASELINE_UNAVAILABLE,
            }[report["state"]]
        if args.action == "generate":
            ledger = generate(database, root, plan, fail_after=args.fail_after)
            result |= {"state": ledger["state"], "records": len(ledger["records"])}
        problems = validate(database, root, plan)
        if problems:
            for problem in problems:
                print(f"Golden validation failed: {problem}", file=sys.stderr)
            return EXIT_DOMAIN_INVALID
        result |= {
            "domain": "valid",
            "plan_sha256": golden_plan.plan_digest(plan),
            **measured(started),
        }
        if args.action == "validate":
            result["counts"] = table_counts(database)
            records = (read_ledger(root) or {}).get("records", {})
            result["projections"] = plan_projections(database, plan, records)
        print(json.dumps(result, sort_keys=True))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action",
        choices=["create-copy", "generate", "validate", "verify-baseline", "digest", "retire-copy"],
    )
    parser.add_argument("--copy", help="golden_<name>: run the action against that copy")
    parser.add_argument("--profile", default="smoke")
    parser.add_argument("--fail-after", type=int, help="Regression hook: fail before this node")
    args = parser.parse_args()
    descriptor = None
    try:
        settings = get_settings()
        if args.action in {"create-copy", "retire-copy"}:
            copy_environment(args.copy or "", settings)
            descriptor = lock_copy(args.copy)
            (create_copy if args.action == "create-copy" else retire_copy)(args.copy, settings)
            return 0
        if args.copy:
            # Nothing has connected yet, so the rebuilt settings and engine are the only ones used.
            os.environ.update(copy_environment(args.copy, settings))
            get_settings.cache_clear()
            get_engine.cache_clear()
            settings = get_settings()
        descriptor = lock_copy(configured_copy(settings))
        return run_copy_action(args, settings)
    except GoldenBusy as error:
        print(f"Golden dataset busy: {error}", file=sys.stderr)
        return EXIT_BUSY
    except Exception as error:
        print(f"Golden dataset refused/failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 1
    finally:
        if descriptor is not None:
            os.close(descriptor)


if __name__ == "__main__":
    raise SystemExit(main())
