from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid7

import pytest
from pydantic import ValidationError
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.native_range_enrichment import service
from florabase.native_range_enrichment.crosswalk import CROSSWALK_VERSIONS, current_crosswalk
from florabase.native_range_enrichment.model import (
    NativeRangeApplication,
    NativeRangeProposal,
    NativeRangeRevision,
    WcvpLink,
)
from florabase.native_range_enrichment.schemas import (
    ApplyWrite,
    ProposalEvidence,
    ProposalResponse,
    RangeChoice,
    SourceAssertion,
)
from florabase.native_range_enrichment.source import (
    ARCHIVE_SHA256,
    SourceMetadata,
    Taxon,
    WcvpSource,
)


class Database:
    def __init__(self, identity: object, link: object | None = None) -> None:
        self.identity = identity
        self.link = link
        self.scalar_value: object = None
        self.added: list[object] = []
        self.proposal: NativeRangeProposal | None = None
        self.application: NativeRangeApplication | None = None
        self.places: list[object] = []

    def scalar(self, _statement: object) -> object:
        return self.scalar_value

    def scalars(self, _statement: object) -> list[object]:
        return self.places

    def get(self, model: object, _key: object, **_kwargs: object) -> object | None:
        if model is WcvpLink:
            return self.link
        if model is NativeRangeRevision:
            return None
        if model is NativeRangeApplication:
            return self.application
        if model is NativeRangeProposal:
            return self.proposal
        return None

    def add(self, value: object) -> None:
        self.added.append(value)
        if isinstance(value, NativeRangeProposal):
            self.proposal = value
        if isinstance(value, NativeRangeApplication):
            self.application = value

    def execute(self, _statement: object) -> None:
        pass

    def flush(self) -> None:
        if self.proposal is not None and self.proposal.created_at is None:
            self.proposal.created_at = datetime.now(UTC)
        if self.application is not None and self.application.applied_at is None:
            self.application.applied_at = datetime.now(UTC)


def as_session(database: Database) -> Session:
    return cast(Session, database)


def as_source(source: Any) -> WcvpSource:
    return cast(WcvpSource, source)


def identity() -> Any:
    return SimpleNamespace(
        id=uuid7(),
        scientific_name="Fixture species",
        cultivar_name=None,
        common_name=None,
        updated_at=datetime(2026, 10, 9, tzinfo=UTC),
    )


def taxon() -> Taxon:
    return Taxon(
        external_id="100",
        name="Fixture species",
        authorship="A. Author",
        rank="Species",
        status="Accepted",
        accepted_id="100",
        powo_id="",
        reviewed="1",
    )


def metadata() -> SourceMetadata:
    return SourceMetadata(retrieved_at="2026-10-09T06:16:20+00:00")


def link_for(record: Any) -> WcvpLink:
    return WcvpLink(
        identity_id=record.id,
        version=uuid7(),
        external_id="100",
        taxon=taxon().model_dump(mode="json"),
        source=metadata().model_dump(mode="json"),
        identity_snapshot=service.identity_snapshot(record),
        confirmed_at=datetime.now(UTC),
    )


def test_identity_and_range_helpers() -> None:
    record = identity()
    assert service.identity_snapshot(record)["scientific_name"] == "Fixture species"
    database = Database(record)
    assert service.range_version(as_session(database), record.id) == 0
    database.places = []
    assert service.current_ids(as_session(database), record.id) == []


def test_identity_review_locks_and_requires_existing_identity() -> None:
    record = identity()
    database = Database(record)
    database.scalar_value = record
    assert service.identity_for_review(as_session(database), record.id) == record
    database.scalar_value = None
    with pytest.raises(service.EnrichmentNotFoundError):
        service.identity_for_review(as_session(database), record.id)


def test_confirm_link_creates_and_replaces_exact_confirmed_taxon(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    record = identity()
    database = Database(record)
    source = SimpleNamespace(metadata=metadata, taxon=lambda _external_id: taxon())
    monkeypatch.setattr(service, "identity_for_review", lambda *_: record)
    result = service.confirm_link(
        as_session(database), record.id, "100", ARCHIVE_SHA256, as_source(source)
    )
    assert result.taxon.external_id == "100"
    assert result.stale is False
    assert database.link is None
    saved = next(value for value in database.added if isinstance(value, WcvpLink))
    database.link = saved
    replaced = service.confirm_link(
        as_session(database), record.id, "100", ARCHIVE_SHA256, as_source(source)
    )
    assert replaced.version != result.version
    assert len([value for value in database.added if isinstance(value, WcvpLink)]) == 1

    with pytest.raises(service.EnrichmentConflictError):
        service.confirm_link(as_session(database), record.id, "100", "0" * 64, as_source(source))
    source.taxon = lambda _external_id: taxon().model_copy(update={"status": "Synonym"})
    with pytest.raises(service.EnrichmentConflictError):
        service.confirm_link(
            as_session(database), record.id, "100", ARCHIVE_SHA256, as_source(source)
        )


def test_link_response_marks_identity_edits_stale() -> None:
    record = identity()
    linked = link_for(record)
    assert service.link_response(linked, cast(BotanicalIdentity, record)).stale is False
    record.scientific_name = "Different name"
    assert service.link_response(linked, cast(BotanicalIdentity, record)).stale is True


@pytest.mark.parametrize("unavailable", ["missing", "retired", "wrong-version"])
def test_proposal_freezes_exact_assertions_and_mapped_current_diff(
    monkeypatch: pytest.MonkeyPatch,
    unavailable: str,
) -> None:
    record = identity()
    linked = link_for(record)
    addition = uuid7()
    existing = uuid7()
    geography = [
        SimpleNamespace(
            id=addition,
            name="Bolivia",
            path="South America / Bolivia",
            source_name="unicode_cldr",
            source_version="48.2.1",
            source_code_type="iso_3166_1_alpha_2",
            source_code="BO",
            retired_at=None,
        ),
        SimpleNamespace(
            id=existing,
            name="Italy",
            path="Europe / Italy",
            source_name="unicode_cldr",
            source_version="48.2.1",
            source_code_type="iso_3166_1_alpha_2",
            source_code="IT",
            retired_at=None,
        ),
    ]
    rows = [
        {
            "plant_locality_id": "a1",
            "plant_name_id": "100",
            "continent_code_l1": "SAM",
            "continent": "South America",
            "region_code_l2": "SAM",
            "region": "South America",
            "area_code_l3": "BOL",
            "area": "Bolivia",
            "introduced": "0",
            "extinct": "0",
            "location_doubtful": "0",
        },
        {
            "plant_locality_id": "a2",
            "plant_name_id": "100",
            "continent_code_l1": "SAM",
            "continent": "South America",
            "region_code_l2": "SAM",
            "region": "South America",
            "area_code_l3": "ZZZ",
            "area": "Unknown",
            "introduced": "1",
            "extinct": "0",
            "location_doubtful": "0",
        },
    ]
    rows.append(rows[0] | {"plant_locality_id": "a3", "area_code_l3": "ALB"})
    if unavailable != "missing":
        geography.append(
            SimpleNamespace(
                id=uuid7(),
                source_name="unicode_cldr",
                source_version="48.2.1" if unavailable == "retired" else "other",
                source_code_type="iso_3166_1_alpha_2",
                source_code="AL",
                retired_at=datetime.now(UTC) if unavailable == "retired" else None,
            )
        )
    source = SimpleNamespace(
        metadata=metadata,
        taxon=lambda _external_id: taxon(),
        distribution=lambda _external_id: rows,
    )
    database = Database(record, linked)
    monkeypatch.setattr(service, "identity_for_review", lambda *_: record)
    monkeypatch.setattr(service, "range_version", lambda *_: 3)
    monkeypatch.setattr(service, "current_ids", lambda *_: [existing])
    monkeypatch.setattr(service, "list_geographic_places", lambda *_: geography)
    monkeypatch.setattr(service, "display_path", lambda place, _places: place.path)
    frozen = cast(Any, object())
    monkeypatch.setattr(service, "inspect_proposal", lambda *_: frozen)
    assert service.propose(as_session(database), record.id, as_source(source)) is frozen
    stored = database.proposal
    assert stored is not None
    evidence = ProposalEvidence.model_validate(stored.evidence)
    assert evidence.crosswalk_version == CROSSWALK_VERSIONS["15"][2]
    assert evidence.destination_version == 3
    assert evidence.current_ids == [existing]
    assert {choice.change for choice in evidence.choices} == {"ADD", "CURRENT-ONLY"}
    assert evidence.assertions[0].original == rows[0]
    assert evidence.assertions[1].status == "introduced"
    assert evidence.assertions[1].place_ids == []
    assert evidence.assertions[2].mapping == "unresolved"
    assert evidence.assertions[2].place_ids == []

    linked.identity_snapshot = {}
    with pytest.raises(service.EnrichmentConflictError):
        service.propose(as_session(database), record.id, as_source(source))


def test_inspect_proposal_includes_immutable_application_outcome() -> None:
    record_id = uuid7()
    proposal_id = uuid7()
    evidence = ProposalEvidence(
        link_version=uuid7(),
        identity_snapshot={},
        destination_version=1,
        current_ids=[],
        source=metadata(),
        taxon=taxon(),
        retrieved_at=datetime.now(UTC),
        crosswalk_version=CROSSWALK_VERSIONS["15"][1],
        choices=[],
        assertions=[
            SourceAssertion(
                assertion_id="a1",
                original={"area_code_l3": "BOL"},
                status="native",
                mapping="equivalent",
                note="reviewed",
            )
        ],
    )
    database = Database(identity())
    database.proposal = NativeRangeProposal(
        id=proposal_id,
        identity_id=record_id,
        created_at=datetime.now(UTC),
        evidence=evidence.model_dump(mode="json"),
    )
    database.application = NativeRangeApplication(
        proposal_id=proposal_id,
        identity_id=record_id,
        applied_at=datetime.now(UTC),
        evidence={
            "added": [str(uuid7())],
            "kept": [],
            "destination_version_after": 2,
        },
    )
    response = service.inspect_proposal(as_session(database), record_id, proposal_id)
    assert response.application is not None
    assert len(response.application.added) == 1
    with pytest.raises(service.EnrichmentNotFoundError):
        service.inspect_proposal(as_session(database), uuid7(), proposal_id)


def test_apply_validates_selection_and_applies_additive_receipt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    record = identity()
    linked = link_for(record)
    added, existing = uuid7(), uuid7()
    evidence = ProposalEvidence(
        link_version=linked.version,
        identity_snapshot=service.identity_snapshot(cast(BotanicalIdentity, record)),
        destination_version=3,
        current_ids=[existing],
        source=metadata(),
        taxon=taxon(),
        retrieved_at=datetime.now(UTC),
        crosswalk_version=CROSSWALK_VERSIONS["15"][1],
        choices=[
            RangeChoice(
                place_id=added,
                name="Bolivia",
                path="South America / Bolivia",
                code="BO",
                change="ADD",
                assertions=["bol"],
            ),
            RangeChoice(
                place_id=existing,
                name="Peru",
                path="South America / Peru",
                code="PE",
                change="KEEP",
                assertions=["per"],
            ),
        ],
        assertions=[
            SourceAssertion(
                assertion_id=code.lower(),
                original={
                    "plant_name_id": "100",
                    "area_code_l3": code,
                    "introduced": "0",
                    "extinct": "0",
                    "location_doubtful": "0",
                },
                status="native",
                mapping="equivalent",
                note="Reviewed equivalence.",
                place_ids=[place_id],
            )
            for code, place_id in [("BOL", added), ("PER", existing)]
        ],
    )
    proposal = ProposalResponse(
        **evidence.model_dump(),
        id=uuid7(),
        created_at=datetime.now(UTC),
    )
    database = Database(record, linked)
    database.places = [
        SimpleNamespace(
            id=added,
            source_name="unicode_cldr",
            source_version="48.2.1",
            source_code_type="iso_3166_1_alpha_2",
            source_code="BO",
            retired_at=None,
        )
    ]
    monkeypatch.setattr(service, "inspect_proposal", lambda *_: proposal)
    monkeypatch.setattr(service, "identity_for_review", lambda *_: record)
    versions = iter([3, 4, 4])
    monkeypatch.setattr(service, "range_version", lambda *_: next(versions))
    monkeypatch.setattr(service, "current_ids", lambda *_: [existing])

    with pytest.raises(service.EnrichmentConflictError):
        service.apply(
            as_session(database), record.id, proposal.id, ApplyWrite(selected_place_ids=[uuid7()])
        )

    result = service.apply(
        as_session(database), record.id, proposal.id, ApplyWrite(selected_place_ids=[added])
    )
    assert result.added == [added]
    assert result.kept == [existing]
    assert database.application is not None
    assert database.application.evidence["removed"] == []
    assert database.application.evidence["destination_version_after"] == 4

    database.application = None
    keep_proposal = proposal.model_copy(update={"id": uuid7(), "destination_version": 4})
    monkeypatch.setattr(service, "inspect_proposal", lambda *_: keep_proposal)
    database.places = [
        SimpleNamespace(
            id=existing,
            source_name="unicode_cldr",
            source_version="48.2.1",
            source_code_type="iso_3166_1_alpha_2",
            source_code="PE",
            retired_at=None,
        )
    ]
    monkeypatch.setattr(service, "range_version", lambda *_: 4)
    before = len(database.added)
    kept = service.apply(
        as_session(database),
        record.id,
        keep_proposal.id,
        ApplyWrite(selected_place_ids=[existing]),
    )
    assert kept.added == []
    assert kept.kept == [existing]
    assert len(database.added) == before + 1


class RangeDatabase(Database):
    """Answers each `scalars` call in turn, and finds proposals by their own ID."""

    def __init__(self, record: object, link: object | None = None) -> None:
        super().__init__(record, link)
        self.answers: list[list[object]] = []
        self.proposals: dict[UUID, NativeRangeProposal] = {}
        self.rows: list[tuple[NativeRangeApplication, dict[str, object]]] = []

    def scalars(self, _statement: object) -> list[object]:
        return self.answers.pop(0)

    def get(self, model: object, _key: object, **_kwargs: object) -> object | None:
        if model is NativeRangeProposal:
            return self.proposals.get(cast(UUID, _key))
        return super().get(model, _key, **_kwargs)

    def execute(self, _statement: object) -> Any:
        return self.rows


def area(code: str, name: str = "", *, region: str = "", introduced: str = "0") -> dict[str, str]:
    return {
        "plant_locality_id": f"{code}-{name}-{region}",
        "area_code_l3": code,
        "area": name,
        "region": region,
        "introduced": introduced,
        "extinct": "0",
        "location_doubtful": "0",
    }


def gap(
    rows: list[dict[str, str]], recorded: list[str], *, release: SourceMetadata | None = None
) -> tuple[str, str | None] | None:
    record = identity()
    database = RangeDatabase(record, link_for(record))
    database.answers = [list(recorded)]
    source = SimpleNamespace(
        distribution=lambda external_id: rows if external_id == "100" else [],
        metadata=lambda: release or metadata(),
    )
    return service.range_gap(as_session(database), record.id, as_source(source))


def test_range_gap_needs_a_link_and_a_native_area() -> None:
    record = identity()
    source = as_source(SimpleNamespace())
    assert service.range_gap(as_session(RangeDatabase(record)), record.id, source) is None

    introduced = [area("ITA", "Italy", introduced="1")]
    assert gap(introduced, []) == ("native_range_not_listed", None)
    # The link was confirmed in another release, so a missing identifier says nothing.
    other = SourceMetadata.for_release("16", "2026-10-09T06:16:20+00:00")
    assert gap(introduced, [], release=other) is None


@pytest.mark.parametrize(
    ("rows", "recorded", "expected"),
    [
        # An area that is one country is never a gap.
        ([area("ITA", "Italy")], [], None),
        ([area("GGI", "Gulf of Guinea Is.")], [], "Gulf of Guinea Is."),
        ([area("GGI", "Gulf of Guinea Is.")], ["IT"], "Gulf of Guinea Is."),
        ([area("GGI", "Gulf of Guinea Is.")], ["ST"], None),
        # Crimea already names Ukraine: Moldova is still a question.
        ([area("KRY", "Krym"), area("UKR", "Ukraine")], ["UA"], "Ukraine"),
        ([area("KRY", "Krym"), area("UKR", "Ukraine")], ["UA", "MD"], None),
        # Without countries to choose from, only an empty range is worth a look.
        ([area("", region="Southern Africa")], [], "Southern Africa"),
        ([area("", region="Southern Africa")], ["ZA"], None),
        ([area("")], [], "?"),
        (
            [area("GGI", "Gulf of Guinea Is."), area("BGM", "Belgium")],
            [],
            "Belgium, Gulf of Guinea Is.",
        ),
    ],
)
def test_range_gap_names_the_areas_no_recorded_country_answers_for(
    rows: list[dict[str, str]], recorded: list[str], expected: str | None
) -> None:
    assert gap(rows, recorded) == (("native_range_unplaced", expected) if expected else None)


def test_range_gap_keeps_a_long_reason_within_its_column() -> None:
    result = gap([area("", f"Area {number:03}") for number in range(80)], [])
    assert result is not None
    code, names = result
    assert code == "native_range_unplaced"
    assert names is not None
    assert len(names) == 500
    assert names.startswith("Area 000, Area 001, ")
    assert names.endswith("…")


def range_choice(change: str = "ADD", *, name: str = "Italy", evidence: bool = True) -> RangeChoice:
    return RangeChoice(
        place_id=uuid7(),
        name=name,
        path=f"World → {name}",
        code="IT",
        change=cast(Any, change),
        assertions=["1"] if evidence else [],
        areas=[name],
    )


def applied(
    record: Any,
    choices: list[RangeChoice],
    *,
    crosswalk: str | None = None,
    selected: list[RangeChoice] | None = None,
    added: list[UUID] | None = None,
    revision: int = 0,
    day: int = 1,
) -> tuple[NativeRangeProposal, NativeRangeApplication]:
    evidence = ProposalEvidence(
        link_version=uuid7(),
        identity_snapshot={},
        destination_version=0,
        current_ids=[],
        source=metadata(),
        taxon=taxon(),
        retrieved_at=datetime(2026, 11, day, tzinfo=UTC),
        crosswalk_version=crosswalk or CROSSWALK_VERSIONS["15"][0],
        choices=choices,
        assertions=[],
    )
    proposal = NativeRangeProposal(
        id=uuid7(), identity_id=record.id, evidence=evidence.model_dump(mode="json")
    )
    chosen = choices if selected is None else selected
    places = [c.place_id for c in chosen if c.change == "ADD"] if added is None else added
    application = NativeRangeApplication(
        proposal_id=proposal.id,
        identity_id=record.id,
        applied_at=datetime(2026, 11, day, tzinfo=UTC),
        evidence={
            "selected_place_ids": [str(choice.place_id) for choice in chosen],
            "added": [str(place) for place in places],
            "destination_version_after": revision,
        },
    )
    return proposal, application


def extendable(
    record: Any,
    applications: list[tuple[NativeRangeProposal, NativeRangeApplication]],
    recorded: list[UUID],
    *,
    lost_proposals: bool = False,
) -> bool:
    database = RangeDatabase(record)
    database.answers = [[item for _, item in applications], list(recorded)]
    if not lost_proposals:
        database.proposals = {proposal.id: proposal for proposal, _ in applications}
    return service.can_extend(as_session(database), record.id)


def test_only_an_untouched_result_of_an_older_crosswalk_can_be_extended() -> None:
    record = identity()
    italy, france = range_choice(), range_choice(name="France")
    old = applied(record, [italy, france])
    both = [italy.place_id, france.place_id]
    assert extendable(record, [old], both)
    # Places from an earlier application count as well.
    spain = range_choice(name="Spain")
    newest = applied(record, [spain], day=2)
    assert extendable(record, [newest, old], [*both, spain.place_id])

    assert not extendable(record, [], [])
    assert not extendable(record, [old], both, lost_proposals=True)
    # A range the owner added by hand.
    assert not extendable(record, [old], [*both, uuid7()])
    # A range the owner left out of the proposal.
    assert not extendable(
        record, [applied(record, [italy, france], selected=[italy])], [italy.place_id]
    )
    # Changed since the application.
    assert not extendable(record, [applied(record, [italy], revision=3)], [italy.place_id])
    # Already made with the current crosswalk.
    current = applied(record, [italy], crosswalk=current_crosswalk("15"))
    assert not extendable(record, [current], [italy.place_id])


def test_source_areas_give_the_newest_evidence_of_places_wcvp_added() -> None:
    record = identity()
    italy, own, bare = (
        range_choice(),
        range_choice("KEEP", name="Greece"),
        range_choice(name="Malta", evidence=False),
    )
    renewed = italy.model_copy(update={"change": "KEEP", "areas": ["Italy", "Sardegna"]})
    old = applied(record, [italy, own, bare])
    new = applied(record, [renewed], day=2)
    database = RangeDatabase(record)
    database.rows = [(item, proposal.evidence) for proposal, item in (new, old)]

    found = service.source_areas_of(as_session(database), [record.id])[record.id]

    # Greece was the owner's own and Malta has no evidence.
    assert list(found) == [italy.place_id]
    when, choice = found[italy.place_id]
    assert when == datetime(2026, 11, 1, tzinfo=UTC)
    assert choice.areas == ["Italy", "Sardegna"]


def refusal(monkeypatch: pytest.MonkeyPatch, **changes: Any) -> service.EnrichmentConflictError:
    """Apply one country after `changes`, and return why it was refused."""
    record = identity()
    linked = link_for(record)
    code = changes.get("code", "BO")
    unit = {"BO": "BOL", "CR": "COS"}[code]
    place_id = uuid7()
    choice = RangeChoice(
        place_id=place_id,
        name="Place",
        path="World → Place",
        code=code,
        change="ADD",
        assertions=changes.get("assertions", ["1"]),
    )
    proposal = ProposalResponse(
        link_version=linked.version,
        identity_snapshot=service.identity_snapshot(record),
        destination_version=0,
        current_ids=[],
        source=metadata().model_copy(update=changes.get("source", {})),
        taxon=taxon(),
        retrieved_at=datetime.now(UTC),
        crosswalk_version=changes.get("crosswalk", CROSSWALK_VERSIONS["15"][1]),
        choices=[choice],
        assertions=[
            SourceAssertion(
                assertion_id="1",
                original=area(unit) | {"plant_name_id": "100"} | changes.get("original", {}),
                status="native",
                mapping="equivalent",
                note="",
                place_ids=[place_id],
            )
        ],
        id=uuid7(),
        created_at=datetime.now(UTC),
    )
    database = Database(record, None if changes.get("unlinked") else linked)
    database.places = [
        SimpleNamespace(
            id=place_id,
            source_name="unicode_cldr",
            source_version="48.2.1",
            source_code_type="iso_3166_1_alpha_2",
            source_code=code,
            retired_at=changes.get("retired_at"),
        )
    ]
    monkeypatch.setattr(service, "inspect_proposal", lambda *_: proposal)
    monkeypatch.setattr(service, "identity_for_review", lambda *_: record)
    monkeypatch.setattr(service, "current_ids", lambda *_: [])
    with pytest.raises(service.EnrichmentConflictError) as refused:
        service.apply(
            as_session(database), record.id, proposal.id, ApplyWrite(selected_place_ids=[place_id])
        )
    assert database.added == []
    return refused.value


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"source": {"checksum": "0" * 64}}, "source release is not approved"),
        ({"crosswalk": "unknown"}, "crosswalk is not approved"),
        ({"retired_at": datetime(2026, 12, 1, tzinfo=UTC)}, "mapped geography changed"),
        ({"unlinked": True}, "link or recorded ranges changed"),
        ({"assertions": []}, "lacks approved frozen evidence"),
        ({"assertions": ["another"]}, "lacks approved frozen evidence"),
        ({"original": {"introduced": "1"}}, "lacks approved frozen evidence"),
        ({"original": {"plant_name_id": "101"}}, "lacks approved frozen evidence"),
        ({"original": {"area_code_l3": "PER"}}, "lacks approved frozen evidence"),
    ],
)
def test_apply_refuses_changed_or_unproven_evidence_without_writing(
    monkeypatch: pytest.MonkeyPatch, changes: dict[str, Any], message: str
) -> None:
    assert message in str(refusal(monkeypatch, **changes))


def test_apply_refuses_the_withdrawn_costa_rica_mapping(monkeypatch: pytest.MonkeyPatch) -> None:
    refused = refusal(monkeypatch, code="CR", crosswalk=CROSSWALK_VERSIONS["15"][0])
    assert isinstance(refused, service.WithdrawnRangeMappingError)


def test_a_place_can_be_selected_only_once() -> None:
    place_id = uuid7()
    with pytest.raises(ValidationError, match="only once"):
        ApplyWrite(selected_place_ids=[place_id, place_id])


def test_a_link_confirmed_by_hand_answers_the_open_review(monkeypatch: pytest.MonkeyPatch) -> None:
    record = identity()
    state = SimpleNamespace(
        status="needs_review",
        reason_code="wcvp_homonym_ambiguity",
        reason="4 homonyms",
        excluded=False,
        checked_at=None,
    )
    database = Database(record)
    monkeypatch.setattr(database, "get", lambda *_args, **_kwargs: state)
    monkeypatch.setattr(service, "range_gap", lambda *_args: ("native_range_unplaced", "Ukraine"))
    to_apply = [True]
    monkeypatch.setattr(service, "_places_to_apply", lambda *_args: to_apply[0])
    recorded: list[object] = []
    monkeypatch.setattr(service, "current_ids", lambda *_args: recorded)
    service.sync_link_state(as_session(database), record.id, as_source(None))
    # The places are proposed but not applied yet: the plant stays in the list.
    assert (state.status, state.reason_code) == ("needs_review", "native_range_review")
    service.sync_range_state(as_session(database), record.id, as_source(None))
    assert state.status == "needs_review"
    recorded.append(uuid7())
    service.sync_range_state(as_session(database), record.id, as_source(None))
    assert (state.status, state.reason_code) == ("linked", "native_range_unplaced")

    to_apply[0] = False
    state.status, state.reason_code = "needs_review", "wcvp_homonym_ambiguity"
    service.sync_link_state(as_session(database), record.id, as_source(None))
    assert (state.status, state.reason_code) == ("linked", "native_range_unplaced")
    assert state.checked_at is not None

    state.status, state.excluded = "needs_review", True
    service.sync_link_state(as_session(database), record.id, as_source(None))
    assert state.status == "needs_review"  # a source left out on purpose stays as it is
    monkeypatch.setattr(database, "get", lambda *_args, **_kwargs: None)
    service.sync_link_state(as_session(database), record.id, as_source(None))
