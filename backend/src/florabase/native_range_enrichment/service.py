from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import cast
from uuid import UUID, uuid7

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_matching.normalizer import HYBRID_SIGN, analyze_identity_name
from florabase.botanical_profiles.model import BotanicalProfile, BotanicalProfileNativeRange
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.state import accepted_areas, set_accepted_areas
from florabase.geographic_places.model import GeographicPlace
from florabase.geographic_places.service import display_path, list_geographic_places
from florabase.native_range_enrichment.crosswalk import (
    CROSSWALK_VERSIONS,
    GEOGRAPHY_SOURCE,
    PLACED,
    SPLITS,
    classify,
    covers_country,
    current_crosswalk,
    frozen_equivalences,
)
from florabase.native_range_enrichment.model import (
    NativeRangeApplication,
    NativeRangeProposal,
    NativeRangeRevision,
    WcvpLink,
)
from florabase.native_range_enrichment.schemas import (
    ApplicationResponse,
    ApplyWrite,
    ProposalEvidence,
    ProposalResponse,
    RangeArea,
    RangeAreaCountry,
    RangeChoice,
    SourceAssertion,
    WcvpLinkResponse,
)
from florabase.native_range_enrichment.source import (
    SourceMetadata,
    SourceUnavailableError,
    Taxon,
    TaxonMatch,
    WcvpSource,
)
from florabase.taxonomy.staleness import name_key

PLACED_MAPPINGS = frozenset({"equivalent", "part_of_country"})


class EnrichmentConflictError(Exception):
    pass


class WithdrawnRangeMappingError(EnrichmentConflictError):
    pass


class EnrichmentNotFoundError(Exception):
    pass


def identity_snapshot(identity: BotanicalIdentity) -> dict[str, object]:
    return {
        "scientific_name": identity.scientific_name,
        "cultivar_name": identity.cultivar_name,
        "common_name": identity.common_name,
        "updated_at": identity.updated_at.isoformat(),
    }


def is_identity_snapshot_stale(
    snapshot: Mapping[str, object] | None, identity: BotanicalIdentity
) -> bool:
    """Compare only scientific_name and cultivar_name, ignoring updated_at and common_name.

    Legacy snapshots containing updated_at/common_name remain readable and valid as long as
    the botanical name and cultivar match (ENRICHMENT-008, aligned with TAXONOMY-005).
    """
    if not isinstance(snapshot, Mapping):
        return True
    snap_scientific = snapshot.get("scientific_name")
    if not isinstance(snap_scientific, str):
        return True
    snap_cultivar = snapshot.get("cultivar_name")
    if snap_cultivar is not None and not isinstance(snap_cultivar, str):
        return True
    return name_key(snap_scientific) != name_key(identity.scientific_name) or name_key(
        snap_cultivar
    ) != name_key(identity.cultivar_name)


def identity_for_review(database: Session, identity_id: UUID) -> BotanicalIdentity:
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if identity is None:
        raise EnrichmentNotFoundError("Botanical identity not found.")
    return identity


def link_response(link: WcvpLink, identity: BotanicalIdentity) -> WcvpLinkResponse:
    return WcvpLinkResponse(
        version=link.version,
        taxon=Taxon.model_validate(link.taxon),
        source=SourceMetadata.model_validate(link.source),
        confirmed_at=link.confirmed_at,
        stale=is_identity_snapshot_stale(link.identity_snapshot, identity),
    )


def search_taxa(source: WcvpSource, query: str) -> list[TaxonMatch]:
    """Names that start as typed; without the exact name, first the same name as Kew writes it."""
    found = source.search(query)
    if name_key(query) in {name_key(taxon.name) for taxon in found}:
        return found
    analysis = analyze_identity_name(query)
    spellings = [variant.query_key for variant in analysis.lookup_variants[1:]]
    words = analysis.canonical_stem.split(" ")
    if len(words) > 1 and not analysis.is_hybrid:
        # WCVP writes the hybrid sign, before the epithet or before the genus.
        spellings.append(" ".join([words[0], HYBRID_SIGN, *words[1:]]))
        spellings.append(" ".join([HYBRID_SIGN, *words]))
    for spelling in spellings:
        same = [t for t in source.search(spelling) if name_key(t.name) == name_key(spelling)]
        if same:
            ids = {taxon.external_id for taxon in same}
            return [*same, *(taxon for taxon in found if taxon.external_id not in ids)][:25]
    return found


def confirm_link(
    database: Session, identity_id: UUID, external_id: str, checksum: str, source: WcvpSource
) -> WcvpLinkResponse:
    metadata = source.metadata()
    taxon = source.taxon(external_id)
    if checksum != metadata.checksum or not taxon.eligible:
        raise EnrichmentConflictError(
            "Select and confirm an accepted WCVP taxon from the reviewed snapshot."
        )
    identity = identity_for_review(database, identity_id)
    link = database.get(WcvpLink, identity_id)
    if link is None:
        link = WcvpLink(identity_id=identity_id)
        database.add(link)
    link.version = uuid7()
    link.external_id = taxon.external_id
    link.taxon = taxon.model_dump(mode="json")
    link.source = metadata.model_dump(mode="json")
    link.identity_snapshot = identity_snapshot(identity)
    link.confirmed_at = datetime.now(UTC)
    database.flush()
    return link_response(link, identity)


def range_version(database: Session, identity_id: UUID) -> int:
    return (
        database.scalar(
            select(NativeRangeRevision.version).where(
                NativeRangeRevision.identity_id == identity_id
            )
        )
        or 0
    )


def current_ids(database: Session, identity_id: UUID) -> list[UUID]:
    return list(
        database.scalars(
            select(BotanicalProfileNativeRange.geographic_place_id)
            .where(BotanicalProfileNativeRange.botanical_profile_id == identity_id)
            .order_by(BotanicalProfileNativeRange.geographic_place_id)
        )
    )


def propose(database: Session, identity_id: UUID, source: WcvpSource) -> ProposalResponse:
    metadata = source.metadata()
    identity = identity_for_review(database, identity_id)
    link = database.get(WcvpLink, identity_id)
    if link is None or is_identity_snapshot_stale(link.identity_snapshot, identity):
        raise EnrichmentConflictError(
            "Confirm the WCVP taxon for the current botanical identity first."
        )
    taxon = source.taxon(link.external_id)
    if (
        not taxon.eligible
        or taxon.model_dump(mode="json") != link.taxon
        or metadata.model_dump(mode="json") != link.source
    ):
        raise EnrichmentConflictError(
            "The confirmed source link is stale. Review and confirm it again."
        )
    rows = source.distribution(link.external_id)
    places = list_geographic_places(database)
    by_id = {p.id: p for p in places}
    by_code = {
        p.source_code: p
        for p in places
        if (p.source_name, p.source_version, p.source_code_type) == GEOGRAPHY_SOURCE
    }
    current = current_ids(database, identity_id)
    choices = {
        p: RangeChoice(
            place_id=p,
            name=by_id[p].name,
            path=display_path(by_id[p], places),
            code=by_id[p].source_code,
            change="CURRENT-ONLY",
        )
        for p in current
    }
    assertions = []
    units: dict[UUID, set[str]] = {}
    for row in rows:
        assertion = classify(row)
        if assertion.mapping in PLACED_MAPPINGS and assertion.status == "native":
            place = by_code.get(PLACED[row["area_code_l3"]])
            if place is None or place.retired_at is not None:
                assertion.mapping = "unresolved"
                assertion.note = "The exact canonical GeographicPlace is unavailable."
            else:
                assertion.place_ids = [place.id]
                if place.id not in choices:
                    choices[place.id] = RangeChoice(
                        place_id=place.id,
                        name=place.name,
                        path=display_path(place, places),
                        code=place.source_code,
                        change="ADD",
                    )
                choice = choices[place.id]
                if place.id in current:
                    choice.change = "KEEP"
                choice.assertions.append(assertion.assertion_id)
                choice.areas.append(row.get("area") or row["area_code_l3"])
                units.setdefault(place.id, set()).add(row["area_code_l3"])
        assertions.append(assertion)
    for place_id, codes in units.items():
        choice = choices[place_id]
        choice.areas.sort(key=str.casefold)
        if not covers_country(choice.code or "", codes):
            choice.coverage = "part"
    evidence = ProposalEvidence(
        link_version=link.version,
        identity_snapshot=identity_snapshot(identity),
        destination_version=range_version(database, identity_id),
        current_ids=current,
        source=metadata,
        taxon=taxon,
        retrieved_at=datetime.now(UTC),
        crosswalk_version=current_crosswalk(metadata.version),
        choices=sorted(choices.values(), key=lambda p: (p.path.casefold(), p.place_id)),
        assertions=assertions,
    )
    proposal = NativeRangeProposal(
        identity_id=identity_id, evidence=evidence.model_dump(mode="json")
    )
    database.add(proposal)
    database.flush()
    return inspect_proposal(database, identity_id, proposal.id)


def inspect_proposal(database: Session, identity_id: UUID, proposal_id: UUID) -> ProposalResponse:
    proposal = database.get(NativeRangeProposal, proposal_id)
    if proposal is None or proposal.identity_id != identity_id:
        raise EnrichmentNotFoundError("Native-range proposal not found.")
    application = database.get(NativeRangeApplication, proposal_id)
    return ProposalResponse(
        **ProposalEvidence.model_validate(proposal.evidence).model_dump(),
        id=proposal.id,
        created_at=proposal.created_at,
        applied_at=application.applied_at if application else None,
        application=ApplicationResponse(
            proposal_id=application.proposal_id,
            applied_at=application.applied_at,
            added=application.evidence["added"],
            kept=application.evidence["kept"],
            destination_version=application.evidence["destination_version_after"],
        )
        if application
        else None,
    )


def apply(
    database: Session, identity_id: UUID, proposal_id: UUID, selection: ApplyWrite
) -> ApplicationResponse:
    proposal = inspect_proposal(database, identity_id, proposal_id)
    try:
        release = proposal.source.reviewed_release()
    except ValueError as error:
        raise EnrichmentConflictError("The frozen source release is not approved.") from error
    try:
        equivalences = frozen_equivalences(release.version, proposal.crosswalk_version)
    except ValueError as error:
        raise EnrichmentConflictError(
            "The frozen crosswalk is not approved for this WCVP release."
        ) from error
    selected = set(selection.selected_place_ids)
    choices = {c.place_id: c for c in proposal.choices if c.change in {"ADD", "KEEP"}}
    if not selected <= choices.keys():
        raise EnrichmentConflictError("Only reviewed mapped native ranges may be selected.")
    # Canonical range writers already lock places before identity; use the same order.
    places = list(
        database.scalars(
            select(GeographicPlace)
            .where(GeographicPlace.id.in_(selected))
            .order_by(GeographicPlace.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    if len(places) != len(selected) or any(
        (p.source_name, p.source_version, p.source_code_type) != GEOGRAPHY_SOURCE
        or p.retired_at is not None
        or p.source_code != choices[p.id].code
        for p in places
    ):
        raise EnrichmentConflictError(
            "The mapped geography changed. Retrieve and review a new proposal."
        )
    identity = identity_for_review(database, identity_id)
    link = database.get(WcvpLink, identity_id, populate_existing=True)
    if (
        database.get(NativeRangeApplication, proposal_id, populate_existing=True) is not None
        or link is None
        or link.version != proposal.link_version
        or is_identity_snapshot_stale(link.identity_snapshot, identity)
        or is_identity_snapshot_stale(proposal.identity_snapshot, identity)
        or proposal.destination_version != range_version(database, identity_id)
        or proposal.current_ids != current_ids(database, identity_id)
        or link.source != proposal.source.model_dump(mode="json")
        or link.taxon != proposal.taxon.model_dump(mode="json")
    ):
        raise EnrichmentConflictError(
            "Proposal, identity, link or recorded ranges changed. Retrieve and re-review."
        )
    # In the historical allowlist CR could only come from COS. Freeze that original
    # decision in history, while refusing a new write under the withdrawn mapping.
    historical = proposal.crosswalk_version == CROSSWALK_VERSIONS[release.version][0]
    if historical and any(p.source_code == "CR" for p in places):
        raise WithdrawnRangeMappingError(
            "Costa Rica is no longer selectable from the historical COS mapping, which excludes "
            "Cocos Island. Deselect Costa Rica and retry, or retrieve a new proposal."
        )
    assertions = {assertion.assertion_id: assertion for assertion in proposal.assertions}
    for place in places:
        choice = choices[place.id]
        if not choice.assertions or any(
            (assertion := assertions.get(assertion_id)) is None
            or assertion.mapping not in PLACED_MAPPINGS
            or assertion.status != "native"
            or assertion.place_ids != [place.id]
            or assertion.original.get("plant_name_id") != proposal.taxon.external_id
            or any(
                assertion.original.get(flag) != "0"
                for flag in ("introduced", "extinct", "location_doubtful")
            )
            or equivalences.get(assertion.original.get("area_code_l3", "")) != place.source_code
            for assertion_id in choice.assertions
        ):
            raise EnrichmentConflictError(
                "The selected range lacks approved frozen evidence. Retrieve a new proposal."
            )
    added = sorted(p for p in selected if choices[p].change == "ADD")
    kept = sorted(set(proposal.current_ids))
    if added:
        database.execute(
            insert(BotanicalProfile)
            .values(botanical_identity_id=identity_id)
            .on_conflict_do_nothing(index_elements=[BotanicalProfile.botanical_identity_id])
        )
        for place_id in added:
            database.add(
                BotanicalProfileNativeRange(
                    botanical_profile_id=identity_id, geographic_place_id=place_id
                )
            )
        database.flush()
    application = NativeRangeApplication(
        proposal_id=proposal_id,
        identity_id=identity_id,
        evidence={
            "format_version": 1,
            "proposal": proposal.model_dump(mode="json"),
            "selected_place_ids": [str(p) for p in sorted(selected)],
            "added": [str(p) for p in added],
            "kept": [str(p) for p in kept],
            "removed": [],
            "destination_version_after": range_version(database, identity_id),
        },
    )
    database.add(application)
    database.flush()
    return ApplicationResponse(
        proposal_id=proposal_id,
        applied_at=application.applied_at,
        added=added,
        kept=kept,
        destination_version=range_version(database, identity_id),
    )


def source_areas_of(
    database: Session, identity_ids: Sequence[UUID]
) -> dict[UUID, dict[UUID, tuple[datetime, RangeChoice]]]:
    """The newest WCVP evidence of each place that WCVP added, with the time it was added.

    A place the owner had already recorded is only kept by an application, so it stays theirs.
    Per identity; one without any application is left out.
    """
    evidence: dict[UUID, dict[UUID, RangeChoice]] = {}
    added: dict[UUID, dict[UUID, datetime]] = {}
    applications = database.execute(
        select(NativeRangeApplication, NativeRangeProposal.evidence)
        .join(NativeRangeProposal, NativeRangeProposal.id == NativeRangeApplication.proposal_id)
        .where(NativeRangeApplication.identity_id.in_(identity_ids))
        .order_by(NativeRangeApplication.applied_at.desc(), NativeRangeApplication.proposal_id)
    )
    for application, raw in applications:
        seen = evidence.setdefault(application.identity_id, {})
        times = added.setdefault(application.identity_id, {})
        for choice in ProposalEvidence.model_validate(raw).choices:
            if choice.assertions:
                seen.setdefault(choice.place_id, choice)
        for place_id in cast(list[str], application.evidence["added"]):
            times.setdefault(UUID(place_id), application.applied_at)
    return {
        identity_id: {
            place_id: (applied_at, evidence[identity_id][place_id])
            for place_id, applied_at in times.items()
            if place_id in evidence[identity_id]
        }
        for identity_id, times in added.items()
    }


def can_extend(database: Session, identity_id: UUID) -> bool:
    """Whether the recorded ranges are an untouched WCVP result from an older crosswalk.

    Only then may a refresh add the places the older crosswalk could not name: every range came
    from WCVP, nothing was left out by hand and nothing changed since.
    """
    applications = list(
        database.scalars(
            select(NativeRangeApplication)
            .where(NativeRangeApplication.identity_id == identity_id)
            .order_by(NativeRangeApplication.applied_at.desc())
        )
    )
    if not applications:
        return False
    if applications[0].evidence.get("destination_version_after") != range_version(
        database, identity_id
    ):
        return False
    added: set[str] = set()
    for index, application in enumerate(applications):
        proposal = database.get(NativeRangeProposal, application.proposal_id)
        if proposal is None:
            return False
        evidence = ProposalEvidence.model_validate(proposal.evidence)
        if index == 0 and evidence.crosswalk_version == current_crosswalk(evidence.source.version):
            return False
        selected = set(cast(list[str], application.evidence["selected_place_ids"]))
        if any(c.change == "ADD" and str(c.place_id) not in selected for c in evidence.choices):
            return False
        added.update(cast(list[str], application.evidence["added"]))
    return {str(place) for place in current_ids(database, identity_id)} <= added


def _area_name(row: dict[str, str]) -> str:
    """The name of a source unit; some WCVP rows name only a region or a continent."""
    names = (row.get(key) for key in ("area", "area_code_l3", "region", "continent"))
    return next((name for name in names if name), "?")


def _settled(code: str, recorded: set[str | None], named: set[str]) -> bool:
    """Whether the recorded countries already answer for a unit that could not be placed."""
    countries = set(SPLITS.get(code, ()))
    if not countries:
        # Nothing to choose from: it is worth a look only while the range is empty.
        return bool(recorded)
    return bool(recorded & (countries - named)) or countries <= recorded


@dataclass(frozen=True, slots=True)
class _Unplaced:
    key: str
    name: str
    countries: tuple[str, ...]
    # What an "it is fine as it is" decision is based on; when it changes, the area opens again.
    basis: dict[str, object]
    accepted: bool


def _native(link: WcvpLink, source: WcvpSource) -> list[SourceAssertion]:
    return [
        assertion
        for assertion in map(classify, source.distribution(link.external_id))
        if assertion.status == "native"
    ]


def _unplaced(
    database: Session, link: WcvpLink, native: list[SourceAssertion]
) -> dict[str, _Unplaced]:
    """The areas that no recorded country answers for, by key."""
    recorded: set[str | None] = set(
        database.scalars(
            select(GeographicPlace.source_code)
            .join(
                BotanicalProfileNativeRange,
                BotanicalProfileNativeRange.geographic_place_id == GeographicPlace.id,
            )
            .where(BotanicalProfileNativeRange.botanical_profile_id == link.identity_id)
        )
    )
    # Countries WCVP itself names through another unit say nothing about a unit across several.
    named = {
        PLACED[assertion.original["area_code_l3"]]
        for assertion in native
        if assertion.mapping in PLACED_MAPPINGS
    }
    accepted = accepted_areas(database, link.identity_id)
    found: dict[str, _Unplaced] = {}
    for assertion in native:
        code = assertion.original["area_code_l3"]
        if assertion.mapping in PLACED_MAPPINGS or _settled(code, recorded, named):
            continue
        name = _area_name(assertion.original)
        countries = SPLITS.get(code, ())
        basis: dict[str, object] = {
            "external_id": link.external_id,
            "countries": sorted(countries),
            "named": sorted(named.intersection(countries)),
        }
        key = code or name
        found[key] = _Unplaced(key, name, countries, basis, accepted.get(key) == basis)
    return found


def range_gap(
    database: Session, identity_id: UUID, source: WcvpSource
) -> tuple[str, str | None] | None:
    """Why the linked taxon's native range is missing or incomplete, or None when it is not."""
    link = database.get(WcvpLink, identity_id)
    if link is None:
        return None
    native = _native(link, source)
    if not native:
        # An identifier confirmed in another release may be missing here: that says nothing.
        if link.source != source.metadata().model_dump(mode="json"):
            return None
        return ("native_range_not_listed", None)
    unplaced = _unplaced(database, link, native).values()
    names = ", ".join(sorted({area.name for area in unplaced if not area.accepted}))
    if not names:
        return None
    return ("native_range_unplaced", names if len(names) <= 500 else f"{names[:499]}…")


def range_areas(database: Session, identity_id: UUID, source: WcvpSource) -> list[RangeArea]:
    """The areas still to place, and those the owner left as they are."""
    link = database.get(WcvpLink, identity_id)
    if link is None:
        return []
    unplaced = _unplaced(database, link, _native(link, source))
    codes = {code for area in unplaced.values() for code in area.countries}
    name, version, code_type = GEOGRAPHY_SOURCE
    places = {
        place.source_code: place
        for place in database.scalars(
            select(GeographicPlace).where(
                GeographicPlace.source_name == name,
                GeographicPlace.source_version == version,
                GeographicPlace.source_code_type == code_type,
                GeographicPlace.source_code.in_(codes),
            )
        )
    }
    recorded = set(current_ids(database, identity_id))
    result = []
    for area in sorted(unplaced.values(), key=lambda item: item.name.casefold()):
        found = sorted(
            (places[code] for code in area.countries if code in places),
            key=lambda place: place.name.casefold(),
        )
        result.append(
            RangeArea(
                key=area.key,
                name=area.name,
                countries=[
                    RangeAreaCountry(place_id=place.id, name=place.name)
                    for place in found
                    if place.id not in recorded and place.retired_at is None
                ],
                recorded=[place.name for place in found if place.id in recorded],
                accepted=area.accepted,
            )
        )
    return result


def empty_on_purpose(database: Session, identity_id: UUID, source: WcvpSource) -> bool:
    """Whether an empty range is the owner's choice: nothing to place, and a decision that holds."""
    link = database.get(WcvpLink, identity_id)
    if link is None:
        return False
    native = _native(link, source)
    if any(assertion.mapping in PLACED_MAPPINGS for assertion in native):
        return False
    return any(area.accepted for area in _unplaced(database, link, native).values())


def accept_area(
    database: Session, identity_id: UUID, source: WcvpSource, key: str, accepted: bool
) -> None:
    """Leave one area as it is, or open it again. It never changes the recorded range."""
    identity_for_review(database, identity_id)
    link = database.get(WcvpLink, identity_id, populate_existing=True)
    areas = _unplaced(database, link, _native(link, source)) if link else {}
    if key not in areas:
        raise EnrichmentNotFoundError("This area no longer needs a decision.")
    # Decisions whose basis changed are dropped here.
    kept: dict[str, object] = {area.key: area.basis for area in areas.values() if area.accepted}
    if accepted:
        kept[key] = areas[key].basis
    else:
        kept.pop(key, None)
    set_accepted_areas(database, identity_id, kept)
    sync_range_state(database, identity_id, source)


def sync_link_state(database: Session, identity_id: UUID, source: WcvpSource) -> None:
    """A link confirmed by hand answers the review the automatic run asked for.

    While the range is empty and WCVP has places for it, applying them is the step still open.
    """
    state = database.get(EnrichmentSourceState, (identity_id, "wcvp"), populate_existing=True)
    if state is None or state.excluded:
        return
    state.status, state.reason_code, state.reason = "linked", None, None
    state.checked_at = datetime.now(UTC)
    database.flush()
    if _places_to_apply(database, identity_id, source):
        state.status, state.reason_code = "needs_review", "native_range_review"
        database.flush()
        return
    sync_range_state(database, identity_id, source)


def _places_to_apply(database: Session, identity_id: UUID, source: WcvpSource) -> bool:
    link = database.get(WcvpLink, identity_id, populate_existing=True)
    if link is None or current_ids(database, identity_id):
        return False
    return any(assertion.mapping in PLACED_MAPPINGS for assertion in _native(link, source))


def sync_range_state(database: Session, identity_id: UUID, source: WcvpSource) -> None:
    """Bring the stored WCVP reason up to date after a change made by hand."""
    state = database.get(EnrichmentSourceState, (identity_id, "wcvp"), populate_existing=True)
    if state is None:
        return
    if (
        state.status == "needs_review"
        and state.reason_code == "native_range_review"
        and not state.excluded
        and current_ids(database, identity_id)
    ):
        state.status, state.reason_code, state.reason = "linked", None, None
        database.flush()
    if state.status != "linked":
        return
    try:
        gap = range_gap(database, identity_id, source)
    except SourceUnavailableError:
        return
    state.reason_code, state.reason = gap or (None, None)
    database.flush()
