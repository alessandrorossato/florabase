import re
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Literal, cast
from uuid import UUID

from sqlalchemy import case, delete, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import (
    BotanicalIdentity,
    BotanicalIdentityCommonName,
    BotanicalIdentityName,
    BotanicalIdentityReconciliation,
)
from florabase.botanical_identities.schemas import (
    AssignUnlabelledLanguageResponse,
    BotanicalIdentityCommonNameWrite,
    BotanicalIdentityCreate,
    BotanicalIdentityUpdate,
    BotanicalIdentityUsageResponse,
    IdentityCollectionCounts,
    IdentityMergeCandidate,
    IdentityMergeCandidateRank,
    IdentityUsageBlocker,
    IdentityUsageGroup,
    IdentityUsageItem,
    KewSynonymMatchResponse,
    OperatorSynonymCreate,
    OperatorSynonymUpdate,
    UnlabelledCommonNamesPreview,
    format_identity_display_label,
)
from florabase.botanical_matching.normalizer import analyze_identity_name, normalize_whitespace
from florabase.cuttings.model import PropagationAttempt, VegetativeLot
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import Sowing

UNIQUE_IDENTITY_CONSTRAINT = "uq_botanical_identities_name_cultivar_ci"
USAGE_ITEM_LIMIT = 50
_INLINE_QUOTED_CULTIVAR_EXTRACT_RE = re.compile(
    r"(?:\s+(?:cv\.?\s+)?['\u2018]([^'\u2019]+)['\u2019]"
    r"|\s+(?:cv\.?\s+)?[\"\u201c]([^\"\u201d]+)[\"\u201d])\s*$",
    flags=re.IGNORECASE,
)
_INLINE_CV_EXTRACT_RE = re.compile(r"\s+\bcv\.?\s+(.+)$", flags=re.IGNORECASE)


class BotanicalIdentityNotFoundError(Exception):
    pass


class SynonymNotFoundError(Exception):
    pass


class SynonymValidationError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


class ImmutableHistoricalNameError(Exception):
    def __init__(
        self,
        message: str = (
            "Original recorded names and historical accepted names are immutable "
            "provenance evidence and cannot be modified or removed."
        ),
    ) -> None:
        self.message = message
        super().__init__(message)


class BotanicalIdentityConflictError(Exception):
    def __init__(
        self, existing_id: UUID | None, message: str = "Botanical identity already exists"
    ) -> None:
        self.existing_id = existing_id
        self.message = message
        super().__init__(message)


class BotanicalIdentityMergedError(Exception):
    def __init__(self, merged_into_id: UUID) -> None:
        self.merged_into_id = merged_into_id
        super().__init__("Botanical identity has been merged into another identity")


class BotanicalIdentityReferencedError(Exception):
    def __init__(self, blockers: Sequence[IdentityUsageBlocker] = ()) -> None:
        self.blockers = list(blockers)
        super().__init__("Botanical identity is still referenced")


class BotanicalIdentityCoverReferencedError(Exception):
    def __init__(self, blockers: Sequence[IdentityUsageBlocker] = ()) -> None:
        self.blockers = list(blockers)
        super().__init__("Botanical identity has a cover image")


def find_duplicate(
    database: Session,
    scientific_name: str,
    cultivar_name: str | None,
    *,
    for_share: bool = False,
) -> BotanicalIdentity | None:
    statement = select(BotanicalIdentity).where(
        BotanicalIdentity.merged_into_id.is_(None),
        func.lower(BotanicalIdentity.scientific_name) == scientific_name.lower(),
    )
    if cultivar_name is None:
        statement = statement.where(BotanicalIdentity.cultivar_name.is_(None))
    else:
        statement = statement.where(
            func.lower(BotanicalIdentity.cultivar_name) == cultivar_name.lower()
        )
    if for_share:
        statement = statement.with_for_update(read=True)
    return database.scalars(statement).one_or_none()


def _constraint_name(error: IntegrityError) -> str | None:
    diagnostic = getattr(error.orig, "diag", None)
    constraint_name = getattr(diagnostic, "constraint_name", None)
    return constraint_name if isinstance(constraint_name, str) else None


def _uses_postgresql(database: Session) -> bool:
    try:
        bind = database.get_bind()
    except Exception:
        return False
    return getattr(getattr(bind, "dialect", None), "name", None) == "postgresql"


def lock_identity_writes(database: Session) -> None:
    """Serialize BotanicalIdentity name mutations and merges before row locks."""
    if _uses_postgresql(database):
        database.execute(text("SELECT pg_advisory_xact_lock(1179406162, 2)"))


def get_active_botanical_identity(database: Session, identity_id: UUID) -> BotanicalIdentity | None:
    """Lock an active BotanicalIdentity for share and bypass stale session cache."""
    if _uses_postgresql(database):
        identity = database.get(
            BotanicalIdentity,
            identity_id,
            populate_existing=True,
            with_for_update={"read": True},
        )
    else:
        identity = database.get(BotanicalIdentity, identity_id)
    if identity is None or (
        isinstance(identity, BotanicalIdentity) and identity.merged_into_id is not None
    ):
        return None
    return identity


def create_botanical_identity(
    database: Session, payload: BotanicalIdentityCreate
) -> BotanicalIdentity:
    lock_identity_writes(database)
    fields = payload.model_dump(exclude={"common_names"})
    for attempt in range(3):
        existing = find_duplicate(
            database, payload.scientific_name, payload.cultivar_name, for_share=True
        )
        if existing is not None:
            raise BotanicalIdentityConflictError(existing.id)

        botanical_identity = BotanicalIdentity(**fields)
        try:
            with database.begin_nested():
                database.add(botanical_identity)
                database.flush()
                if payload.common_names is not None:
                    replace_common_names(
                        database,
                        botanical_identity,
                        payload.common_names,
                        source="operator",
                    )
                elif payload.common_name is not None:
                    database.add(
                        BotanicalIdentityCommonName(
                            botanical_identity_id=botanical_identity.id,
                            name=payload.common_name,
                            language=None,
                            is_preferred=True,
                            source="operator",
                        )
                    )
                    database.flush()
            return botanical_identity
        except IntegrityError as error:
            if _constraint_name(error) != UNIQUE_IDENTITY_CONSTRAINT:
                raise
            existing = find_duplicate(
                database, payload.scientific_name, payload.cultivar_name, for_share=True
            )
            if existing is not None:
                raise BotanicalIdentityConflictError(existing.id) from error
            if attempt == 2:
                raise BotanicalIdentityConflictError(None) from error
    raise BotanicalIdentityConflictError(None)  # pragma: no cover


def remove_matching_operator_synonyms(
    database: Session,
    identity_id: UUID,
    scientific_name: str,
    cultivar_name: str | None,
) -> None:
    """Remove any operator_synonym rows that match the newly accepted name."""
    cultivar_filter = (
        BotanicalIdentityName.cultivar_name.is_(None)
        if cultivar_name is None
        else func.lower(BotanicalIdentityName.cultivar_name) == cultivar_name.lower()
    )
    database.execute(
        delete(BotanicalIdentityName).where(
            BotanicalIdentityName.botanical_identity_id == identity_id,
            BotanicalIdentityName.status_kind == "operator_synonym",
            func.lower(BotanicalIdentityName.scientific_name) == scientific_name.lower(),
            cultivar_filter,
        )
    )


def update_botanical_identity(
    database: Session,
    botanical_identity: BotanicalIdentity,
    payload: BotanicalIdentityUpdate,
) -> BotanicalIdentity:
    lock_identity_writes(database)
    for attempt in range(3):
        locked = database.scalar(
            select(BotanicalIdentity)
            .where(BotanicalIdentity.id == botanical_identity.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        target = locked if locked is not None else botanical_identity
        if target.merged_into_id is not None:
            raise BotanicalIdentityMergedError(target.merged_into_id)
        existing = find_duplicate(
            database, payload.scientific_name, payload.cultivar_name, for_share=True
        )
        if existing is not None and existing.id != target.id:
            raise BotanicalIdentityConflictError(existing.id)
        name_changed = (
            target.scientific_name != payload.scientific_name
            or target.cultivar_name != payload.cultivar_name
        )
        fields_set = payload.model_fields_set
        dumped = payload.model_dump(exclude={"common_names"})
        optional_if_omitted = {"authorship", "trade_name", "cultivar_group"}
        fields = {
            field: value
            for field, value in dumped.items()
            if field != "common_name" and (field not in optional_if_omitted or field in fields_set)
        }
        previous_state = {field: getattr(target, field) for field in fields}
        previous_common_name = target.common_name
        update_common_names = "common_names" in fields_set and payload.common_names is not None
        update_legacy_common_name = not update_common_names and "common_name" in fields_set
        try:
            with database.begin_nested():
                if name_changed:
                    from florabase.botanical_identities.reconciliation import (
                        record_superseded_identity_name,
                    )

                    record_superseded_identity_name(
                        database,
                        target,
                        now=datetime.now(UTC),
                        source_provider="operator",
                    )
                for field, value in fields.items():
                    setattr(target, field, value)
                if update_common_names and payload.common_names is not None:
                    replace_common_names(database, target, payload.common_names, source="operator")
                elif update_legacy_common_name:
                    apply_legacy_common_name_update(
                        database,
                        target,
                        payload.common_name,
                        previous_common_name=previous_common_name,
                    )
                if name_changed:
                    remove_matching_operator_synonyms(
                        database,
                        target.id,
                        payload.scientific_name,
                        payload.cultivar_name,
                    )
                database.flush()
            return target
        except IntegrityError as error:
            if _constraint_name(error) != UNIQUE_IDENTITY_CONSTRAINT:
                raise
            for field, value in previous_state.items():
                setattr(target, field, value)
            if update_common_names or update_legacy_common_name:
                target.common_name = previous_common_name
            existing = find_duplicate(
                database, payload.scientific_name, payload.cultivar_name, for_share=True
            )
            if existing is not None and existing.id != target.id:
                raise BotanicalIdentityConflictError(existing.id) from error
            if attempt == 2:
                raise BotanicalIdentityConflictError(None) from error
    raise BotanicalIdentityConflictError(None)  # pragma: no cover


def _extract_inline_cultivar(raw_name: str) -> str | None:
    normalized = normalize_whitespace(raw_name)
    quoted = _INLINE_QUOTED_CULTIVAR_EXTRACT_RE.search(normalized)
    if quoted is not None:
        extracted = quoted.group(1) or quoted.group(2)
        if extracted:
            cleaned = normalize_whitespace(extracted)
            return cleaned or None
    cv_match = _INLINE_CV_EXTRACT_RE.search(normalized)
    if cv_match is not None:
        cleaned = normalize_whitespace(cv_match.group(1)).strip("'\"\u2018\u2019\u201c\u201d")
        return cleaned or None
    return None


def _normalized_identity_match_key(
    scientific_name: str, cultivar_name: str | None
) -> tuple[str, str]:
    analysis = analyze_identity_name(scientific_name, cultivar_name)
    stem = analysis.canonical_stem.casefold()
    cultivar = cultivar_name or _extract_inline_cultivar(scientific_name)
    return stem, normalize_whitespace(cultivar).casefold() if cultivar else ""


def _rank_merge_candidates(
    database: Session, identity: BotanicalIdentity
) -> list[IdentityMergeCandidate]:
    if identity.merged_into_id is not None:
        return []
    source_stem, source_cultivar = _normalized_identity_match_key(
        identity.scientific_name, identity.cultivar_name
    )
    active_rows = list(
        database.scalars(
            select(BotanicalIdentity).where(
                BotanicalIdentity.merged_into_id.is_(None),
                BotanicalIdentity.id != identity.id,
            )
        )
    )
    ranked: list[tuple[int, str, str, UUID, IdentityMergeCandidate]] = []
    for candidate in active_rows:
        cand_stem, cand_cultivar = _normalized_identity_match_key(
            candidate.scientific_name, candidate.cultivar_name
        )
        if cand_stem == source_stem and source_cultivar and cand_cultivar == source_cultivar:
            tier = 0
            match_rank: IdentityMergeCandidateRank = "exact_name_and_cultivar"
        elif cand_stem == source_stem:
            tier = 1
            match_rank = "same_scientific_name"
        else:
            tier = 2
            match_rank = "other"
        ranked.append(
            (
                tier,
                candidate.scientific_name.casefold(),
                (candidate.cultivar_name or "").casefold(),
                candidate.id,
                IdentityMergeCandidate(
                    id=candidate.id,
                    scientific_name=candidate.scientific_name,
                    cultivar_name=candidate.cultivar_name,
                    common_name=candidate.common_name,
                    display_label=format_identity_display_label(
                        candidate.scientific_name,
                        candidate.cultivar_name,
                        candidate.cultivar_group,
                    ),
                    updated_at=candidate.updated_at,
                    match_rank=match_rank,
                ),
            )
        )
    ranked.sort(key=lambda item: (item[0], item[1], item[2], item[3]))
    return [item[4] for item in ranked]


def _short_record_label(label: str | None, record_id: UUID) -> str:
    return label if label else f"#{str(record_id)[:8]}"


def inspect_botanical_identity_usage(
    database: Session,
    identity_id: UUID,
    *,
    include_items: bool = True,
    include_merge_candidates: bool = True,
    item_limit: int = USAGE_ITEM_LIMIT,
) -> BotanicalIdentityUsageResponse:
    """Single source of truth for every dependency and delete blocker of a BotanicalIdentity."""
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None:
        raise BotanicalIdentityNotFoundError

    from florabase.botanical_profiles.model import BotanicalProfileFieldApplication
    from florabase.collection_photos.model import BotanicalIdentityCoverImage
    from florabase.crosses.model import ExternalParent
    from florabase.enrichment_sources.model import EnrichmentSourceState
    from florabase.external_botany.model import ExternalTaxonLink
    from florabase.identifications.model import Identification
    from florabase.native_range_enrichment.model import NativeRangeApplication, WcvpLink
    from florabase.schedule.model import ScheduledActivity
    from florabase.species_articles.model import IdentityArticle, IdentityNotes
    from florabase.taxonomy.model import WfoLink

    groups: list[IdentityUsageGroup] = []

    # 1. Collection dependencies (all lifecycles; ON DELETE RESTRICT)
    seed_lot_count = int(
        database.scalar(
            select(func.count())
            .select_from(SeedLot)
            .where(SeedLot.botanical_identity_id == identity_id)
        )
        or 0
    )
    if seed_lot_count:
        items = (
            [
                IdentityUsageItem(
                    kind="seed_lots",
                    id=row.id,
                    display_label=_short_record_label(row.label, row.id),
                    link_path=f"#/seeds/{row.id}",
                )
                for row in database.scalars(
                    select(SeedLot)
                    .where(SeedLot.botanical_identity_id == identity_id)
                    .order_by(SeedLot.created_at.desc(), SeedLot.id.desc())
                    .limit(item_limit)
                )
            ]
            if include_items
            else []
        )
        groups.append(
            IdentityUsageGroup(
                kind="seed_lots",
                category="collection",
                disposition="blocks",
                count=seed_lot_count,
                truncated=include_items and seed_lot_count > len(items),
                items=items,
            )
        )

    plant_count = int(
        database.scalar(
            select(func.count())
            .select_from(Plant)
            .where(Plant.botanical_identity_id == identity_id)
        )
        or 0
    )
    if plant_count:
        items = (
            [
                IdentityUsageItem(
                    kind="plants",
                    id=row.id,
                    display_label=_short_record_label(row.label, row.id),
                    link_path=f"#/plants/{row.id}",
                )
                for row in database.scalars(
                    select(Plant)
                    .where(Plant.botanical_identity_id == identity_id)
                    .order_by(Plant.created_at.desc(), Plant.id.desc())
                    .limit(item_limit)
                )
            ]
            if include_items
            else []
        )
        groups.append(
            IdentityUsageGroup(
                kind="plants",
                category="collection",
                disposition="blocks",
                count=plant_count,
                truncated=include_items and plant_count > len(items),
                items=items,
            )
        )

    plant_group_count = int(
        database.scalar(
            select(func.count())
            .select_from(PlantGroup)
            .where(PlantGroup.botanical_identity_id == identity_id)
        )
        or 0
    )
    if plant_group_count:
        items = (
            [
                IdentityUsageItem(
                    kind="plant_groups",
                    id=row.id,
                    display_label=_short_record_label(row.label, row.id),
                    link_path=f"#/plant-groups/{row.id}",
                )
                for row in database.scalars(
                    select(PlantGroup)
                    .where(PlantGroup.botanical_identity_id == identity_id)
                    .order_by(PlantGroup.created_at.desc(), PlantGroup.id.desc())
                    .limit(item_limit)
                )
            ]
            if include_items
            else []
        )
        groups.append(
            IdentityUsageGroup(
                kind="plant_groups",
                category="collection",
                disposition="blocks",
                count=plant_group_count,
                truncated=include_items and plant_group_count > len(items),
                items=items,
            )
        )

    vegetative_lot_count = int(
        database.scalar(
            select(func.count())
            .select_from(VegetativeLot)
            .where(VegetativeLot.botanical_identity_id == identity_id)
        )
        or 0
    )
    if vegetative_lot_count:
        items = (
            [
                IdentityUsageItem(
                    kind="vegetative_lots",
                    id=row.id,
                    display_label=_short_record_label(row.label, row.id),
                    link_path=f"#/cuttings/{row.id}",
                )
                for row in database.scalars(
                    select(VegetativeLot)
                    .where(VegetativeLot.botanical_identity_id == identity_id)
                    .order_by(VegetativeLot.created_at.desc(), VegetativeLot.id.desc())
                    .limit(item_limit)
                )
            ]
            if include_items
            else []
        )
        groups.append(
            IdentityUsageGroup(
                kind="vegetative_lots",
                category="collection",
                disposition="blocks",
                count=vegetative_lot_count,
                truncated=include_items and vegetative_lot_count > len(items),
                items=items,
            )
        )

    identification_count = int(
        database.scalar(
            select(func.count())
            .select_from(Identification)
            .where(Identification.botanical_identity_id == identity_id)
        )
        or 0
    )
    if identification_count:
        id_items: list[IdentityUsageItem] = []
        if include_items:
            for ident in database.scalars(
                select(Identification)
                .where(Identification.botanical_identity_id == identity_id)
                .order_by(Identification.created_at.desc(), Identification.id.desc())
                .limit(item_limit)
            ):
                if ident.plant_id is not None:
                    target_path: str | None = f"#/plants/{ident.plant_id}"
                elif ident.plant_group_id is not None:
                    target_path = f"#/plant-groups/{ident.plant_group_id}"
                elif ident.seed_lot_id is not None:
                    target_path = f"#/seeds/{ident.seed_lot_id}"
                elif ident.vegetative_lot_id is not None:
                    target_path = f"#/cuttings/{ident.vegetative_lot_id}"
                else:
                    target_path = None
                label = (
                    f"{ident.basis} · #{str(ident.id)[:8]}"
                    if ident.basis
                    else f"#{str(ident.id)[:8]}"
                )
                id_items.append(
                    IdentityUsageItem(
                        kind="identifications",
                        id=ident.id,
                        display_label=label,
                        link_path=target_path,
                    )
                )
        groups.append(
            IdentityUsageGroup(
                kind="identifications",
                category="collection",
                disposition="blocks",
                count=identification_count,
                truncated=include_items and identification_count > len(id_items),
                items=id_items,
            )
        )

    scheduled_activity_count = int(
        database.scalar(
            select(func.count())
            .select_from(ScheduledActivity)
            .where(ScheduledActivity.botanical_identity_id == identity_id)
        )
        or 0
    )
    if scheduled_activity_count:
        items = (
            [
                IdentityUsageItem(
                    kind="scheduled_activities",
                    id=row.id,
                    display_label=row.title,
                    link_path="#/schedule",
                )
                for row in database.scalars(
                    select(ScheduledActivity)
                    .where(ScheduledActivity.botanical_identity_id == identity_id)
                    .order_by(ScheduledActivity.due_on.desc(), ScheduledActivity.id.desc())
                    .limit(item_limit)
                )
            ]
            if include_items
            else []
        )
        groups.append(
            IdentityUsageGroup(
                kind="scheduled_activities",
                category="collection",
                disposition="blocks",
                count=scheduled_activity_count,
                truncated=include_items and scheduled_activity_count > len(items),
                items=items,
            )
        )

    external_parent_count = int(
        database.scalar(
            select(func.count())
            .select_from(ExternalParent)
            .where(ExternalParent.botanical_identity_id == identity_id)
        )
        or 0
    )
    if external_parent_count:
        items = (
            [
                IdentityUsageItem(
                    kind="external_parents",
                    id=row.id,
                    display_label=row.name,
                    link_path="#/crosses",
                )
                for row in database.scalars(
                    select(ExternalParent)
                    .where(ExternalParent.botanical_identity_id == identity_id)
                    .order_by(ExternalParent.created_at.desc(), ExternalParent.id.desc())
                    .limit(item_limit)
                )
            ]
            if include_items
            else []
        )
        groups.append(
            IdentityUsageGroup(
                kind="external_parents",
                category="collection",
                disposition="blocks",
                count=external_parent_count,
                truncated=include_items and external_parent_count > len(items),
                items=items,
            )
        )

    # 2. Media dependency (removable on confirm)
    cover_count = int(
        database.scalar(
            select(func.count())
            .select_from(BotanicalIdentityCoverImage)
            .where(BotanicalIdentityCoverImage.botanical_identity_id == identity_id)
        )
        or 0
    )
    if cover_count:
        cover_items = (
            [
                IdentityUsageItem(
                    kind="cover_image",
                    id=cover_id,
                    display_label=format_identity_display_label(
                        identity.scientific_name,
                        identity.cultivar_name,
                        identity.cultivar_group,
                    ),
                    link_path=f"#/identities/{identity_id}?tab=photos",
                )
                for cover_id in database.scalars(
                    select(BotanicalIdentityCoverImage.id)
                    .where(BotanicalIdentityCoverImage.botanical_identity_id == identity_id)
                    .limit(1)
                )
            ]
            if include_items
            else []
        )
        groups.append(
            IdentityUsageGroup(
                kind="cover_image",
                category="media",
                disposition="remove_on_confirm",
                count=cover_count,
                truncated=False,
                items=cover_items,
            )
        )

    # 3. History & reconciliation dependencies (block permanent delete)
    merged_into_item: IdentityUsageItem | None = None
    if identity.merged_into_id is not None:
        survivor = database.get(BotanicalIdentity, identity.merged_into_id)
        survivor_label = (
            format_identity_display_label(
                survivor.scientific_name, survivor.cultivar_name, survivor.cultivar_group
            )
            if survivor is not None
            else str(identity.merged_into_id)
        )
        merged_into_item = IdentityUsageItem(
            kind="merged_into",
            id=identity.merged_into_id,
            display_label=survivor_label,
            link_path=f"#/identities/{identity.merged_into_id}",
        )
        groups.append(
            IdentityUsageGroup(
                kind="merged_into",
                category="history",
                disposition="blocks",
                count=1,
                truncated=False,
                items=[merged_into_item] if include_items else [],
            )
        )

    merged_identities_count = int(
        database.scalar(
            select(func.count())
            .select_from(BotanicalIdentity)
            .where(BotanicalIdentity.merged_into_id == identity_id)
        )
        or 0
    )
    if merged_identities_count:
        items = (
            [
                IdentityUsageItem(
                    kind="merged_identities",
                    id=row.id,
                    display_label=format_identity_display_label(
                        row.scientific_name, row.cultivar_name, row.cultivar_group
                    ),
                    link_path=f"#/identities/{row.id}",
                )
                for row in database.scalars(
                    select(BotanicalIdentity)
                    .where(BotanicalIdentity.merged_into_id == identity_id)
                    .order_by(BotanicalIdentity.created_at.desc(), BotanicalIdentity.id.desc())
                    .limit(item_limit)
                )
            ]
            if include_items
            else []
        )
        groups.append(
            IdentityUsageGroup(
                kind="merged_identities",
                category="history",
                disposition="blocks",
                count=merged_identities_count,
                truncated=include_items and merged_identities_count > len(items),
                items=items,
            )
        )

    reconciliation_count = int(
        database.scalar(
            select(func.count())
            .select_from(BotanicalIdentityReconciliation)
            .where(
                or_(
                    BotanicalIdentityReconciliation.identity_id == identity_id,
                    BotanicalIdentityReconciliation.duplicate_identity_id == identity_id,
                )
            )
        )
        or 0
    )
    if reconciliation_count:
        groups.append(
            IdentityUsageGroup(
                kind="reconciliation_history",
                category="history",
                disposition="blocks",
                count=reconciliation_count,
                truncated=False,
                items=[],
            )
        )

    historical_origin_count = int(
        database.scalar(
            select(func.count())
            .select_from(BotanicalIdentityName)
            .where(BotanicalIdentityName.origin_identity_id == identity_id)
        )
        or 0
    )
    if historical_origin_count:
        groups.append(
            IdentityUsageGroup(
                kind="historical_names_origin",
                category="history",
                disposition="blocks",
                count=historical_origin_count,
                truncated=False,
                items=[],
            )
        )

    # 4. Enrichment evidence & cached links (auto-purged on delete)
    enrichment_counts: tuple[int | None, ...] = (
        database.scalar(
            select(func.count())
            .select_from(NativeRangeApplication)
            .where(NativeRangeApplication.identity_id == identity_id)
        ),
        database.scalar(
            select(func.count())
            .select_from(BotanicalProfileFieldApplication)
            .where(BotanicalProfileFieldApplication.botanical_identity_id == identity_id)
        ),
        database.scalar(
            select(func.count())
            .select_from(EnrichmentSourceState)
            .where(EnrichmentSourceState.identity_id == identity_id)
        ),
        database.scalar(
            select(func.count()).select_from(WfoLink).where(WfoLink.identity_id == identity_id)
        ),
        database.scalar(
            select(func.count()).select_from(WcvpLink).where(WcvpLink.identity_id == identity_id)
        ),
        database.scalar(
            select(func.count())
            .select_from(ExternalTaxonLink)
            .where(ExternalTaxonLink.botanical_identity_id == identity_id)
        ),
        database.scalar(
            select(func.count())
            .select_from(IdentityArticle)
            .where(IdentityArticle.botanical_identity_id == identity_id)
        ),
    )
    enrichment_count = sum(int(value or 0) for value in enrichment_counts)
    if enrichment_count:
        groups.append(
            IdentityUsageGroup(
                kind="enrichment_evidence",
                category="enrichment",
                disposition="auto_purge",
                count=enrichment_count,
                truncated=False,
                items=[],
            )
        )

    # 5. The owner's own notes: deleted with the identity, so the dialog names them.
    notes_count = int(
        database.scalar(
            select(func.count())
            .select_from(IdentityNotes)
            .where(IdentityNotes.botanical_identity_id == identity_id)
        )
        or 0
    )
    if notes_count:
        groups.append(
            IdentityUsageGroup(
                kind="identity_notes",
                category="collection",
                disposition="auto_purge",
                count=notes_count,
                truncated=False,
                items=[],
            )
        )

    blocking_groups = [group for group in groups if group.disposition == "blocks"]
    cover_groups = [group for group in groups if group.disposition == "remove_on_confirm"]
    can_delete = not blocking_groups and not cover_groups
    can_delete_if_cover_removed = not blocking_groups and bool(cover_groups)
    merge_candidates = (
        _rank_merge_candidates(database, identity) if include_merge_candidates else []
    )

    return BotanicalIdentityUsageResponse(
        identity_id=identity_id,
        can_delete=can_delete,
        can_delete_if_cover_removed=can_delete_if_cover_removed,
        can_merge=identity.merged_into_id is None,
        merged_into=merged_into_item,
        groups=groups,
        merge_candidates=merge_candidates,
    )


def delete_botanical_identity(
    database: Session,
    botanical_identity: BotanicalIdentity,
    *,
    remove_cover: bool = False,
) -> None:
    lock_identity_writes(database)
    identity_id = botanical_identity.id
    from florabase.botanical_profiles.model import (
        BotanicalProfileFieldApplication,
        BotanicalProfileFieldAttribution,
    )
    from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset
    from florabase.native_range_enrichment.model import NativeRangeApplication
    from florabase.species_articles.service import delete_unread_articles

    # Serialize deletion with proposal Apply and duplicate merges before checking references.
    if (
        database.scalar(
            select(BotanicalIdentity)
            .where(BotanicalIdentity.id == identity_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        is None
    ):
        return

    usage = inspect_botanical_identity_usage(
        database,
        identity_id,
        include_items=False,
        include_merge_candidates=False,
    )
    blockers = [
        IdentityUsageBlocker(kind=group.kind, category=group.category, count=group.count)
        for group in usage.groups
        if group.disposition == "blocks"
        or (group.disposition == "remove_on_confirm" and not remove_cover)
    ]
    if blockers:
        if len(blockers) == 1 and blockers[0].kind == "cover_image":
            raise BotanicalIdentityCoverReferencedError(blockers=blockers)
        raise BotanicalIdentityReferencedError(blockers=blockers)

    if remove_cover:
        cover = database.scalar(
            select(BotanicalIdentityCoverImage)
            .where(BotanicalIdentityCoverImage.botanical_identity_id == identity_id)
            .with_for_update(of=BotanicalIdentityCoverImage)
        )
        if cover is not None:
            database.scalar(
                select(MediaAsset.id).where(MediaAsset.id == cover.media_asset_id).with_for_update()
            )
            database.delete(cover)
            database.flush()

    # Purge source-derived enrichment provenance in the same transaction.
    # Attributions referencing this identity's applications must be removed first (FK RESTRICT).
    database.execute(
        delete(BotanicalProfileFieldAttribution).where(
            BotanicalProfileFieldAttribution.botanical_identity_id == identity_id
        )
    )
    uses_pg = _uses_postgresql(database)
    if uses_pg:
        database.execute(
            text(
                "SELECT set_config('florabase.allow_identity_evidence_purge', :identity_id, true)"
            ),
            {"identity_id": str(identity_id)},
        )
    database.execute(
        delete(NativeRangeApplication).where(NativeRangeApplication.identity_id == identity_id)
    )
    database.execute(
        delete(BotanicalProfileFieldApplication).where(
            BotanicalProfileFieldApplication.botanical_identity_id == identity_id
        )
    )
    if uses_pg:
        database.execute(
            text("SELECT set_config('florabase.allow_identity_evidence_purge', '', true)")
        )

    database.delete(botanical_identity)
    database.flush()
    delete_unread_articles(database)


def get_botanical_identity(
    database: Session, botanical_identity_id: UUID
) -> BotanicalIdentity | None:
    return database.get(BotanicalIdentity, botanical_identity_id)


def list_botanical_identities(database: Session) -> list[BotanicalIdentity]:
    statement = (
        select(BotanicalIdentity)
        .where(BotanicalIdentity.merged_into_id.is_(None))
        .order_by(
            func.lower(BotanicalIdentity.scientific_name),
            func.lower(BotanicalIdentity.cultivar_name).nulls_first(),
            BotanicalIdentity.id,
        )
    )
    return list(database.scalars(statement))


def list_botanical_identity_directory(
    database: Session,
) -> list[
    tuple[
        BotanicalIdentity,
        Literal["local", "external"] | None,
        str | None,
        IdentityCollectionCounts,
    ]
]:
    from florabase.attachments.model import Attachment, AttachmentState
    from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset

    compact_cover_kind = case(
        (
            (MediaAsset.attachment_id.is_not(None))
            & (MediaAsset.state == "active")
            & (Attachment.state == AttachmentState.ACTIVE),
            "local",
        ),
        (BotanicalIdentityCoverImage.source_mode == "external", "external"),
        else_=None,
    )
    # Aggregate before joining: one directory query with no row multiplication or N+1 loads.
    counts = [
        select(model.botanical_identity_id.label("identity_id"), func.count().label("total"))
        .where(model.lifecycle == "active")
        .group_by(model.botanical_identity_id)
        .subquery()
        for model in (SeedLot, Plant, PlantGroup, VegetativeLot)
    ]
    sowings = (
        select(SeedLot.botanical_identity_id.label("identity_id"), func.count().label("total"))
        .select_from(Sowing)
        .join(SeedLot, Sowing.seed_lot_id == SeedLot.id)
        .where(Sowing.lifecycle == "active")
        .group_by(SeedLot.botanical_identity_id)
        .subquery()
    )
    counts.insert(1, sowings)
    counts.append(
        select(
            VegetativeLot.botanical_identity_id.label("identity_id"), func.count().label("total")
        )
        .select_from(PropagationAttempt)
        .join(VegetativeLot, PropagationAttempt.vegetative_lot_id == VegetativeLot.id)
        .where(PropagationAttempt.lifecycle == "active")
        .group_by(VegetativeLot.botanical_identity_id)
        .subquery()
    )
    statement = (
        select(
            BotanicalIdentity,
            compact_cover_kind,
            case(
                (
                    (MediaAsset.kind == "external") & (Attachment.state == AttachmentState.ACTIVE),
                    func.concat(
                        "/api/v1/media-assets/", MediaAsset.id, "/thumbnail?v=", Attachment.sha256
                    ),
                ),
                else_=MediaAsset.image_url,
            ),
            *[func.coalesce(c.c.total, 0) for c in counts],
        )
        .where(BotanicalIdentity.merged_into_id.is_(None))
        .outerjoin(
            BotanicalIdentityCoverImage,
            BotanicalIdentityCoverImage.botanical_identity_id == BotanicalIdentity.id,
        )
        .outerjoin(MediaAsset, MediaAsset.id == BotanicalIdentityCoverImage.media_asset_id)
        .outerjoin(Attachment, Attachment.id == MediaAsset.attachment_id)
        .order_by(
            func.lower(BotanicalIdentity.scientific_name),
            func.lower(BotanicalIdentity.cultivar_name).nulls_first(),
            BotanicalIdentity.id,
        )
    )
    for count in counts:
        statement = statement.outerjoin(count, count.c.identity_id == BotanicalIdentity.id)
    rows = database.execute(statement).all()
    return [
        (
            identity,
            cast(Literal["local", "external"] | None, cover_kind),
            cover_url,
            IdentityCollectionCounts(
                seed_lots=seeds,
                sowings=sown,
                plants=plants,
                plant_groups=groups,
                vegetative_lots=lots,
                propagation_attempts=attempts,
            ),
        )
        for identity, cover_kind, cover_url, seeds, sown, plants, groups, lots, attempts in rows
    ]


def list_identity_synonyms(
    database: Session,
    identity_id: UUID,
    status_kind: str | None = None,
) -> list[BotanicalIdentityName]:
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None:
        raise BotanicalIdentityNotFoundError
    return [
        name
        for name in recorded_names(database, [identity_id])[identity_id]
        if status_kind is None or name.status_kind == status_kind
    ]


def recorded_names(
    database: Session, identity_ids: Sequence[UUID]
) -> dict[UUID, list[BotanicalIdentityName]]:
    """The recorded names of several identities, oldest first, without those Kew lists."""
    found: dict[UUID, list[BotanicalIdentityName]] = {
        identity_id: [] for identity_id in identity_ids
    }
    for name in database.scalars(
        select(BotanicalIdentityName)
        .where(
            BotanicalIdentityName.botanical_identity_id.in_(identity_ids),
            BotanicalIdentityName.status_kind != "source_synonym",
        )
        .order_by(
            BotanicalIdentityName.effective_from.asc(),
            BotanicalIdentityName.id.asc(),
        )
    ):
        found[name.botanical_identity_id].append(name)
    return found


def search_kew_synonym_matches(
    database: Session,
    query: str,
) -> list[KewSynonymMatchResponse]:
    """Return active identities matched by a Kew WCVP synonym (one matched name per identity)."""
    from florabase.native_range_enrichment.kew_data import (
        active_wcvp_synonym_sql_clause,
        is_infraspecific_name,
    )

    term = query.strip()
    if len(term) < 2:
        return []
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"
    rows = database.execute(
        select(BotanicalIdentity.id, BotanicalIdentityName.scientific_name)
        .join(
            BotanicalIdentityName,
            BotanicalIdentityName.botanical_identity_id == BotanicalIdentity.id,
        )
        .where(
            BotanicalIdentity.merged_into_id.is_(None),
            active_wcvp_synonym_sql_clause(),
            BotanicalIdentityName.scientific_name.ilike(pattern, escape="\\"),
        )
        .order_by(BotanicalIdentity.id.asc(), BotanicalIdentityName.scientific_name.asc())
    ).all()
    best_by_identity: dict[UUID, str] = {}
    for ident_id, matched_name in rows:
        current = best_by_identity.get(ident_id)
        if current is None or (
            is_infraspecific_name(matched_name),
            matched_name.casefold(),
        ) < (is_infraspecific_name(current), current.casefold()):
            best_by_identity[ident_id] = matched_name
    return [
        KewSynonymMatchResponse(identity_id=ident_id, matched_name=name)
        for ident_id, name in best_by_identity.items()
    ]


def _lock_active_identity(database: Session, identity_id: UUID) -> BotanicalIdentity:
    # Serialize synonym validation with other synonym writes and reconciliation.
    identity = database.get(
        BotanicalIdentity, identity_id, populate_existing=True, with_for_update=True
    )
    if identity is None:
        raise BotanicalIdentityNotFoundError
    if identity.merged_into_id is not None:
        raise BotanicalIdentityMergedError(identity.merged_into_id)
    return identity


def _get_modifiable_operator_synonym(
    database: Session, identity_id: UUID, name_id: UUID
) -> tuple[BotanicalIdentity, BotanicalIdentityName]:
    identity = _lock_active_identity(database, identity_id)
    entry = database.get(BotanicalIdentityName, name_id, populate_existing=True)
    if entry is None or entry.botanical_identity_id != identity_id:
        raise SynonymNotFoundError
    if entry.status_kind != "operator_synonym":
        raise ImmutableHistoricalNameError
    return identity, entry


def _validate_operator_synonym_target(
    database: Session,
    identity: BotanicalIdentity,
    scientific_name: str,
    cultivar_name: str | None,
    *,
    exclude_name_id: UUID | None = None,
) -> None:
    if (
        scientific_name.casefold() == identity.scientific_name.casefold()
        and (cultivar_name or "").casefold() == (identity.cultivar_name or "").casefold()
    ):
        raise SynonymValidationError(
            code="synonym_equals_accepted_name",
            message=(
                "The proposed synonym is identical to the current accepted name "
                "of this botanical identity."
            ),
        )

    cultivar_filter = (
        BotanicalIdentityName.cultivar_name.is_(None)
        if cultivar_name is None
        else func.lower(BotanicalIdentityName.cultivar_name) == cultivar_name.lower()
    )
    filters = [
        BotanicalIdentityName.botanical_identity_id == identity.id,
        BotanicalIdentityName.status_kind != "source_synonym",
        func.lower(BotanicalIdentityName.scientific_name) == scientific_name.lower(),
        cultivar_filter,
    ]
    if exclude_name_id is not None:
        filters.append(BotanicalIdentityName.id != exclude_name_id)
    if database.scalar(select(BotanicalIdentityName).where(*filters)) is not None:
        raise SynonymValidationError(
            code="duplicate_identity_name",
            message="This botanical identity already has this synonym or historical name recorded.",
        )

    colliding = find_duplicate(database, scientific_name, cultivar_name)
    if colliding is not None and colliding.id != identity.id:
        raise BotanicalIdentityConflictError(
            colliding.id,
            message=(
                "Another active botanical identity already uses this name as its accepted name. "
                "Use duplicate-identity reconciliation to merge duplicate identities "
                "instead of adding it as a synonym."
            ),
        )


def _flush_synonym_write(database: Session) -> None:
    try:
        with database.begin_nested():
            database.flush()
    except IntegrityError as error:
        raise SynonymValidationError(
            code="duplicate_identity_name",
            message="This botanical identity already has this synonym or historical name recorded.",
        ) from error


def add_operator_synonym(
    database: Session,
    identity_id: UUID,
    payload: OperatorSynonymCreate,
) -> BotanicalIdentityName:
    identity = _lock_active_identity(database, identity_id)
    _validate_operator_synonym_target(
        database, identity, payload.scientific_name, payload.cultivar_name
    )

    now = datetime.now(UTC)
    entry = BotanicalIdentityName(
        botanical_identity_id=identity.id,
        scientific_name=payload.scientific_name,
        cultivar_name=payload.cultivar_name,
        common_name=payload.common_name,
        authorship=payload.authorship,
        status_kind="operator_synonym",
        source_provider="operator",
        source_version=payload.source_citation,
        source_taxon_id=None,
        accepted_source_taxon_id=None,
        origin_identity_id=None,
        effective_from=now,
        superseded_at=now,
        created_at=now,
    )
    database.add(entry)
    identity.updated_at = max(now, identity.updated_at + timedelta(microseconds=1))
    _flush_synonym_write(database)
    return entry


def update_operator_synonym(
    database: Session,
    identity_id: UUID,
    name_id: UUID,
    payload: OperatorSynonymUpdate,
) -> BotanicalIdentityName:
    identity, entry = _get_modifiable_operator_synonym(database, identity_id, name_id)
    _validate_operator_synonym_target(
        database,
        identity,
        payload.scientific_name,
        payload.cultivar_name,
        exclude_name_id=name_id,
    )

    now = datetime.now(UTC)
    entry.scientific_name = payload.scientific_name
    entry.cultivar_name = payload.cultivar_name
    entry.common_name = payload.common_name
    entry.authorship = payload.authorship
    entry.source_version = payload.source_citation
    identity.updated_at = max(now, identity.updated_at + timedelta(microseconds=1))
    _flush_synonym_write(database)
    return entry


def remove_operator_synonym(
    database: Session,
    identity_id: UUID,
    name_id: UUID,
) -> None:
    identity, entry = _get_modifiable_operator_synonym(database, identity_id, name_id)
    now = datetime.now(UTC)
    database.delete(entry)
    identity.updated_at = max(now, identity.updated_at + timedelta(microseconds=1))
    database.flush()


def _common_name_sort_key(
    row: BotanicalIdentityCommonName,
) -> tuple[bool, bool, str, datetime, UUID]:
    return (
        not row.is_preferred,
        row.language is None,
        row.language or "",
        row.created_at,
        row.id,
    )


def compute_common_name_cache(rows: Sequence[BotanicalIdentityCommonName]) -> str | None:
    """R1 display cache: first preferred by (language NULLS LAST, created_at, id), else first."""
    if not rows:
        return None
    ordered = sorted(rows, key=_common_name_sort_key)
    return ordered[0].name


def _load_identity_common_names(
    database: Session, identity_id: UUID
) -> list[BotanicalIdentityCommonName]:
    statement = (
        select(BotanicalIdentityCommonName)
        .where(BotanicalIdentityCommonName.botanical_identity_id == identity_id)
        .order_by(
            BotanicalIdentityCommonName.is_preferred.desc(),
            BotanicalIdentityCommonName.language.asc().nulls_last(),
            BotanicalIdentityCommonName.created_at.asc(),
            BotanicalIdentityCommonName.id.asc(),
        )
    )
    return list(database.scalars(statement))


def list_common_names_for_identities(
    database: Session, identity_ids: Sequence[UUID]
) -> dict[UUID, list[BotanicalIdentityCommonName]]:
    if not identity_ids:
        return {}
    statement = (
        select(BotanicalIdentityCommonName)
        .where(BotanicalIdentityCommonName.botanical_identity_id.in_(identity_ids))
        .order_by(
            BotanicalIdentityCommonName.is_preferred.desc(),
            BotanicalIdentityCommonName.language.asc().nulls_last(),
            BotanicalIdentityCommonName.created_at.asc(),
            BotanicalIdentityCommonName.id.asc(),
        )
    )
    grouped: dict[UUID, list[BotanicalIdentityCommonName]] = {}
    for row in database.scalars(statement):
        grouped.setdefault(row.botanical_identity_id, []).append(row)
    return grouped


def sync_common_name_cache(
    database: Session, identity: BotanicalIdentity, *, flush: bool = True
) -> str | None:
    rows = _load_identity_common_names(database, identity.id)
    cached = compute_common_name_cache(rows)
    identity.common_name = cached
    if flush:
        database.flush()
    return cached


def replace_common_names(
    database: Session,
    identity: BotanicalIdentity,
    entries: Sequence[BotanicalIdentityCommonNameWrite],
    *,
    source: Literal["operator", "gbif", "import", "wikidata"] = "operator",
) -> None:
    existing = _load_identity_common_names(database, identity.id)
    existing_by_key = {(row.name.lower(), row.language): row for row in existing}
    desired_keys = {(entry.name.lower(), entry.language) for entry in entries}

    # Remove rows no longer present and clear preferred flags first to avoid partial-index clashes.
    for row in existing:
        if (row.name.lower(), row.language) not in desired_keys:
            database.delete(row)
        elif row.is_preferred:
            row.is_preferred = False
    database.flush()

    base_time = datetime.now(UTC)
    for offset, entry in enumerate(entries):
        key = (entry.name.lower(), entry.language)
        if key in existing_by_key:
            row = existing_by_key[key]
            row.name = entry.name
            row.is_preferred = entry.is_preferred
        else:
            database.add(
                BotanicalIdentityCommonName(
                    botanical_identity_id=identity.id,
                    name=entry.name,
                    language=entry.language,
                    is_preferred=entry.is_preferred,
                    source=source,
                    created_at=base_time + timedelta(microseconds=offset),
                )
            )
    database.flush()
    sync_common_name_cache(database, identity)


def apply_legacy_common_name_update(
    database: Session,
    identity: BotanicalIdentity,
    new_common_name: str | None,
    *,
    previous_common_name: str | None,
) -> None:
    """R2 legacy write when only common_name is sent (common_names omitted)."""
    rows = _load_identity_common_names(database, identity.id)
    if new_common_name is not None:
        preferred = next((row for row in rows if row.is_preferred), None)
        if preferred is not None:
            if preferred.name != new_common_name:
                existing_same = next(
                    (
                        row
                        for row in rows
                        if row.id != preferred.id
                        and row.language == preferred.language
                        and row.name.lower() == new_common_name.lower()
                    ),
                    None,
                )
                if existing_same is not None:
                    preferred.is_preferred = False
                    database.flush()
                    existing_same.name = new_common_name
                    existing_same.is_preferred = True
                else:
                    preferred.name = new_common_name
        else:
            existing_null = next(
                (
                    row
                    for row in rows
                    if row.language is None and row.name.lower() == new_common_name.lower()
                ),
                None,
            )
            if existing_null is not None:
                existing_null.name = new_common_name
                existing_null.is_preferred = True
            else:
                database.add(
                    BotanicalIdentityCommonName(
                        botanical_identity_id=identity.id,
                        name=new_common_name,
                        language=None,
                        is_preferred=True,
                        source="operator",
                    )
                )
        database.flush()
        sync_common_name_cache(database, identity)
        return

    # new_common_name is None: only clear if it was the sole unlabelled preferred entry;
    # never delete other common names.
    if (
        previous_common_name is not None
        and len(rows) == 1
        and rows[0].language is None
        and rows[0].is_preferred
    ):
        database.delete(rows[0])
        database.flush()
    sync_common_name_cache(database, identity)


def add_missing_common_names(
    database: Session,
    identity: BotanicalIdentity,
    entries: Sequence[
        tuple[str | None, str]
        | tuple[str | None, str, Literal["operator", "gbif", "import", "wikidata"]]
    ],
    *,
    source: Literal["operator", "gbif", "import", "wikidata"] = "import",
) -> int:
    """R5 additive common-name import: add missing names, never remove or reorder.

    First entry per language becomes preferred only if the identity has no preferred entry
    for that language yet. Each entry may optionally provide a 3rd element overriding ``source``.
    """
    existing = _load_identity_common_names(database, identity.id)
    existing_keys = {(row.name.lower(), row.language) for row in existing}
    preferred_langs = {row.language for row in existing if row.is_preferred}
    base_time = datetime.now(UTC)
    added = 0
    for offset, item in enumerate(entries):
        if len(item) == 3:
            language, name, entry_source = item
        else:
            language, name = item
            entry_source = source
        key = (name.lower(), language)
        if key in existing_keys:
            continue
        is_preferred = language not in preferred_langs
        database.add(
            BotanicalIdentityCommonName(
                botanical_identity_id=identity.id,
                name=name,
                language=language,
                is_preferred=is_preferred,
                source=entry_source,
                created_at=base_time + timedelta(microseconds=offset),
            )
        )
        existing_keys.add(key)
        if is_preferred:
            preferred_langs.add(language)
        added += 1
    if added:
        database.flush()
        sync_common_name_cache(database, identity)
    return added


def preview_unlabelled_common_names(database: Session) -> UnlabelledCommonNamesPreview:
    unlabelled_count = int(
        database.scalar(
            select(func.count())
            .select_from(BotanicalIdentityCommonName)
            .where(BotanicalIdentityCommonName.language.is_(None))
        )
        or 0
    )
    affected_identities = int(
        database.scalar(
            select(func.count(func.distinct(BotanicalIdentityCommonName.botanical_identity_id)))
            .select_from(BotanicalIdentityCommonName)
            .where(BotanicalIdentityCommonName.language.is_(None))
        )
        or 0
    )
    return UnlabelledCommonNamesPreview(
        unlabelled_count=unlabelled_count,
        affected_identities=affected_identities,
    )


def assign_unlabelled_common_names_language(
    database: Session, language: str
) -> AssignUnlabelledLanguageResponse:
    lock_identity_writes(database)
    unlabelled = list(
        database.scalars(
            select(BotanicalIdentityCommonName)
            .where(BotanicalIdentityCommonName.language.is_(None))
            .order_by(
                BotanicalIdentityCommonName.botanical_identity_id.asc(),
                BotanicalIdentityCommonName.is_preferred.desc(),
                BotanicalIdentityCommonName.created_at.asc(),
                BotanicalIdentityCommonName.id.asc(),
            )
        )
    )
    if not unlabelled:
        return AssignUnlabelledLanguageResponse(
            language=language,
            updated_count=0,
            deduplicated_count=0,
            affected_identities=0,
        )

    identity_ids = sorted({row.botanical_identity_id for row in unlabelled})
    existing_target = list(
        database.scalars(
            select(BotanicalIdentityCommonName).where(
                BotanicalIdentityCommonName.botanical_identity_id.in_(identity_ids),
                BotanicalIdentityCommonName.language == language,
            )
        )
    )
    target_by_key: dict[tuple[UUID, str], BotanicalIdentityCommonName] = {
        (row.botanical_identity_id, row.name.lower()): row for row in existing_target
    }
    has_preferred: set[UUID] = {
        row.botanical_identity_id for row in existing_target if row.is_preferred
    }

    updated_count = 0
    deduplicated_count = 0
    for row in unlabelled:
        ident_id = row.botanical_identity_id
        dup = target_by_key.get((ident_id, row.name.lower()))
        if dup is not None:
            if row.is_preferred and ident_id not in has_preferred:
                dup.is_preferred = True
                has_preferred.add(ident_id)
            database.delete(row)
            deduplicated_count += 1
            continue
        if row.is_preferred:
            if ident_id in has_preferred:
                row.is_preferred = False
            else:
                has_preferred.add(ident_id)
        row.language = language
        target_by_key[(ident_id, row.name.lower())] = row
        updated_count += 1

    database.flush()
    identities = list(
        database.scalars(select(BotanicalIdentity).where(BotanicalIdentity.id.in_(identity_ids)))
    )
    for identity in identities:
        sync_common_name_cache(database, identity)

    return AssignUnlabelledLanguageResponse(
        language=language,
        updated_count=updated_count,
        deduplicated_count=deduplicated_count,
        affected_identities=len(identity_ids),
    )
