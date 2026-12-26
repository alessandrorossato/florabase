"""Kew WCVP synonyms and introduced countries (ENRICHMENT-011).

Holds the single read guard (in both Python and SQL, side-by-side for parity testing),
release-safe syncing of ``source_synonym`` rows and ``enrichment_source_states.details``
``introduced_ranges``, and the read-only projection for ``GET /kew-data``.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import ColumnElement, and_, delete, exists, func, or_, select
from sqlalchemy.orm import Session

from florabase.application_settings.model import ApplicationSettings
from florabase.botanical_identities.model import BotanicalIdentity, BotanicalIdentityName
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.state import (
    disabled_keys,
    introduced_ranges,
    set_introduced_ranges,
)
from florabase.geographic_places.model import GeographicPlace
from florabase.geographic_places.service import display_path
from florabase.native_range_enrichment.crosswalk import (
    GEOGRAPHY_SOURCE,
    PLACED,
    classify,
    covers_country,
    current_crosswalk,
)
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.schemas import (
    IntroducedCountryResponse,
    IntroducedUnplacedAreaResponse,
    KewIdentityDataResponse,
    KewSynonymResponse,
)
from florabase.native_range_enrichment.service import (
    EnrichmentNotFoundError,
    is_identity_snapshot_stale,
)
from florabase.native_range_enrichment.source import (
    SourceMetadata,
    SourceUnavailableError,
    WcvpSource,
    WcvpSynonym,
)
from florabase.taxonomy.staleness import name_key

# Column length of BotanicalIdentityName; one over-long Kew row must not fail a save.
_MAX_NAME_LENGTH = 255
_PLACED_MAPPINGS = frozenset({"equivalent", "part_of_country"})
_INFRASPECIFIC_MARKERS = frozenset(
    {
        "subsp.",
        "ssp.",
        "var.",
        "subvar.",
        "f.",
        "forma",
        "subf.",
        "convar.",
        "provar.",
        "prol.",
        "nothosubsp.",
        "nothovar.",
        "nothof.",
        "lusus",
        "grex",
    }
)


def _area_name(row: Mapping[str, str]) -> str:
    for key in ("area", "area_code_l3", "region", "continent"):
        value = row.get(key)
        if value:
            return value
    return "?"


def is_infraspecific_name(name: str) -> bool:
    tokens = name.split()
    return any(token.casefold() in _INFRASPECIFIC_MARKERS for token in tokens[1:])


def sort_kew_synonyms(synonyms: Sequence[KewSynonymResponse]) -> list[KewSynonymResponse]:
    """Species names first, then infraspecific names, alphabetical within each group."""
    return sorted(
        synonyms,
        key=lambda item: (is_infraspecific_name(item.name), item.name.casefold()),
    )


# ---------------------------------------------------------------------------
# Shared read guard: Python and SQL definitions side-by-side for parity tests.
# ---------------------------------------------------------------------------


def sql_name_key(expr: Any) -> ColumnElement[str]:
    """PostgreSQL equivalent of ``taxonomy.staleness.name_key``."""
    return func.lower(
        func.regexp_replace(func.btrim(func.coalesce(expr, "")), "[[:space:]]+", " ", "g")
    )


def is_active_wcvp_link_for_identity(
    database: Session,
    identity: BotanicalIdentity,
    link: WcvpLink | None,
    *,
    wcvp_disabled: bool | None = None,
    wcvp_excluded: bool | None = None,
) -> bool:
    """Python read guard: True iff ``link`` is current, valid, enabled and not excluded."""
    if wcvp_disabled is None:
        wcvp_disabled = "wcvp" in disabled_keys(database)
    if wcvp_disabled or link is None:
        return False
    if wcvp_excluded is None:
        state = database.get(EnrichmentSourceState, (identity.id, "wcvp"))
        wcvp_excluded = bool(state is not None and state.excluded)
    if wcvp_excluded:
        return False
    if not isinstance(link.source, Mapping):
        return False
    version = link.source.get("version")
    if not isinstance(version, str) or not version:
        return False
    return not is_identity_snapshot_stale(link.identity_snapshot, identity)


def active_wcvp_link_sql_clause(
    *,
    identity_model: Any = BotanicalIdentity,
    link_model: Any = WcvpLink,
) -> ColumnElement[bool]:
    """SQL read guard matching ``is_active_wcvp_link_for_identity``.

    The owner's source switch is read inside the clause, so a search needs no extra query.
    """
    return and_(
        ~exists(
            select(1)
            .select_from(ApplicationSettings)
            .where(
                ApplicationSettings.id == 1,
                ApplicationSettings.disabled_enrichment_sources.contains(["wcvp"]),
            )
        ),
        link_model.identity_id == identity_model.id,
        func.jsonb_typeof(link_model.source) == "object",
        func.jsonb_typeof(link_model.source["version"]) == "string",
        link_model.source["version"].astext != "",
        func.jsonb_typeof(link_model.identity_snapshot) == "object",
        func.jsonb_typeof(link_model.identity_snapshot["scientific_name"]) == "string",
        or_(
            link_model.identity_snapshot["cultivar_name"].is_(None),
            func.jsonb_typeof(link_model.identity_snapshot["cultivar_name"]).in_(
                ("null", "string")
            ),
        ),
        sql_name_key(link_model.identity_snapshot["scientific_name"].astext)
        == sql_name_key(identity_model.scientific_name),
        sql_name_key(link_model.identity_snapshot["cultivar_name"].astext)
        == sql_name_key(identity_model.cultivar_name),
        ~exists(
            select(1)
            .select_from(EnrichmentSourceState)
            .where(
                EnrichmentSourceState.identity_id == identity_model.id,
                EnrichmentSourceState.source_key == "wcvp",
                EnrichmentSourceState.excluded.is_(True),
            )
        ),
    )


def active_wcvp_synonym_sql_clause(
    *,
    identity_model: Any = BotanicalIdentity,
    name_model: Any = BotanicalIdentityName,
) -> ColumnElement[bool]:
    """SQL predicate for a ``BotanicalIdentityName`` row being an active Kew synonym."""
    return and_(
        name_model.status_kind == "source_synonym",
        name_model.source_provider == "wcvp",
        sql_name_key(name_model.scientific_name) != sql_name_key(identity_model.scientific_name),
        exists(
            select(1)
            .select_from(WcvpLink)
            .where(
                active_wcvp_link_sql_clause(identity_model=identity_model, link_model=WcvpLink),
                WcvpLink.external_id == name_model.accepted_source_taxon_id,
                WcvpLink.source["version"].astext == name_model.source_version,
            )
        ),
    )


# ---------------------------------------------------------------------------
# Release check and sync
# ---------------------------------------------------------------------------


def _same_release(stored: object, metadata: SourceMetadata) -> bool:
    """Same provider, release and archive. When it was downloaded does not matter: installing the
    same release again must not leave every existing link without Kew data."""
    if not isinstance(stored, Mapping):
        return False
    present = metadata.model_dump(mode="json")
    return {**stored, "retrieved_at": None} == {**present, "retrieved_at": None}


def link_matches_source(link: WcvpLink, source: WcvpSource) -> bool:
    """True iff ``link`` was made from the release in ``source`` and its taxon is unchanged."""
    try:
        metadata = source.metadata()
        if not _same_release(link.source, metadata):
            return False
        taxon = source.taxon(link.external_id)
        if link.taxon != taxon.model_dump(mode="json"):
            return False
    except SourceUnavailableError:
        return False
    return True


def _build_introduced_payload(
    link: WcvpLink,
    source: WcvpSource,
    metadata: SourceMetadata,
) -> dict[str, object]:
    rows = source.distribution(link.external_id)
    placed_units: dict[str, set[str]] = defaultdict(set)
    placed_areas: dict[str, set[str]] = defaultdict(set)
    unplaced_map: dict[tuple[str, str], dict[str, str]] = {}

    for row in rows:
        assertion = classify(row)
        if assertion.status != "introduced":
            continue
        code = row.get("area_code_l3", "")
        area_name = _area_name(row)
        if assertion.mapping in _PLACED_MAPPINGS and code in PLACED:
            iso = PLACED[code]
            placed_units[iso].add(code)
            placed_areas[iso].add(area_name)
        else:
            unplaced_key = (code or area_name, area_name)
            unplaced_map[unplaced_key] = {"code": code or area_name, "name": area_name}

    countries: list[dict[str, object]] = []
    for iso in sorted(placed_units):
        units = placed_units[iso]
        whole = covers_country(iso, units)
        countries.append(
            {
                "code": iso,
                "coverage": "whole" if whole else "part",
                "areas": [] if whole else sorted(placed_areas[iso], key=str.casefold),
            }
        )

    unplaced = sorted(unplaced_map.values(), key=lambda item: item["name"].casefold())
    return {
        "format_version": 1,
        "source_version": metadata.version,
        "source_checksum": metadata.checksum,
        "crosswalk_version": current_crosswalk(metadata.version),
        "external_id": link.external_id,
        "taxon_name": str(link.taxon.get("name") or ""),
        "retrieved_at": metadata.retrieved_at,
        "countries": countries,
        "unplaced": unplaced,
    }


def sync_wcvp_kew_data(
    database: Session,
    identity_id: UUID,
    source: WcvpSource,
    *,
    preloaded_synonyms: Mapping[str, Sequence[WcvpSynonym]] | None = None,
) -> bool:
    """Replace Kew synonyms and introduced countries in one transaction.

    Refuses to mix releases: if the stored link's ``source`` or ``taxon`` differs from ``source``,
    writes nothing and preserves existing stored data.
    """
    # The lock keeps two refreshes of one identity from both inserting the same rows.
    identity = database.get(
        BotanicalIdentity, identity_id, populate_existing=True, with_for_update=True
    )
    link = database.get(WcvpLink, identity_id, populate_existing=True)
    if (
        identity is None
        or link is None
        or is_identity_snapshot_stale(link.identity_snapshot, identity)
    ):
        return False
    if not link_matches_source(link, source):
        return False

    metadata = SourceMetadata.model_validate(link.source)
    accepted_name_key = name_key(str(link.taxon.get("name") or ""))

    if preloaded_synonyms is not None and link.external_id in preloaded_synonyms:
        raw_synonyms = list(preloaded_synonyms[link.external_id])
    else:
        raw_synonyms = source.synonyms_for_accepted(link.external_id)

    introduced_payload = _build_introduced_payload(link, source, metadata)
    now = datetime.now(UTC)

    with database.begin_nested():
        database.execute(
            delete(BotanicalIdentityName).where(
                BotanicalIdentityName.botanical_identity_id == identity_id,
                BotanicalIdentityName.status_kind == "source_synonym",
                BotanicalIdentityName.source_provider == "wcvp",
            )
        )
        seen_keys: set[str] = set()
        for syn in raw_synonyms:
            syn_key = name_key(syn.name)
            if not syn_key or syn_key == accepted_name_key or syn_key in seen_keys:
                continue
            if len(syn.name) > _MAX_NAME_LENGTH:
                continue
            seen_keys.add(syn_key)
            database.add(
                BotanicalIdentityName(
                    botanical_identity_id=identity_id,
                    scientific_name=syn.name,
                    cultivar_name=None,
                    common_name=None,
                    authorship=syn.authorship[:_MAX_NAME_LENGTH] or None,
                    status_kind="source_synonym",
                    source_provider="wcvp",
                    source_version=metadata.version,
                    source_taxon_id=syn.external_id,
                    accepted_source_taxon_id=link.external_id,
                    origin_identity_id=None,
                    effective_from=now,
                    superseded_at=now,
                    created_at=now,
                )
            )
        set_introduced_ranges(database, identity_id, introduced_payload)
    return True


def preload_synonyms_for_identities(
    database: Session,
    identity_ids: Sequence[UUID],
    source: WcvpSource,
) -> dict[str, list[WcvpSynonym]]:
    """Preload WCVP synonyms for all linked identities in one index scan."""
    if not identity_ids:
        return {}
    try:
        metadata = source.metadata()
    except SourceUnavailableError:
        return {}
    links = list(database.scalars(select(WcvpLink).where(WcvpLink.identity_id.in_(identity_ids))))
    external_ids = [
        link.external_id
        for link in links
        if link.external_id and _same_release(link.source, metadata)
    ]
    if not external_ids:
        return {}
    try:
        return source.synonyms_by_accepted_ids(external_ids)
    except SourceUnavailableError:
        return {}


# ---------------------------------------------------------------------------
# Read projection for GET /native-range-enrichment/kew-data
# ---------------------------------------------------------------------------


def get_kew_data(database: Session, identity_id: UUID) -> KewIdentityDataResponse:
    """Return active Kew synonyms and introduced countries without reading the WCVP SQLite file."""
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None:
        raise EnrichmentNotFoundError("Botanical identity not found.")
    link = database.get(WcvpLink, identity_id)
    if not is_active_wcvp_link_for_identity(database, identity, link):
        return KewIdentityDataResponse(available=False)
    assert link is not None
    try:
        metadata = SourceMetadata.model_validate(link.source)
    except ValidationError:
        return KewIdentityDataResponse(available=False)

    taxon_name = str(link.taxon.get("name") or "") or None
    identity_name_key = name_key(identity.scientific_name)

    # Non-source names (owner synonyms & historical names) take precedence and never show twice.
    owned_keys = {
        name_key(row.scientific_name)
        for row in database.scalars(
            select(BotanicalIdentityName).where(
                BotanicalIdentityName.botanical_identity_id == identity_id,
                BotanicalIdentityName.status_kind != "source_synonym",
                BotanicalIdentityName.cultivar_name.is_(None),
            )
        )
    }
    owned_keys.add(identity_name_key)

    synonym_rows = list(
        database.scalars(
            select(BotanicalIdentityName).where(
                BotanicalIdentityName.botanical_identity_id == identity_id,
                BotanicalIdentityName.status_kind == "source_synonym",
                BotanicalIdentityName.source_provider == "wcvp",
                BotanicalIdentityName.accepted_source_taxon_id == link.external_id,
                BotanicalIdentityName.source_version == metadata.version,
            )
        )
    )
    synonyms: list[KewSynonymResponse] = []
    seen_syn_keys: set[str] = set()
    for row in synonym_rows:
        key = name_key(row.scientific_name)
        if not key or key in owned_keys or key in seen_syn_keys:
            continue
        seen_syn_keys.add(key)
        synonyms.append(KewSynonymResponse(name=row.scientific_name, authorship=row.authorship))
    synonyms = sort_kew_synonyms(synonyms)

    introduced_countries: list[IntroducedCountryResponse] = []
    unplaced_areas: list[IntroducedUnplacedAreaResponse] = []

    raw_intro = introduced_ranges(database, identity_id)
    if (
        isinstance(raw_intro, dict)
        and raw_intro.get("external_id") == link.external_id
        and raw_intro.get("source_version") == metadata.version
    ):
        raw_countries = raw_intro.get("countries")
        if isinstance(raw_countries, list) and raw_countries:
            codes = [
                str(entry["code"])
                for entry in raw_countries
                if isinstance(entry, dict) and isinstance(entry.get("code"), str)
            ]
            if codes:
                src_name, src_version, src_code_type = GEOGRAPHY_SOURCE
                places_by_code = {
                    place.source_code: place
                    for place in database.scalars(
                        select(GeographicPlace).where(
                            GeographicPlace.source_name == src_name,
                            GeographicPlace.source_version == src_version,
                            GeographicPlace.source_code_type == src_code_type,
                            GeographicPlace.source_code.in_(codes),
                        )
                    )
                    if place.source_code is not None
                }
                all_places = _load_places_with_ancestors(database, list(places_by_code.values()))
                for entry in raw_countries:
                    if not isinstance(entry, dict):
                        continue
                    code = entry.get("code")
                    if not isinstance(code, str) or code not in places_by_code:
                        continue
                    place = places_by_code[code]
                    raw_cov = entry.get("coverage")
                    coverage: Literal["whole", "part"] = "part" if raw_cov == "part" else "whole"
                    raw_areas = entry.get("areas")
                    areas = (
                        [str(a) for a in raw_areas if isinstance(a, str)]
                        if isinstance(raw_areas, list)
                        else []
                    )
                    introduced_countries.append(
                        IntroducedCountryResponse(
                            geographic_place_id=place.id,
                            geographic_place_name=place.name,
                            geographic_place_path=display_path(place, all_places),
                            source_code=code,
                            coverage=coverage,
                            source_areas=areas,
                        )
                    )
                introduced_countries.sort(
                    key=lambda item: (
                        item.geographic_place_path.casefold(),
                        item.geographic_place_id,
                    )
                )

        raw_unplaced = raw_intro.get("unplaced")
        if isinstance(raw_unplaced, list):
            for entry in raw_unplaced:
                if (
                    isinstance(entry, dict)
                    and isinstance(entry.get("code"), str)
                    and isinstance(entry.get("name"), str)
                ):
                    unplaced_areas.append(
                        IntroducedUnplacedAreaResponse(
                            code=entry["code"],
                            name=entry["name"],
                        )
                    )
            unplaced_areas.sort(key=lambda item: item.name.casefold())

    return KewIdentityDataResponse(
        available=True,
        source=metadata,
        taxon_name=taxon_name,
        synonyms=synonyms,
        introduced_countries=introduced_countries,
        unplaced_introduced_areas=unplaced_areas,
    )


def _load_places_with_ancestors(
    database: Session, initial: Sequence[GeographicPlace]
) -> dict[UUID, GeographicPlace]:
    loaded: dict[UUID, GeographicPlace] = {place.id: place for place in initial}
    pending = {place.parent_id for place in initial if place.parent_id is not None} - set(loaded)
    while pending:
        parents = list(
            database.scalars(select(GeographicPlace).where(GeographicPlace.id.in_(pending)))
        )
        for parent in parents:
            loaded[parent.id] = parent
        pending = {p.parent_id for p in parents if p.parent_id is not None} - set(loaded)
    return loaded
