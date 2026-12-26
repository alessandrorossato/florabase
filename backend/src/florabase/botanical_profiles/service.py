import hashlib
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_profiles.model import (
    PROFILE_FIELDS,
    BotanicalProfile,
    BotanicalProfileFieldApplication,
    BotanicalProfileFieldAttribution,
    BotanicalProfileNativeRange,
    ProfileFieldName,
    ProfileFieldProvider,
)
from florabase.botanical_profiles.schemas import (
    BotanicalNativeRangeResponse,
    BotanicalProfilePut,
    BotanicalProfileResponse,
    ProfileFieldAttributionResponse,
    normalize_profile_text,
)
from florabase.geographic_places.model import GeographicPlace
from florabase.geographic_places.service import display_path, list_geographic_places
from florabase.native_range_enrichment.service import source_areas_of


class BotanicalIdentityNotFoundError(Exception):
    pass


class EmptyProfileError(Exception):
    pass


class VerbatimAttributionClearError(Exception):
    def __init__(self, field: ProfileFieldName) -> None:
        self.field = field
        super().__init__(
            f"Cannot remove source attribution from verbatim attributed text in '{field}'. "
            "Edit or replace the text with your own wording first."
        )


class GeographicPlaceNotFoundError(Exception):
    pass


class BotanicalNativeRangeConflictError(Exception):
    pass


class BotanicalNativeRangeNotFoundError(Exception):
    pass


@dataclass(frozen=True)
class PutProfileResult:
    profile: BotanicalProfile | None
    created: bool


def hash_profile_text(value: str | None) -> str | None:
    """Return SHA-256 hex digest of normalized profile text, or None if empty."""
    normalized = normalize_profile_text(value)
    if normalized is None:
        return None
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def get_botanical_profile(
    database: Session, botanical_identity_id: UUID
) -> BotanicalProfile | None:
    return database.get(BotanicalProfile, botanical_identity_id)


def get_profile_attributions(
    database: Session, botanical_identity_id: UUID
) -> dict[ProfileFieldName, ProfileFieldAttributionResponse]:
    return profile_attributions(database, [botanical_identity_id]).get(botanical_identity_id, {})


def profile_attributions(
    database: Session, identity_ids: Sequence[UUID]
) -> dict[UUID, dict[ProfileFieldName, ProfileFieldAttributionResponse]]:
    rows = database.execute(
        select(BotanicalProfileFieldAttribution, BotanicalProfileFieldApplication)
        .join(
            BotanicalProfileFieldApplication,
            BotanicalProfileFieldApplication.id == BotanicalProfileFieldAttribution.application_id,
        )
        .where(BotanicalProfileFieldAttribution.botanical_identity_id.in_(identity_ids))
        .order_by(BotanicalProfileFieldAttribution.field)
    ).all()
    attributions: dict[UUID, dict[ProfileFieldName, ProfileFieldAttributionResponse]] = {}
    for attr, app in rows:
        field_name = cast(ProfileFieldName, attr.field)
        attributions.setdefault(attr.botanical_identity_id, {})[field_name] = (
            ProfileFieldAttributionResponse(
                field=field_name,
                application_id=attr.application_id,
                provider=cast(ProfileFieldProvider, app.provider),
                source_record_id=app.source_record_id,
                source_version=app.source_version,
                source_checksum=app.source_checksum,
                licence_label=app.licence_label,
                licence_url=app.licence_url,
                attribution_text=app.attribution_text,
                source_url=app.source_url,
                language=app.language,
                applied_at=app.applied_at,
                modified=attr.modified,
            )
        )
    return attributions


def build_profile_response(
    database: Session, profile: BotanicalProfile
) -> BotanicalProfileResponse:
    return BotanicalProfileResponse.from_model(
        profile,
        attributions=get_profile_attributions(database, profile.botanical_identity_id),
    )


def profile_responses(
    database: Session, identity_ids: Sequence[UUID]
) -> dict[UUID, BotanicalProfileResponse]:
    """The profiles of several identities; an identity without one is left out."""
    profiles = database.scalars(
        select(BotanicalProfile).where(BotanicalProfile.botanical_identity_id.in_(identity_ids))
    ).all()
    attributions = profile_attributions(database, identity_ids)
    return {
        profile.botanical_identity_id: BotanicalProfileResponse.from_model(
            profile, attributions=attributions.get(profile.botanical_identity_id, {})
        )
        for profile in profiles
    }


def botanical_identity_exists(database: Session, botanical_identity_id: UUID) -> bool:
    return database.get(BotanicalIdentity, botanical_identity_id) is not None


def _profile_has_structured_data(database: Session, botanical_identity_id: UUID) -> bool:
    return (
        database.scalar(
            select(func.count())
            .select_from(BotanicalProfileNativeRange)
            .where(BotanicalProfileNativeRange.botanical_profile_id == botanical_identity_id)
        )
        or 0
    ) > 0


def sync_profile_field_attributions(
    database: Session,
    botanical_identity_id: UUID,
    new_values: dict[ProfileFieldName, str | None],
    *,
    clear_attribution_fields: Sequence[ProfileFieldName] = (),
    now: datetime | None = None,
) -> None:
    """Keep field attributions consistent with profile text writes.

    Manual edits keep the attribution and recompute ``modified`` against ``applied_value_hash``.
    Clearing a field removes its attribution. Explicit ``clear_attribution_fields`` removes the
    attribution only if the submitted text differs from the original applied text hash.
    """
    rows = database.execute(
        select(BotanicalProfileFieldAttribution, BotanicalProfileFieldApplication)
        .join(
            BotanicalProfileFieldApplication,
            BotanicalProfileFieldApplication.id == BotanicalProfileFieldAttribution.application_id,
        )
        .where(BotanicalProfileFieldAttribution.botanical_identity_id == botanical_identity_id)
    ).all()
    if not rows:
        return
    clear_set = set(clear_attribution_fields)
    timestamp = now or datetime.now(UTC)
    for attr, app in rows:
        field_name = cast(ProfileFieldName, attr.field)
        new_val = new_values[field_name]
        if new_val is None:
            database.delete(attr)
            continue
        new_hash = hash_profile_text(new_val)
        if field_name in clear_set:
            if new_hash == app.applied_value_hash:
                raise VerbatimAttributionClearError(field_name)
            database.delete(attr)
            continue
        is_modified = new_hash != app.applied_value_hash
        if attr.modified != is_modified:
            attr.modified = is_modified
            attr.updated_at = timestamp
    database.flush()


def copy_profile_field_attributions_for_merge(
    database: Session,
    duplicate_id: UUID,
    survivor_id: UUID,
    copied_fields: Sequence[str],
    *,
    now: datetime,
) -> None:
    """Carry over active field attributions for profile fields copied during duplicate merge."""
    if not copied_fields:
        return
    dup_attributions = list(
        database.scalars(
            select(BotanicalProfileFieldAttribution).where(
                BotanicalProfileFieldAttribution.botanical_identity_id == duplicate_id,
                BotanicalProfileFieldAttribution.field.in_(copied_fields),
            )
        )
    )
    for attr in dup_attributions:
        existing = database.get(BotanicalProfileFieldAttribution, (survivor_id, attr.field))
        if existing is None:
            database.add(
                BotanicalProfileFieldAttribution(
                    botanical_identity_id=survivor_id,
                    field=attr.field,
                    application_id=attr.application_id,
                    modified=attr.modified,
                    updated_at=now,
                )
            )
    if dup_attributions:
        database.flush()


def put_botanical_profile(
    database: Session,
    botanical_identity_id: UUID,
    payload: BotanicalProfilePut,
) -> PutProfileResult:
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == botanical_identity_id)
        .with_for_update()
    )
    if identity is None:
        raise BotanicalIdentityNotFoundError
    existing = database.scalar(
        select(BotanicalProfile)
        .where(BotanicalProfile.botanical_identity_id == botanical_identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )

    if payload.is_empty:
        if existing is None:
            raise EmptyProfileError
        if _profile_has_structured_data(database, botanical_identity_id):
            for field in PROFILE_FIELDS:
                setattr(existing, field, None)
            database.execute(
                delete(BotanicalProfileFieldAttribution).where(
                    BotanicalProfileFieldAttribution.botanical_identity_id == botanical_identity_id
                )
            )
            database.flush()
            return PutProfileResult(profile=existing, created=False)
        database.delete(existing)
        database.flush()
        return PutProfileResult(profile=None, created=False)

    new_values: dict[ProfileFieldName, str | None] = {
        field: getattr(payload, field) for field in PROFILE_FIELDS
    }
    # Validate clear_attribution_fields before mutating the profile row so 422 aborts cleanly.
    if existing is not None:
        sync_profile_field_attributions(
            database,
            botanical_identity_id,
            new_values,
            clear_attribution_fields=payload.clear_attribution_fields,
        )

    # SQLAlchemy's PostgreSQL Insert typing does not retain the ORM entity type through
    # ``excluded``; the statement remains runtime-checked and exercised against PostgreSQL.
    insert_statement = cast(Any, insert(BotanicalProfile))
    statement = (
        insert_statement.values(botanical_identity_id=botanical_identity_id, **new_values)
        .on_conflict_do_update(
            index_elements=[BotanicalProfile.botanical_identity_id],
            set_={
                "description": insert_statement.excluded.description,
                "origin_distribution": insert_statement.excluded.origin_distribution,
                "cultivation": insert_statement.excluded.cultivation,
                "uses": insert_statement.excluded.uses,
                "warnings": insert_statement.excluded.warnings,
            },
        )
        .returning(BotanicalProfile)
    )
    profile = database.scalars(statement.execution_options(populate_existing=True)).one()
    return PutProfileResult(profile=profile, created=existing is None)


def list_botanical_native_ranges(
    database: Session, botanical_identity_id: UUID
) -> list[BotanicalNativeRangeResponse]:
    if not botanical_identity_exists(database, botanical_identity_id):
        raise BotanicalIdentityNotFoundError
    return native_ranges_of(database, [botanical_identity_id])[botanical_identity_id]


def native_ranges_of(
    database: Session, identity_ids: Sequence[UUID]
) -> dict[UUID, list[BotanicalNativeRangeResponse]]:
    """The native ranges of several identities."""
    places = list_geographic_places(database)
    by_id = {place.id: place for place in places}
    evidence = source_areas_of(database, identity_ids)

    def response(native_range: BotanicalProfileNativeRange) -> BotanicalNativeRangeResponse:
        place = by_id[native_range.geographic_place_id]
        applied = evidence.get(native_range.botanical_profile_id, {}).get(place.id)
        # A range recorded again by hand after the application is no longer WCVP's.
        choice = applied[1] if applied and native_range.created_at <= applied[0] else None
        return BotanicalNativeRangeResponse.from_models(
            native_range,
            place,
            geographic_place_path=display_path(place, places),
            coverage=choice.coverage if choice else None,
            source_areas=choice.areas if choice else None,
        )

    found: dict[UUID, list[BotanicalNativeRangeResponse]] = {
        identity_id: [] for identity_id in identity_ids
    }
    for native_range in database.scalars(
        select(BotanicalProfileNativeRange).where(
            BotanicalProfileNativeRange.botanical_profile_id.in_(identity_ids)
        )
    ):
        found[native_range.botanical_profile_id].append(response(native_range))
    for items in found.values():
        items.sort(
            key=lambda item: (item.geographic_place_path.casefold(), item.geographic_place_id)
        )
    return found


def add_botanical_native_range(
    database: Session,
    botanical_identity_id: UUID,
    geographic_place_id: UUID,
) -> BotanicalNativeRangeResponse:
    place = database.scalar(
        select(GeographicPlace).where(GeographicPlace.id == geographic_place_id).with_for_update()
    )
    if place is None:
        raise GeographicPlaceNotFoundError
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == botanical_identity_id)
        .with_for_update()
    )
    if identity is None:
        raise BotanicalIdentityNotFoundError
    profile = database.scalar(
        select(BotanicalProfile)
        .where(BotanicalProfile.botanical_identity_id == botanical_identity_id)
        .with_for_update()
    )
    if profile is None:
        profile = BotanicalProfile(botanical_identity_id=botanical_identity_id)
        database.add(profile)
        database.flush()
    existing = database.get(
        BotanicalProfileNativeRange, (botanical_identity_id, geographic_place_id)
    )
    if existing is not None:
        raise BotanicalNativeRangeConflictError
    native_range = BotanicalProfileNativeRange(
        botanical_profile_id=botanical_identity_id,
        geographic_place_id=geographic_place_id,
    )
    database.add(native_range)
    database.flush()
    places = list_geographic_places(database)
    return BotanicalNativeRangeResponse.from_models(
        native_range,
        place,
        geographic_place_path=display_path(place, places),
    )


def remove_botanical_native_range(
    database: Session,
    botanical_identity_id: UUID,
    geographic_place_id: UUID,
) -> None:
    database.scalar(
        select(GeographicPlace).where(GeographicPlace.id == geographic_place_id).with_for_update()
    )
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == botanical_identity_id)
        .with_for_update()
    )
    if identity is None:
        raise BotanicalIdentityNotFoundError
    profile = database.scalar(
        select(BotanicalProfile)
        .where(BotanicalProfile.botanical_identity_id == botanical_identity_id)
        .with_for_update()
    )
    if profile is None:
        raise BotanicalNativeRangeNotFoundError
    native_range = database.get(
        BotanicalProfileNativeRange, (botanical_identity_id, geographic_place_id)
    )
    if native_range is None:
        raise BotanicalNativeRangeNotFoundError
    database.delete(native_range)
    database.flush()
    if not _profile_has_structured_data(database, botanical_identity_id) and all(
        getattr(profile, field) is None for field in PROFILE_FIELDS
    ):
        database.delete(profile)
        database.flush()
