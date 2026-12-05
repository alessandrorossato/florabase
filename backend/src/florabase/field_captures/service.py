"""FIELD-CAPTURE-001: idempotent field capture and lossless-EXIF photo attachment."""

from __future__ import annotations

import hashlib
import json
import math
import re
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Literal, cast
from uuid import UUID, uuid7

from fastapi import UploadFile
from PIL import Image
from pydantic import ValidationError
from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from florabase.acquisitions import service as acquisitions
from florabase.acquisitions.model import COLLECTOR_MAX, Acquisition
from florabase.acquisitions.schemas import AcquisitionCreate, ReceivedOn
from florabase.attachments.model import Attachment, AttachmentState
from florabase.attachments.storage import AttachmentStorage, AttachmentStorageError
from florabase.auth.dependencies import AuthenticatedActor
from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.collection_photos.model import LocalCollectionPhoto, MediaAsset
from florabase.collection_photos.primary import PrimaryTarget, set_primary
from florabase.collection_photos.schemas import LocalPhotoResponse, PrimaryPhotoSelection
from florabase.collection_photos.service import TARGET_MODELS, local_response
from florabase.cuttings.schemas import PositiveCuttingQuantity, VegetativeLotCreate
from florabase.cuttings.service import create_lot
from florabase.field_captures.exif_strip import strip_location_metadata
from florabase.field_captures.model import IDEMPOTENCY_KEY_PATTERN, FieldCaptureIdempotency
from florabase.field_captures.schemas import (
    FieldCaptureMaterial,
    FieldCapturePosition,
    FieldCaptureRequest,
    FieldCaptureResponse,
)
from florabase.media.schemas import LinkWrite
from florabase.media.service import create_link, next_order
from florabase.plants.model import DirectOriginKind
from florabase.plants.schemas import PlantCreate, PlantGroupCreate
from florabase.plants.service import create_plant, create_plant_group
from florabase.provenance_sites.model import ProvenanceSite
from florabase.provenance_sites.schemas import ProvenanceSiteCreate
from florabase.provenance_sites.service import create_provenance_site, get_provenance_site
from florabase.quick_add.service import resolve_identity
from florabase.seed_lots.model import SeedLotSourceKind
from florabase.seed_lots.schemas import SeedLotCreate
from florabase.seed_lots.service import create_seed_lot
from florabase.taxonomy.source import WfoSource

IDEMPOTENCY_TTL = timedelta(days=90)
IDEMPOTENCY_PRUNE_BATCH = 100
FIELD_CAPTURE_LOCK_NS = 1_179_406_163
FIELD_CAPTURE_PHOTO_LOCK_NS = 1_179_406_164
MAX_SITE_REUSE_RADIUS_M = 100.0
EARTH_RADIUS_M = 6_371_008.8
METRES_PER_DEGREE_LAT = 111_320.0
_KEY_RE = re.compile(IDEMPOTENCY_KEY_PATTERN)
_UPLOAD_CHUNK_SIZE = 1024 * 1024


@dataclass(frozen=True)
class FieldCaptureError(Exception):
    status: int
    code: str
    message: str


def validate_idempotency_key(raw_key: str | None) -> str:
    if raw_key is None or not _KEY_RE.fullmatch(raw_key):
        raise FieldCaptureError(
            422,
            "invalid_idempotency_key",
            "Idempotency-Key header must be 16-128 ASCII [A-Za-z0-9._-] characters.",
        )
    return raw_key


def _canonical_request_hash(payload: FieldCaptureRequest) -> str:
    canonical = json.dumps(
        payload.model_dump(mode="json"),
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def haversine_metres(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in metres between two WGS-84 points."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    return 2.0 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(a)))


def effective_reuse_radius_m(coordinate_accuracy_m: Decimal | None) -> float:
    """GPS uses min(accuracy, 100 m); manual coords (None/0) require exact 6-decimal match."""
    if coordinate_accuracy_m is None or coordinate_accuracy_m <= 0:
        return 0.0
    return min(float(coordinate_accuracy_m), MAX_SITE_REUSE_RADIUS_M)


def _find_reusable_site(
    database: Session,
    position: FieldCapturePosition,
) -> ProvenanceSite | None:
    if not position.reuse_nearby_site:
        return None
    radius = effective_reuse_radius_m(position.coordinate_accuracy_m)
    if radius == 0.0:
        return database.scalar(
            select(ProvenanceSite)
            .where(
                ProvenanceSite.latitude == position.latitude,
                ProvenanceSite.longitude == position.longitude,
            )
            .order_by(ProvenanceSite.id)
            .limit(1)
        )

    lat = float(position.latitude)
    lon = float(position.longitude)
    # Add a tiny 1% margin to the SQL bounding box so boundary rounding never misses a match.
    margin = radius * 1.01
    delta_lat = Decimal(str(margin / METRES_PER_DEGREE_LAT))
    cos_lat = max(math.cos(math.radians(lat)), 0.01)
    delta_lon = Decimal(str(margin / (METRES_PER_DEGREE_LAT * cos_lat)))

    candidates = list(
        database.scalars(
            select(ProvenanceSite).where(
                ProvenanceSite.latitude.is_not(None),
                ProvenanceSite.longitude.is_not(None),
                ProvenanceSite.latitude >= position.latitude - delta_lat,
                ProvenanceSite.latitude <= position.latitude + delta_lat,
                ProvenanceSite.longitude >= position.longitude - delta_lon,
                ProvenanceSite.longitude <= position.longitude + delta_lon,
            )
        )
    )
    best: tuple[float, UUID, ProvenanceSite] | None = None
    for site in candidates:
        assert site.latitude is not None
        assert site.longitude is not None
        distance = haversine_metres(lat, lon, float(site.latitude), float(site.longitude))
        if distance <= radius:
            key = (distance, site.id)
            if best is None or key < (best[0], best[1]):
                best = (distance, site.id, site)
    return best[2] if best is not None else None


def _next_default_site_name(database: Session, captured_on_iso: str) -> str:
    """Return 'Field site YYYY-MM-DD' or 'Field site YYYY-MM-DD #N' without coordinates."""
    base = f"Field site {captured_on_iso}"
    prefix_lower = f"{base.lower()} #"
    existing = set(
        database.scalars(
            select(func.lower(ProvenanceSite.name)).where(
                (func.lower(ProvenanceSite.name) == base.lower())
                | func.lower(ProvenanceSite.name).like(f"{prefix_lower}%")
            )
        )
    )
    if base.lower() not in existing:
        return base
    suffix = 2
    while f"{base.lower()} #{suffix}" in existing:
        suffix += 1
    return f"{base} #{suffix}"


def _resolve_provenance_site(
    database: Session,
    payload: FieldCaptureRequest,
    captured_on_iso: str,
) -> tuple[ProvenanceSite | None, bool]:
    if payload.provenance_site_id is not None:
        site = get_provenance_site(database, payload.provenance_site_id)
        if site is None:
            raise FieldCaptureError(404, "provenance_site_not_found", "Provenance site not found.")
        return site, False

    if payload.position is None:
        return None, False

    existing = _find_reusable_site(database, payload.position)
    if existing is not None:
        return existing, False

    name = payload.position.site_name or _next_default_site_name(database, captured_on_iso)
    site = create_provenance_site(
        database,
        ProvenanceSiteCreate(
            name=name,
            latitude=payload.position.latitude,
            longitude=payload.position.longitude,
            coordinate_accuracy_m=payload.position.coordinate_accuracy_m,
        ),
    )
    return site, True


def _default_collector(actor: AuthenticatedActor) -> str | None:
    raw = actor.display_name or actor.login_name
    normalized = " ".join(raw.split())
    if not normalized:
        return None
    return normalized[:COLLECTOR_MAX]


def _prune_expired_idempotency(database: Session, now: datetime) -> None:
    expired_ids = list(
        database.scalars(
            select(FieldCaptureIdempotency.id)
            .where(FieldCaptureIdempotency.expires_at <= now)
            .limit(IDEMPOTENCY_PRUNE_BATCH)
        )
    )
    if expired_ids:
        database.execute(
            delete(FieldCaptureIdempotency).where(FieldCaptureIdempotency.id.in_(expired_ids))
        )


def create_field_capture(
    database: Session,
    payload: FieldCaptureRequest,
    *,
    idempotency_key: str,
    actor: AuthenticatedActor,
    source: WfoSource,
) -> FieldCaptureResponse:
    """Create a field capture atomically with lock-then-lookup 90-day idempotency."""
    key = validate_idempotency_key(idempotency_key)
    request_hash = _canonical_request_hash(payload)

    # Ruling #3: acquire the per-(user, key) transaction advisory lock BEFORE lookup so a
    # concurrent duplicate request waits for the first commit and observes it under READ COMMITTED.
    database.execute(
        text("SELECT pg_advisory_xact_lock(:ns, hashtext(:k))"),
        {"ns": FIELD_CAPTURE_LOCK_NS, "k": f"{actor.user_id}:{key}"},
    )
    now = datetime.now(UTC)

    existing = database.scalar(
        select(FieldCaptureIdempotency)
        .where(
            FieldCaptureIdempotency.user_id == actor.user_id,
            FieldCaptureIdempotency.idempotency_key == key,
        )
        .execution_options(populate_existing=True)
    )
    if existing is not None:
        if existing.expires_at > now:
            if existing.request_hash != request_hash:
                raise FieldCaptureError(
                    409,
                    "idempotency_key_conflict",
                    "This Idempotency-Key was already used with a different capture payload.",
                )
            replayed = FieldCaptureResponse.model_validate(existing.response_body)
            return replayed.model_copy(update={"replayed": True})
        database.delete(existing)
        database.flush()

    _prune_expired_idempotency(database, now)

    resolved_identity = resolve_identity(database, payload.identity, source)
    identity = resolved_identity.identity

    assert payload.captured_on.month is not None
    assert payload.captured_on.day is not None
    captured_on_iso = (
        f"{payload.captured_on.year:04d}-{payload.captured_on.month:02d}"
        f"-{payload.captured_on.day:02d}"
    )
    site, site_created = _resolve_provenance_site(database, payload, captured_on_iso)
    site_id = site.id if site is not None else None

    w_acquisition = AcquisitionCreate(
        provenance_type="W",
        received_on=ReceivedOn(
            precision="day",
            year=payload.captured_on.year,
            month=payload.captured_on.month,
            day=payload.captured_on.day,
        ),
        collector=payload.collector or _default_collector(actor),
        collector_number=payload.collector_number,
    )

    record: acquisitions.MaterialRecord
    try:
        if payload.material == "seed_lot":
            record = create_seed_lot(
                database,
                SeedLotCreate(
                    botanical_identity_id=identity.id,
                    label=payload.label,
                    source_kind=SeedLotSourceKind.SELF_COLLECTED,
                    provenance_site_id=site_id,
                    acquisition_date=payload.captured_on,
                    location_id=payload.location_id,
                    notes=payload.notes,
                ),
                actor_user_id=actor.user_id,
            )
        elif payload.material == "vegetative_lot":
            cutting_quantity = (
                PositiveCuttingQuantity(
                    value=payload.quantity.value,
                    is_approximate=payload.quantity.is_approximate,
                )
                if payload.quantity is not None
                else None
            )
            record = create_lot(
                database,
                VegetativeLotCreate(
                    botanical_identity_id=identity.id,
                    label=payload.label,
                    material_type=payload.material_type or "stem_cutting",
                    source_kind="self_collected",
                    provenance_site_id=site_id,
                    location_id=payload.location_id,
                    taken_on=payload.captured_on,
                    initial_quantity=cutting_quantity,
                    notes=payload.notes,
                ),
                actor_user_id=actor.user_id,
            )
        elif payload.material == "plant":
            # ADR 0014 §5: wild-collected plants use direct_origin_kind='other' with empty detail
            # plus a W acquisition, which renders as "Collected in the wild".
            record = create_plant(
                database,
                PlantCreate(
                    botanical_identity_id=identity.id,
                    label=payload.label,
                    direct_origin_kind=DirectOriginKind.OTHER,
                    direct_origin_detail=None,
                    provenance_site_id=site_id,
                    collection_entry_date=payload.captured_on,
                    location_id=payload.location_id,
                    notes=payload.notes,
                ),
                actor_user_id=actor.user_id,
            )
        else:
            record = create_plant_group(
                database,
                PlantGroupCreate(
                    botanical_identity_id=identity.id,
                    label=payload.label,
                    direct_origin_kind=DirectOriginKind.OTHER,
                    direct_origin_detail=None,
                    provenance_site_id=site_id,
                    collection_entry_date=payload.captured_on,
                    quantity=payload.quantity,
                    location_id=payload.location_id,
                    notes=payload.notes,
                ),
                actor_user_id=actor.user_id,
            )
    except ValidationError as error:
        raise FieldCaptureError(
            422, "invalid_record", "; ".join(str(item["msg"]) for item in error.errors())
        ) from error

    acquisitions.attach_on_create(
        database,
        payload.material,
        record,
        acquisition_id=None,
        acquisition=w_acquisition,
        actor_user_id=actor.user_id,
    )
    assert record.acquisition_id is not None
    acquisition = database.get(Acquisition, record.acquisition_id)
    assert acquisition is not None

    capture_id = uuid7()
    response = FieldCaptureResponse(
        capture_id=capture_id,
        record_kind=payload.material,
        record_id=record.id,
        identity_id=identity.id,
        identity_display_label=format_identity_display_label(
            identity.scientific_name, identity.cultivar_name
        ),
        identity_created=resolved_identity.created,
        wfo_linked=resolved_identity.wfo_linked,
        provenance_site_id=site.id if site is not None else None,
        provenance_site_name=site.name if site is not None else None,
        provenance_site_created=site_created,
        acquisition_id=acquisition.id,
        accession_number=acquisition.accession_number,
        replayed=False,
    )

    ledger = FieldCaptureIdempotency(
        id=capture_id,
        user_id=actor.user_id,
        idempotency_key=key,
        request_hash=request_hash,
        response_status=201,
        response_body=response.model_dump(mode="json"),
        record_kind=payload.material,
        record_id=record.id,
        created_at=now,
        expires_at=now + IDEMPOTENCY_TTL,
    )
    database.add(ledger)
    database.flush()
    return response


async def _read_bounded_upload(upload: UploadFile, max_bytes: int) -> bytes:
    buffer = bytearray()
    try:
        while chunk := await upload.read(_UPLOAD_CHUNK_SIZE):
            if len(buffer) + len(chunk) > max_bytes:
                raise AttachmentStorageError(
                    "attachment_too_large",
                    f"Attachment payload exceeds the {max_bytes}-byte limit",
                )
            buffer.extend(chunk)
    finally:
        await upload.close()
    if not buffer:
        raise AttachmentStorageError("empty_attachment", "Attachment content must not be empty")
    return bytes(buffer)


async def attach_field_capture_photo(
    database: Session,
    storage: AttachmentStorage,
    *,
    capture_id: UUID,
    actor: AuthenticatedActor,
    upload: UploadFile,
    caption: str | None = None,
) -> LocalPhotoResponse:
    """Attach a photo to a field capture idempotently, losslessly stripping location metadata."""
    database.execute(
        text("SELECT pg_advisory_xact_lock(:ns, hashtext(:k))"),
        {"ns": FIELD_CAPTURE_PHOTO_LOCK_NS, "k": f"{actor.user_id}:{capture_id}"},
    )

    row = database.scalar(
        select(FieldCaptureIdempotency)
        .where(
            FieldCaptureIdempotency.id == capture_id,
            FieldCaptureIdempotency.user_id == actor.user_id,
        )
        .execution_options(populate_existing=True)
    )
    if row is None:
        # Ruling #4: 404 for unknown or another user's capture without revealing existence.
        await upload.close()
        raise FieldCaptureError(404, "field_capture_not_found", "Field capture not found.")

    raw_bytes = await _read_bounded_upload(upload, storage.max_bytes)
    raw_sha256 = hashlib.sha256(raw_bytes).hexdigest()

    if row.photo_link_id is not None:
        if row.photo_sha256 == raw_sha256 and row.photo_response_body is not None:
            return LocalPhotoResponse.model_validate(row.photo_response_body)
        raise FieldCaptureError(
            409,
            "capture_photo_conflict",
            "A different photo is already attached to this field capture.",
        )

    record_kind = cast(FieldCaptureMaterial, row.record_kind)
    target_model, _ = TARGET_MODELS[record_kind]
    if database.get(target_model, row.record_id) is None:
        # Ruling #4: 410 when the captured record was deleted before the photo arrived.
        raise FieldCaptureError(
            410,
            "capture_record_gone",
            "The captured record was deleted before the photo arrived.",
        )

    claimed_media_type = upload.content_type
    cleaned_bytes = strip_location_metadata(raw_bytes, claimed_media_type or "")
    stored = storage.store_bytes(
        cleaned_bytes,
        filename=upload.filename,
        claimed_media_type=claimed_media_type,
    )

    try:
        order = next_order(database, record_kind, row.record_id)
        attachment = Attachment(
            id=uuid7(),
            storage_key=stored.storage_key,
            original_filename=stored.original_filename,
            media_type=stored.media_type,
            byte_size=stored.byte_size,
            sha256=stored.sha256,
            state=AttachmentState.ACTIVE,
        )
        with Image.open(stored.path) as image:
            width, height = image.size
        asset = MediaAsset(
            id=uuid7(),
            kind="local",
            attachment_id=attachment.id,
            width=width,
            height=height,
            state="active",
        )
        database.add(attachment)
        database.flush()
        database.add(asset)
        database.flush()
        link = create_link(
            database,
            record_kind,
            row.record_id,
            asset.id,
            LinkWrite(caption=caption, display_order=order),
            commit=False,
        )
        assert isinstance(link, LocalCollectionPhoto)

        set_primary(
            database,
            storage,
            cast(PrimaryTarget, record_kind),
            row.record_id,
            PrimaryPhotoSelection(kind="local", photo_id=link.id),
            commit=False,
        )
        response = local_response(link, attachment)
        row.photo_link_id = link.id
        row.photo_sha256 = raw_sha256
        row.photo_response_body = response.model_dump(mode="json")
        database.flush()
        return response
    except Exception:
        with suppress(AttachmentStorageError):
            storage.delete_file(stored.storage_key)
        raise


def record_location_header(
    record_kind: Literal["seed_lot", "vegetative_lot", "plant", "plant_group"], record_id: UUID
) -> str:
    prefix = {
        "seed_lot": "seed-lots",
        "vegetative_lot": "vegetative-lots",
        "plant": "plants",
        "plant_group": "plant-groups",
    }[record_kind]
    return f"/api/v1/{prefix}/{record_id}"
