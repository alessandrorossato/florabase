"""Local WCVP profile enrichment (origin_distribution proposals, traits, provenance)."""

from datetime import UTC, datetime
from typing import Literal
from uuid import UUID, uuid7

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_profiles.model import (
    MAX_PROFILE_SECTION_LENGTH,
    BotanicalProfile,
    BotanicalProfileFieldApplication,
    BotanicalProfileFieldAttribution,
    ProfileFieldAction,
)
from florabase.botanical_profiles.schemas import (
    OriginDistributionProposalResponse,
    ProfileFieldApplicationResponse,
    ProfileFieldApplyRequest,
    ProfileFieldApplyResponse,
    WcvpEnrichmentSourceInfo,
    WcvpProfileEnrichmentResponse,
    WcvpReferenceTraitsResponse,
    WcvpResolvedTaxonInfo,
    normalize_profile_text,
)
from florabase.botanical_profiles.service import (
    BotanicalIdentityNotFoundError,
    build_profile_response,
    get_profile_attributions,
    hash_profile_text,
)
from florabase.core.config import Settings
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.service import is_identity_snapshot_stale
from florabase.native_range_enrichment.source import (
    DEFAULT_VERSION,
    Release,
    SourceMetadata,
    SourcePreparingError,
    SourceUnavailableError,
    TaxonProfileFacts,
    WcvpSource,
    WcvpVersion,
)

WCVP_LICENCE_LABEL = "CC BY 3.0"
POWO_TAXON_URL_PREFIX = "https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:"

BulkOriginDistributionStatus = Literal[
    "applied",
    "skipped_by_option",
    "skipped_non_empty",
    "not_available",
    "not_applicable",
    "failed",
]


class ProfileEnrichmentConflictError(Exception):
    pass


class ProfileEnrichmentUnavailableError(Exception):
    def __init__(self, message: str, *, preparing: bool = False) -> None:
        self.preparing = preparing
        super().__init__(message)


def wcvp_source_url(powo_id: str, release: Release) -> str:
    cleaned = powo_id.strip()
    if cleaned:
        return f"{POWO_TAXON_URL_PREFIX}{cleaned}"
    return release.doi_url


def _link_version_for_source(link: WcvpLink) -> WcvpVersion:
    raw = link.source.get("version")
    if raw == "15":
        return "15"
    return "16"


def _source_info(metadata: SourceMetadata, facts: TaxonProfileFacts) -> WcvpEnrichmentSourceInfo:
    release = metadata.reviewed_release()
    return WcvpEnrichmentSourceInfo(
        provider="wcvp",
        version=metadata.version,
        checksum=metadata.checksum,
        retrieved_at=datetime.fromisoformat(metadata.retrieved_at),
        licence_label=WCVP_LICENCE_LABEL,
        licence_url=metadata.license,
        attribution_text=metadata.citation,
        source_url=wcvp_source_url(facts.resolved_powo_id, release),
    )


def _normalize_optional_trait(value: str) -> str | None:
    try:
        return normalize_profile_text(value)
    except ValueError:
        return None


def _normalize_geographic_area(value: str) -> str | None:
    normalized = normalize_profile_text(value)
    if normalized is None:
        return None
    if len(normalized) > MAX_PROFILE_SECTION_LENGTH:
        raise ProfileEnrichmentConflictError(
            "The WCVP geographic distribution text exceeds the maximum profile field length."
        )
    return normalized


def _write_wcvp_origin_distribution(
    database: Session,
    identity_id: UUID,
    profile: BotanicalProfile | None,
    *,
    proposed_value: str,
    action: ProfileFieldAction,
    previous_value_hash: str | None,
    metadata: SourceMetadata,
    facts: TaxonProfileFacts,
    actor_user_id: UUID | None,
) -> tuple[BotanicalProfile, BotanicalProfileFieldApplication]:
    release = metadata.reviewed_release()
    now = datetime.now(UTC)
    applied_hash = hash_profile_text(proposed_value)
    assert applied_hash is not None

    if profile is None:
        database.execute(
            insert(BotanicalProfile)
            .values(
                botanical_identity_id=identity_id,
                origin_distribution=proposed_value,
            )
            .on_conflict_do_update(
                index_elements=[BotanicalProfile.botanical_identity_id],
                set_={"origin_distribution": proposed_value},
            )
        )
        database.flush()
        profile = database.get(BotanicalProfile, identity_id, populate_existing=True)
        assert profile is not None
    else:
        profile.origin_distribution = proposed_value
        database.flush()

    application = BotanicalProfileFieldApplication(
        id=uuid7(),
        botanical_identity_id=identity_id,
        field="origin_distribution",
        provider="wcvp",
        source_record_id=facts.resolved_external_id,
        source_version=metadata.version,
        source_checksum=metadata.checksum,
        retrieved_at=datetime.fromisoformat(metadata.retrieved_at),
        applied_at=now,
        applied_value_hash=applied_hash,
        previous_value_hash=previous_value_hash,
        action=action,
        licence_label=WCVP_LICENCE_LABEL,
        licence_url=metadata.license,
        attribution_text=metadata.citation,
        source_url=wcvp_source_url(facts.resolved_powo_id, release),
        language=None,
        applied_by_user_id=actor_user_id,
    )
    database.add(application)
    database.flush()

    existing_attr = database.get(
        BotanicalProfileFieldAttribution, (identity_id, "origin_distribution")
    )
    if existing_attr is None:
        database.add(
            BotanicalProfileFieldAttribution(
                botanical_identity_id=identity_id,
                field="origin_distribution",
                application_id=application.id,
                modified=False,
                updated_at=now,
            )
        )
    else:
        existing_attr.application_id = application.id
        existing_attr.modified = False
        existing_attr.updated_at = now
    database.flush()
    return profile, application


def preview_wcvp_enrichment(
    database: Session,
    identity_id: UUID,
    settings: Settings,
    *,
    source_override: WcvpSource | None = None,
) -> WcvpProfileEnrichmentResponse:
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None:
        raise BotanicalIdentityNotFoundError

    link = database.get(WcvpLink, identity_id)
    if link is None:
        source = source_override or WcvpSource.from_settings(settings, DEFAULT_VERSION)
        try:
            source.metadata()
            return WcvpProfileEnrichmentResponse(available=True, linked=False)
        except SourcePreparingError as error:
            return WcvpProfileEnrichmentResponse(
                available=False, preparing=True, linked=False, message=str(error)
            )
        except SourceUnavailableError as error:
            return WcvpProfileEnrichmentResponse(
                available=False, preparing=False, linked=False, message=str(error)
            )

    version = _link_version_for_source(link)
    source = source_override or WcvpSource.from_settings(settings, version)
    try:
        metadata, facts = source.profile_facts(link.external_id)
    except SourcePreparingError as error:
        return WcvpProfileEnrichmentResponse(
            available=False,
            preparing=True,
            linked=True,
            link_version=link.version,
            message=str(error),
        )
    except SourceUnavailableError as error:
        return WcvpProfileEnrichmentResponse(
            available=False,
            preparing=False,
            linked=True,
            link_version=link.version,
            message=str(error),
        )

    link_stale = is_identity_snapshot_stale(
        link.identity_snapshot, identity
    ) or link.source != metadata.model_dump(mode="json")

    lifeform = _normalize_optional_trait(facts.lifeform_description)
    climate = _normalize_optional_trait(facts.climate_description)
    traits = (
        WcvpReferenceTraitsResponse(lifeform_description=lifeform, climate_description=climate)
        if (lifeform is not None or climate is not None)
        else None
    )

    profile = database.get(BotanicalProfile, identity_id)
    current_value = profile.origin_distribution if profile is not None else None
    current_hash = hash_profile_text(current_value)
    attributions = get_profile_attributions(database, identity_id)
    current_attr = attributions.get("origin_distribution")

    try:
        proposed_value = _normalize_geographic_area(facts.geographic_area)
    except ValueError, ProfileEnrichmentConflictError:
        proposed_value = None

    if proposed_value is None:
        proposal = OriginDistributionProposalResponse(
            status="not_available",
            current_value=current_value,
            current_value_hash=current_hash,
            proposed_value=None,
            proposed_value_hash=None,
            action_required=None,
        )
    else:
        proposed_hash = hash_profile_text(proposed_value)
        already_same_source = (
            current_hash == proposed_hash
            and current_attr is not None
            and not current_attr.modified
            and current_attr.provider == "wcvp"
            and current_attr.source_record_id == facts.resolved_external_id
            and current_attr.source_version == metadata.version
            and current_attr.source_checksum == metadata.checksum
        )
        if already_same_source:
            proposal = OriginDistributionProposalResponse(
                status="unchanged",
                current_value=current_value,
                current_value_hash=current_hash,
                proposed_value=proposed_value,
                proposed_value_hash=proposed_hash,
                action_required=None,
            )
        else:
            proposal = OriginDistributionProposalResponse(
                status="available",
                current_value=current_value,
                current_value_hash=current_hash,
                proposed_value=proposed_value,
                proposed_value_hash=proposed_hash,
                action_required="apply" if current_value is None else "replace",
            )

    return WcvpProfileEnrichmentResponse(
        available=True,
        preparing=False,
        linked=True,
        link_version=link.version,
        link_stale=link_stale,
        source=_source_info(metadata, facts),
        resolved_taxon=WcvpResolvedTaxonInfo(
            external_id=facts.resolved_external_id,
            name=facts.resolved_name,
            powo_id=facts.resolved_powo_id,
            resolved_via_synonym=facts.resolved_via_synonym,
        ),
        traits=traits,
        origin_distribution=proposal,
    )


def apply_profile_field_enrichment(
    database: Session,
    identity_id: UUID,
    payload: ProfileFieldApplyRequest,
    settings: Settings,
    *,
    actor_user_id: UUID | None,
    source_override: WcvpSource | None = None,
) -> ProfileFieldApplyResponse:
    if payload.provider != "wcvp" or payload.field != "origin_distribution":
        raise ProfileEnrichmentConflictError(
            "Only Kew WCVP origin/distribution enrichment is currently supported."
        )

    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if identity is None:
        raise BotanicalIdentityNotFoundError

    profile = database.scalar(
        select(BotanicalProfile)
        .where(BotanicalProfile.botanical_identity_id == identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    link = database.get(WcvpLink, identity_id, populate_existing=True)
    if link is None or is_identity_snapshot_stale(link.identity_snapshot, identity):
        raise ProfileEnrichmentConflictError(
            "Confirm the WCVP taxon for the current botanical identity first."
        )
    if link.version != payload.expected_link_version:
        raise ProfileEnrichmentConflictError(
            "The confirmed WCVP link changed. Reload and review the proposal again."
        )

    version = _link_version_for_source(link)
    source = source_override or WcvpSource.from_settings(settings, version)
    try:
        metadata, facts = source.profile_facts(link.external_id)
    except SourcePreparingError as error:
        raise ProfileEnrichmentUnavailableError(str(error), preparing=True) from error
    except SourceUnavailableError as error:
        raise ProfileEnrichmentUnavailableError(str(error), preparing=False) from error

    if (
        link.source != metadata.model_dump(mode="json")
        or metadata.checksum != payload.expected_source_checksum
        or facts.resolved_external_id != payload.expected_source_record_id
    ):
        raise ProfileEnrichmentConflictError(
            "The WCVP snapshot or linked taxon changed. Reload and review the proposal again."
        )

    try:
        proposed_value = _normalize_geographic_area(facts.geographic_area)
    except ValueError as error:
        raise ProfileEnrichmentConflictError(
            "The WCVP geographic distribution text could not be validated."
        ) from error
    if proposed_value is None:
        raise ProfileEnrichmentConflictError(
            "No geographic distribution statement is available for this WCVP taxon."
        )

    current_value = profile.origin_distribution if profile is not None else None
    current_hash = hash_profile_text(current_value)
    if current_hash != payload.expected_current_hash:
        raise ProfileEnrichmentConflictError(
            "The profile's origin and distribution changed. Reload and review the proposal again."
        )
    if payload.action == "apply" and current_value is not None:
        raise ProfileEnrichmentConflictError(
            "Origin and distribution already has text; confirm Replace to overwrite it."
        )
    if payload.action == "replace" and current_value is None:
        raise ProfileEnrichmentConflictError(
            "Origin and distribution is currently empty; reload and use Apply instead."
        )

    proposed_hash = hash_profile_text(proposed_value)
    attributions = get_profile_attributions(database, identity_id)
    current_attr = attributions.get("origin_distribution")
    if (
        current_hash == proposed_hash
        and current_attr is not None
        and not current_attr.modified
        and current_attr.provider == "wcvp"
        and current_attr.source_record_id == facts.resolved_external_id
        and current_attr.source_version == metadata.version
        and current_attr.source_checksum == metadata.checksum
    ):
        raise ProfileEnrichmentConflictError(
            "Origin and distribution already matches this exact WCVP record."
        )

    updated_profile, application = _write_wcvp_origin_distribution(
        database,
        identity_id,
        profile,
        proposed_value=proposed_value,
        action=payload.action,
        previous_value_hash=current_hash,
        metadata=metadata,
        facts=facts,
        actor_user_id=actor_user_id,
    )
    return ProfileFieldApplyResponse(
        profile=build_profile_response(database, updated_profile),
        application=ProfileFieldApplicationResponse.from_model(application),
    )


def apply_wcvp_origin_distribution_if_empty(
    database: Session,
    identity_id: UUID,
    wcvp_source: WcvpSource,
    *,
    actor_user_id: UUID | None,
) -> BulkOriginDistributionStatus:
    """Empty-only WCVP origin_distribution fill for catalogue creation (ADR 0016 amendment)."""
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if identity is None:
        return "failed"

    profile = database.scalar(
        select(BotanicalProfile)
        .where(BotanicalProfile.botanical_identity_id == identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if profile is not None and profile.origin_distribution is not None:
        return "skipped_non_empty"

    link = database.get(WcvpLink, identity_id, populate_existing=True)
    if link is None or is_identity_snapshot_stale(link.identity_snapshot, identity):
        return "failed"

    try:
        metadata, facts = wcvp_source.profile_facts(link.external_id)
    except SourceUnavailableError:
        return "failed"

    if link.source != metadata.model_dump(mode="json"):
        return "failed"

    try:
        proposed_value = _normalize_geographic_area(facts.geographic_area)
    except ValueError, ProfileEnrichmentConflictError:
        return "not_available"
    if proposed_value is None:
        return "not_available"

    _write_wcvp_origin_distribution(
        database,
        identity_id,
        profile,
        proposed_value=proposed_value,
        action="apply",
        previous_value_hash=None,
        metadata=metadata,
        facts=facts,
        actor_user_id=actor_user_id,
    )
    return "applied"


def apply_wikipedia_description_if_empty(
    database: Session,
    identity_id: UUID,
    *,
    description: str,
    source_record_id: str,
    source_version: str,
    licence_label: str,
    licence_url: str,
    attribution_text: str,
    source_url: str,
    language: str,
    retrieved_at: datetime,
    actor_user_id: UUID | None,
) -> Literal["applied", "skipped_non_empty", "not_available", "failed"]:
    """Empty-only Wikipedia description fill with immutable field-level provenance."""
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if identity is None:
        return "failed"

    profile = database.scalar(
        select(BotanicalProfile)
        .where(BotanicalProfile.botanical_identity_id == identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if profile is not None and profile.description is not None:
        return "skipped_non_empty"

    try:
        normalized = normalize_profile_text(description)
    except ValueError:
        return "not_available"
    if normalized is None or len(normalized) > MAX_PROFILE_SECTION_LENGTH:
        return "not_available"

    applied_hash = hash_profile_text(normalized)
    assert applied_hash is not None
    now = datetime.now(UTC)

    if profile is None:
        database.execute(
            insert(BotanicalProfile)
            .values(botanical_identity_id=identity_id, description=normalized)
            .on_conflict_do_update(
                index_elements=[BotanicalProfile.botanical_identity_id],
                set_={"description": normalized},
            )
        )
        database.flush()
    else:
        profile.description = normalized
        database.flush()

    application = BotanicalProfileFieldApplication(
        id=uuid7(),
        botanical_identity_id=identity_id,
        field="description",
        provider="wikipedia",
        source_record_id=source_record_id,
        source_version=source_version,
        source_checksum=None,
        retrieved_at=retrieved_at,
        applied_at=now,
        applied_value_hash=applied_hash,
        previous_value_hash=None,
        action="apply",
        licence_label=licence_label,
        licence_url=licence_url,
        attribution_text=attribution_text,
        source_url=source_url,
        language=language,
        applied_by_user_id=actor_user_id,
    )
    database.add(application)
    database.flush()

    existing_attr = database.get(BotanicalProfileFieldAttribution, (identity_id, "description"))
    if existing_attr is None:
        database.add(
            BotanicalProfileFieldAttribution(
                botanical_identity_id=identity_id,
                field="description",
                application_id=application.id,
                modified=False,
                updated_at=now,
            )
        )
    else:
        existing_attr.application_id = application.id
        existing_attr.modified = False
        existing_attr.updated_at = now
    database.flush()
    return "applied"
