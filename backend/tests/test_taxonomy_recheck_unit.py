"""Unit tests for TAXONOMY-004 bulk taxonomy recheck tokens, routes, guards, and bounds."""

import inspect
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch
from uuid import uuid7

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from florabase.auth.dependencies import require_authenticated_actor, require_csrf
from florabase.db.session import get_database_session
from florabase.main import app
from florabase.native_range_enrichment import kew_data
from florabase.native_range_enrichment import service as enrichment_service
from florabase.native_range_enrichment.source import WcvpSource
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy import recheck
from florabase.taxonomy import service as taxonomy_service
from florabase.taxonomy.schemas import (
    RecheckActionItem,
    TaxonomyRecheckPreviewRequest,
    TaxonomyRecheckPreviewResponse,
)
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import (
    CODE,
    ROOT,
    SourcePreparingError,
    SourceUnavailableError,
    WfoMetadata,
    WfoSource,
)

WFO_META = WfoMetadata(retrieved_at="2026-10-09T14:48:29Z")


def _actor(*, owner: bool = True, session_id: str | None = None, secret: bytes = b"k" * 32) -> Any:
    return SimpleNamespace(
        owner=owner,
        user_id=uuid7(),
        login_name="owner" if owner else "guest",
        display_name="Owner" if owner else "Guest",
        session=SimpleNamespace(id=session_id or str(uuid7()), token_digest=secret),
    )


def _sample_actions() -> list[RecheckActionItem]:
    return [
        RecheckActionItem(
            identity_id=uuid7(),
            outcome="link",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=datetime(2026, 12, 1, 10, 0, tzinfo=UTC),
            expected_wfo_version=None,
        )
    ]


def test_recheck_endpoints_are_sync_def() -> None:
    assert not inspect.iscoroutinefunction(taxonomy_api.recheck_preview)
    assert not inspect.iscoroutinefunction(taxonomy_api.recheck_apply)


def test_confirmation_token_roundtrip_expiry_and_tampering() -> None:
    actor = _actor()
    other_actor = _actor(secret=b"x" * 32)
    actions = _sample_actions()
    wfo_cs = "a" * 64
    wcvp_cs = "b" * 64
    now = 1_800_000_000

    token = recheck.build_confirmation_token(actor, wfo_cs, wcvp_cs, actions, now=now)
    assert recheck.verify_confirmation_token(actor, wfo_cs, wcvp_cs, actions, token, now=now + 60)

    # Expired (>15 min)
    assert not recheck.verify_confirmation_token(
        actor, wfo_cs, wcvp_cs, actions, token, now=now + 901
    )
    # Wrong session / actor
    assert not recheck.verify_confirmation_token(
        other_actor, wfo_cs, wcvp_cs, actions, token, now=now + 10
    )
    # Snapshot checksum changed
    assert not recheck.verify_confirmation_token(
        actor, "c" * 64, wcvp_cs, actions, token, now=now + 10
    )
    assert not recheck.verify_confirmation_token(
        actor, wfo_cs, "d" * 64, actions, token, now=now + 10
    )
    # Tampered actions (R3)
    tampered = [
        actions[0].model_copy(update={"target_wfo_id": "wfo-0000009999"}),
    ]
    assert not recheck.verify_confirmation_token(
        actor, wfo_cs, wcvp_cs, tampered, token, now=now + 10
    )
    # Malformed token
    assert not recheck.verify_confirmation_token(
        actor, wfo_cs, wcvp_cs, actions, "not-a-valid-token", now=now + 10
    )


def test_preview_source_unavailable_and_preparing() -> None:
    actor = _actor()
    db = MagicMock(spec=Session)

    unavailable_wfo = MagicMock(spec=WfoSource)
    unavailable_wfo.metadata.side_effect = SourceUnavailableError("WFO not installed.")
    res = recheck.preview_recheck(
        db,
        TaxonomyRecheckPreviewRequest(scope="represented"),
        unavailable_wfo,
        None,
        actor,
    )
    assert res.source_available is False
    assert res.source_preparing is False
    assert res.counts.total == 0
    assert res.actions == []
    assert res.review_items == []
    assert res.confirmation_token is None

    preparing_wfo = MagicMock(spec=WfoSource)
    preparing_wfo.metadata.side_effect = SourcePreparingError("Preparing WFO.")
    res_prep = recheck.preview_recheck(
        db,
        TaxonomyRecheckPreviewRequest(scope="all"),
        preparing_wfo,
        None,
        actor,
    )
    assert res_prep.source_available is False
    assert res_prep.source_preparing is True
    assert res_prep.confirmation_token is None


def test_preview_over_5000_all_scope_suggests_represented(tmp_path: Path) -> None:
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path,
        [{"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"}],
        [{"ID": ROOT, "nameID": ROOT, "parentID": CODE}],
        [],
        WFO_META,
    )
    wfo_src = WfoSource(wfo_path)
    wcvp_src = WcvpSource(tmp_path / "missing-wcvp.sqlite")
    actor = _actor()

    db = MagicMock(spec=Session)
    fake_rows = [(MagicMock(), 0) for _ in range(recheck.MAX_RECHECK_IDENTITIES + 1)]
    db.execute.return_value.all.return_value = fake_rows
    db.scalar.return_value = 6123

    app.dependency_overrides[require_authenticated_actor] = lambda: actor
    app.dependency_overrides[require_csrf] = lambda: actor
    app.dependency_overrides[get_database_session] = lambda: db
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: wfo_src
    app.dependency_overrides[taxonomy_api.wcvp_source_dependency] = lambda: wcvp_src
    try:
        with TestClient(app) as client:
            resp = client.post("/api/v1/taxonomy/recheck/preview", json={"scope": "all"})
            assert resp.status_code == 409
            msg = resp.json()["detail"]["message"]
            assert "6,123" in msg
            assert "represented" in msg.lower()
    finally:
        app.dependency_overrides.clear()


def test_apply_rejects_tampered_outcomes_and_non_owner(tmp_path: Path) -> None:
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path,
        [{"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"}],
        [{"ID": ROOT, "nameID": ROOT, "parentID": CODE}],
        [],
        WFO_META,
    )
    wfo_src = WfoSource(wfo_path)
    wcvp_src = WcvpSource(tmp_path / "missing-wcvp.sqlite")
    db = MagicMock(spec=Session)

    # Non-owner -> 403
    non_owner = _actor(owner=False)
    app.dependency_overrides[require_authenticated_actor] = lambda: non_owner
    app.dependency_overrides[require_csrf] = lambda: non_owner
    app.dependency_overrides[get_database_session] = lambda: db
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: wfo_src
    app.dependency_overrides[taxonomy_api.wcvp_source_dependency] = lambda: wcvp_src
    try:
        with TestClient(app) as client:
            assert (
                client.post("/api/v1/taxonomy/recheck/preview", json={"scope": "all"}).status_code
                == 403
            )
            assert (
                client.post(
                    "/api/v1/taxonomy/recheck/apply",
                    json={"confirmation_token": "x", "outcomes": ["link"], "actions": []},
                ).status_code
                == 403
            )
    finally:
        app.dependency_overrides.clear()

    # Owner with tampered outcomes -> 422 (R3)
    owner = _actor(owner=True)
    app.dependency_overrides[require_csrf] = lambda: owner
    app.dependency_overrides[get_database_session] = lambda: db
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: wfo_src
    app.dependency_overrides[taxonomy_api.wcvp_source_dependency] = lambda: wcvp_src
    try:
        with TestClient(app) as client:
            resp = client.post(
                "/api/v1/taxonomy/recheck/apply",
                json={
                    "confirmation_token": "1.a.b",
                    "outcomes": ["delete_all"],
                    "actions": [],
                },
            )
            assert resp.status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_apply_returns_503_when_wfo_preparing() -> None:
    owner = _actor(owner=True)
    db = MagicMock(spec=Session)
    prep_wfo = MagicMock(spec=WfoSource)
    prep_wfo.metadata.side_effect = SourcePreparingError("Preparing")
    wcvp_src = MagicMock(spec=WcvpSource)

    app.dependency_overrides[require_csrf] = lambda: owner
    app.dependency_overrides[get_database_session] = lambda: db
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: prep_wfo
    app.dependency_overrides[taxonomy_api.wcvp_source_dependency] = lambda: wcvp_src
    try:
        with TestClient(app) as client:
            resp = client.post(
                "/api/v1/taxonomy/recheck/apply",
                json={"confirmation_token": "1.a.b", "outcomes": ["link"], "actions": []},
            )
            assert resp.status_code == 503
            assert resp.json()["detail"]["code"] == "taxonomy_preparing"
    finally:
        app.dependency_overrides.clear()


def test_synthetic_golden_guard_skips_auto_confirm() -> None:
    with patch.object(recheck, "is_synthetic_golden_candidate", return_value=True):
        cand = MagicMock(
            external_id="wfo-0000001001",
            scientific_name="Golden beta",
            authorship="Golden",
            rank="species",
            taxonomic_status="accepted",
            accepted_scientific_name="Golden beta",
        )
        assert recheck._candidate_hints([cand], provider="wfo") == []


def _make_candidate(
    external_id: str = "wfo-0000001001",
    scientific_name: str = "Ficus carica",
    accepted_scientific_name: str = "Ficus carica",
    authorship: str = "L.",
    rank: str = "species",
    taxonomic_status: str = "accepted",
) -> Any:
    return SimpleNamespace(
        external_id=external_id,
        scientific_name=scientific_name,
        accepted_scientific_name=accepted_scientific_name,
        authorship=authorship,
        rank=rank,
        taxonomic_status=taxonomic_status,
        match_basis="exact_literal",
    )


def _make_match(
    *,
    wfo_codes: list[str] | None = None,
    wfo_outcome: str = "review",
    wfo_selected: Any = None,
    wfo_candidates: list[Any] | None = None,
    wfo_posture: str = "none",
    wcvp_codes: list[str] | None = None,
    wcvp_outcome: str = "review",
    wcvp_selected: Any = None,
    wcvp_candidates: list[Any] | None = None,
    disagreements: list[Any] | None = None,
) -> Any:
    return SimpleNamespace(
        wfo=SimpleNamespace(
            source_available=True,
            truncated=False,
            reason_codes=wfo_codes or [],
            outcome=wfo_outcome,
            selected_candidate=wfo_selected,
            candidates=wfo_candidates or [],
            explanation="Manual review needed.",
            existing_link_posture=wfo_posture,
            auto_confirm_eligible=wfo_outcome == "auto_eligible",
            advisory_authorship_candidate_id=None,
        ),
        wcvp_v16=SimpleNamespace(
            reason_codes=wcvp_codes or [],
            outcome=wcvp_outcome,
            selected_candidate=wcvp_selected,
            candidates=wcvp_candidates or [],
            explanation="WCVP manual review.",
            auto_confirm_eligible=wcvp_outcome == "auto_eligible",
        ),
        reason_codes=[],
        disagreements=disagreements or [],
    )


def test_wfo_and_wcvp_review_reason_branches() -> None:
    cand = _make_candidate(
        scientific_name="Ficus old",
        accepted_scientific_name="Ficus carica",
        taxonomic_status="synonym",
    )
    # WFO review branches
    assert (
        recheck._wfo_review_reason(
            _make_match(wfo_codes=["synthetic_evidence_present"]), "2026-06"
        )[0]
        == "synthetic_evidence_present"
    )
    assert (
        recheck._wfo_review_reason(
            _make_match(
                disagreements=[SimpleNamespace(kind="cross_provider", message="Providers disagree")]
            ),
            "2026-06",
        )[0]
        == "cross_provider"
    )
    assert (
        recheck._wfo_review_reason(
            _make_match(wfo_codes=["homonym_ambiguity"], wfo_candidates=[cand, cand]), "2026-06"
        )[0]
        == "homonym_ambiguity"
    )
    code, msg, hints = recheck._wfo_review_reason(
        _make_match(wfo_codes=["wfo_synonym_matched"], wfo_selected=cand, wfo_candidates=[cand]),
        "2026-06",
    )
    assert code == "wfo_synonym_matched"
    assert "Ficus carica" in msg
    assert len(hints) == 1
    assert hints[0].accepted_scientific_name == "Ficus carica"
    assert (
        recheck._wfo_review_reason(_make_match(wfo_codes=["cultivar_species_anchor"]), "2026-06")[0]
        == "cultivar_species_anchor"
    )
    assert (
        recheck._wfo_review_reason(_make_match(wfo_codes=["fuzzy_advisory_only"]), "2026-06")[0]
        == "fuzzy_advisory_only"
    )
    assert (
        recheck._wfo_review_reason(_make_match(wfo_codes=["no_match_found"]), "2026-06")[0]
        == "no_match_found"
    )
    assert (
        recheck._wfo_review_reason(_make_match(wfo_codes=["wfo_status_unplaced"]), "2026-06")[0]
        == "wfo_status_unplaced"
    )
    assert (
        recheck._wfo_review_reason(_make_match(wfo_codes=["rank_above_species"]), "2026-06")[0]
        == "rank_above_species"
    )
    assert (
        recheck._wfo_review_reason(_make_match(wfo_codes=["authorship_mismatch"]), "2026-06")[0]
        == "authorship_mismatch"
    )
    assert (
        recheck._wfo_review_reason(_make_match(wfo_codes=["other_code"]), "2026-06")[0]
        == "other_code"
    )

    # WCVP review branches
    assert (
        recheck._wcvp_review_reason(_make_match(wcvp_codes=["synthetic_evidence_present"]), "16")[0]
        == "synthetic_evidence_present"
    )
    assert (
        recheck._wcvp_review_reason(
            _make_match(
                disagreements=[SimpleNamespace(kind="provider_conflict", message="Conflict")]
            ),
            "16",
        )[0]
        == "provider_conflict"
    )
    assert (
        recheck._wcvp_review_reason(
            _make_match(wcvp_codes=["homonym_ambiguity"], wcvp_candidates=[cand, cand]), "16"
        )[0]
        == "wcvp_homonym_ambiguity"
    )
    assert (
        recheck._wcvp_review_reason(
            _make_match(wcvp_codes=["wcvp_synonym_ineligible"], wcvp_selected=cand), "16"
        )[0]
        == "wcvp_synonym_ineligible"
    )
    assert (
        recheck._wcvp_review_reason(_make_match(wcvp_codes=["no_match_found"]), "16")[0]
        == "wcvp_no_match"
    )
    assert (
        recheck._wcvp_review_reason(_make_match(wcvp_codes=["unknown_wcvp"]), "16")[0]
        == "wcvp_review_required"
    )


def test_evaluate_existing_wfo_link_branches() -> None:
    from pydantic import ValidationError

    from florabase.taxonomy.source import WfoTaxon

    now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    meta = WfoMetadata(retrieved_at="2026-10-09T14:48:29Z", checksum="a" * 64, version="2026-06")
    root = WfoTaxon(
        source_taxon_id=ROOT,
        scientific_name="Plantae",
        authorship="",
        rank="kingdom",
        taxonomic_status="accepted",
        parent_source_taxon_id=CODE,
        accepted_source_taxon_id=None,
    )
    taxon = WfoTaxon(
        source_taxon_id="wfo-0000001001",
        scientific_name="Ficus carica",
        authorship="L.",
        rank="species",
        taxonomic_status="accepted",
        parent_source_taxon_id=ROOT,
        accepted_source_taxon_id=None,
    )
    nodes = {ROOT: root, "wfo-0000001001": taxon}
    identity: Any = SimpleNamespace(
        id=uuid7(),
        scientific_name="Ficus carica",
        cultivar_name=None,
        common_name="Fig",
        updated_at=now,
    )
    link: Any = SimpleNamespace(
        identity_id=identity.id,
        external_id="wfo-0000001001",
        version=1,
        evidence={"method": "catalog_selection"},
    )
    saved_ok = SimpleNamespace(
        stale=False,
        evidence=SimpleNamespace(
            source=SimpleNamespace(checksum=meta.checksum, version=meta.version),
            classification=[root, taxon],
            taxon=taxon,
        ),
    )

    # Resolved
    with patch.object(taxonomy_service, "link_response", return_value=saved_ok):
        assert recheck._evaluate_existing_wfo_link(identity, link, meta, nodes, _make_match()) == (
            "resolved",
            None,
            None,
        )

    # Synthetic golden resolved vs drifted vs invalid
    with patch.object(taxonomy_service, "link_response", return_value=saved_ok):
        assert recheck._evaluate_existing_wfo_link(
            identity, link, meta, nodes, _make_match(wfo_posture="synthetic_golden")
        ) == ("resolved", None, None)
    saved_stale = SimpleNamespace(
        stale=True,
        evidence=SimpleNamespace(
            source=SimpleNamespace(checksum=meta.checksum, version=meta.version),
            classification=[root, taxon],
            taxon=taxon,
        ),
    )
    with patch.object(taxonomy_service, "link_response", return_value=saved_stale):
        assert (
            recheck._evaluate_existing_wfo_link(
                identity, link, meta, nodes, _make_match(wfo_posture="synthetic_golden")
            )[0]
            == "review"
        )
    with patch.object(
        taxonomy_service,
        "link_response",
        side_effect=ValidationError.from_exception_data("t", []),
    ):
        assert (
            recheck._evaluate_existing_wfo_link(
                identity, link, meta, nodes, _make_match(wfo_posture="synthetic_golden")
            )[0]
            == "review"
        )
        # Invalid evidence on normal link with matching name -> refresh; mismatched -> review
        assert (
            recheck._evaluate_existing_wfo_link(identity, link, meta, nodes, _make_match())[0]
            == "refresh"
        )
        other_id: Any = SimpleNamespace(
            id=identity.id,
            scientific_name="Other plant",
            cultivar_name=None,
            common_name=None,
            authorship=None,
            updated_at=now,
        )
        assert (
            recheck._evaluate_existing_wfo_link(other_id, link, meta, nodes, _make_match())[0]
            == "review"
        )

    # Missing taxon & unplaced taxon
    with patch.object(taxonomy_service, "link_response", return_value=saved_stale):
        assert (
            recheck._evaluate_existing_wfo_link(identity, link, meta, {}, _make_match())[1]
            == "wfo_linked_taxon_missing"
        )
        unplaced = taxon.model_copy(update={"taxonomic_status": "unplaced"})
        assert (
            recheck._evaluate_existing_wfo_link(
                identity, link, meta, {ROOT: root, "wfo-0000001001": unplaced}, _make_match()
            )[1]
            == "wfo_linked_taxon_missing"
        )
        # Stale with changed name -> review
        renamed: Any = SimpleNamespace(
            id=identity.id,
            scientific_name="Ficus renamed",
            cultivar_name=None,
            common_name=None,
            authorship=None,
            updated_at=now,
        )
        assert (
            recheck._evaluate_existing_wfo_link(renamed, link, meta, nodes, _make_match())[1]
            == "identity_name_changed"
        )
        # Stale with disagreement -> review
        assert (
            recheck._evaluate_existing_wfo_link(
                identity,
                link,
                meta,
                nodes,
                _make_match(disagreements=[SimpleNamespace(kind="conflict", message="Conflict")]),
            )[0]
            == "review"
        )
        # A formatting-only difference between sources is not a reason to review
        formatting = _make_match(
            disagreements=[
                SimpleNamespace(kind="cross_source_formatting_difference", message="Format")
            ]
        )
        assert (
            recheck._evaluate_existing_wfo_link(identity, link, meta, nodes, formatting)[0]
            == "refresh"
        )
        formatting.disagreements.append(
            SimpleNamespace(kind="cross_source_status_divergence", message="Status differs")
        )
        assert (
            recheck._evaluate_existing_wfo_link(identity, link, meta, nodes, formatting)[1]
            == "cross_source_status_divergence"
        )
        # Stale with matching name -> refresh
        assert (
            recheck._evaluate_existing_wfo_link(identity, link, meta, nodes, _make_match())[0]
            == "refresh"
        )

    # Status changed to synonym -> review
    syn_taxon = taxon.model_copy(
        update={"taxonomic_status": "synonym", "accepted_source_taxon_id": ROOT}
    )
    with patch.object(taxonomy_service, "link_response", return_value=saved_ok):
        assert (
            recheck._evaluate_existing_wfo_link(
                identity, link, meta, {ROOT: root, "wfo-0000001001": syn_taxon}, _make_match()
            )[1]
            == "wfo_status_changed"
        )
        # Classification changed -> review
        other_parent = WfoTaxon(
            source_taxon_id="wfo-0000000009",
            scientific_name="OtherFam",
            authorship="",
            rank="family",
            taxonomic_status="accepted",
            parent_source_taxon_id=ROOT,
            accepted_source_taxon_id=None,
        )
        moved = taxon.model_copy(update={"parent_source_taxon_id": "wfo-0000000009"})
        assert (
            recheck._evaluate_existing_wfo_link(
                identity,
                link,
                meta,
                {ROOT: root, "wfo-0000000009": other_parent, "wfo-0000001001": moved},
                _make_match(),
            )[1]
            == "wfo_classification_changed"
        )


def test_preview_and_apply_recheck_unit_paths(tmp_path: Path) -> None:
    from florabase.taxonomy.schemas import TaxonomyRecheckApplyRequest

    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path,
        [
            {"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"},
            {
                "ID": "wfo-0000001001",
                "scientificName": "Ficus carica",
                "authorship": "L.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000001002",
                "scientificName": "Olea europaea",
                "authorship": "L.",
                "rank": "species",
            },
        ],
        [
            {"ID": ROOT, "nameID": ROOT, "parentID": CODE},
            {"ID": "wfo-0000001001", "nameID": "wfo-0000001001", "parentID": ROOT},
            {"ID": "wfo-0000001002", "nameID": "wfo-0000001002", "parentID": ROOT},
        ],
        [],
        WFO_META,
    )
    wfo_src = WfoSource(wfo_path)
    wfo_meta = wfo_src.metadata()
    wcvp_src = WcvpSource(tmp_path / "missing-wcvp.sqlite")
    actor = _actor()
    now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)

    # Empty preview
    db_empty = MagicMock(spec=Session)
    db_empty.execute.return_value.all.return_value = []
    empty_resp = recheck.preview_recheck(
        db_empty, TaxonomyRecheckPreviewRequest(scope="all"), wfo_src, wcvp_src, actor
    )
    assert empty_resp.source_available is True
    assert empty_resp.counts.total == 0
    assert empty_resp.confirmation_token is not None

    # Populated preview covering link, refresh, wcvp, review, ok
    id_link = SimpleNamespace(
        id=uuid7(),
        scientific_name="Ficus carica",
        cultivar_name=None,
        common_name=None,
        authorship=None,
        updated_at=now,
    )
    id_ref = SimpleNamespace(
        id=uuid7(),
        scientific_name="Olea europaea",
        cultivar_name=None,
        common_name=None,
        authorship=None,
        updated_at=now,
    )
    id_rev = SimpleNamespace(
        id=uuid7(),
        scientific_name="Unknown sp.",
        cultivar_name=None,
        common_name=None,
        authorship=None,
        updated_at=now,
    )
    ref_version = uuid7()
    wcvp_wfo_version = uuid7()
    wfo_link_ref = SimpleNamespace(
        identity_id=id_ref.id,
        external_id="wfo-0000001002",
        version=ref_version,
        evidence={"method": "catalog_selection", "source": {"checksum": "old", "version": "old"}},
        updated_at=now,
    )
    db_prev = MagicMock(spec=Session)
    db_prev.execute.return_value.all.return_value = [(id_link, 1), (id_ref, 1), (id_rev, 1)]
    db_prev.scalars.side_effect = [[wfo_link_ref], [], []]
    prev_resp = recheck.preview_recheck(
        db_prev, TaxonomyRecheckPreviewRequest(scope="represented"), wfo_src, wcvp_src, actor
    )
    assert prev_resp.counts.total == 3
    assert prev_resp.counts.link == 1
    assert prev_resp.counts.refresh == 1
    assert prev_resp.counts.review == 1
    assert prev_resp.confirmation_token is not None

    # Apply: invalid token raises TaxonomyConflictError
    try:
        recheck.apply_recheck(
            db_prev,
            TaxonomyRecheckApplyRequest(
                confirmation_token="bad.token.here",
                outcomes=["link"],
                actions=prev_resp.actions,
            ),
            wfo_src,
            wcvp_src,
            actor,
        )
        raise AssertionError("Expected TaxonomyConflictError")
    except taxonomy_service.TaxonomyConflictError:
        pass

    # Apply: refresh + link + skipped_changed + wcvp unavailable + unexpected error
    id_skip = uuid7()
    id_wcvp = uuid7()
    id_fail = uuid7()
    actions = [
        RecheckActionItem(
            identity_id=id_ref.id,
            outcome="refresh",
            target_wfo_id="wfo-0000001002",
            identity_updated_at=now,
            expected_wfo_version=ref_version,
        ),
        RecheckActionItem(
            identity_id=id_link.id,
            outcome="link",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=now,
            expected_wfo_version=None,
        ),
        RecheckActionItem(
            identity_id=id_skip,
            outcome="link",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=now,
            expected_wfo_version=None,
        ),
        RecheckActionItem(
            identity_id=id_wcvp,
            outcome="wcvp",
            target_wcvp_id="12345",
            identity_updated_at=now,
            expected_wfo_version=wcvp_wfo_version,
        ),
        RecheckActionItem(
            identity_id=id_fail,
            outcome="link",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=now,
            expected_wfo_version=None,
        ),
    ]
    token = recheck.build_confirmation_token(actor, wfo_meta.checksum, None, actions)

    db_apply = MagicMock(spec=Session)
    ident_map = {
        id_ref.id: SimpleNamespace(id=id_ref.id, merged_into_id=None, updated_at=now),
        id_link.id: SimpleNamespace(id=id_link.id, merged_into_id=None, updated_at=now),
        id_skip: None,
        id_wcvp: SimpleNamespace(id=id_wcvp, merged_into_id=None, updated_at=now),
        id_fail: SimpleNamespace(id=id_fail, merged_into_id=None, updated_at=now),
    }
    db_apply.scalar.side_effect = [
        ident_map[id_ref.id],
        ident_map[id_link.id],
        ident_map[id_skip],
        ident_map[id_wcvp],
        ident_map[id_fail],
    ]
    wfo_link_for_wcvp = SimpleNamespace(
        identity_id=id_wcvp, external_id="wfo-0000001001", version=wcvp_wfo_version, evidence={}
    )
    db_apply.get.side_effect = [
        None,  # no global source restrictions
        wfo_link_ref,  # refresh -> WfoLink
        None,  # link -> WfoLink
        wfo_link_for_wcvp,  # wcvp -> WfoLink
        None,  # wcvp -> WcvpLink
        None,  # fail -> WfoLink
    ]

    def _confirm_side_effect(_db: Any, identity_id: Any, *_args: Any, **_kwargs: Any) -> None:
        if identity_id == id_fail:
            raise taxonomy_service.TaxonomyConflictError("Simulated conflict")

    with patch.object(
        taxonomy_service, "confirm", side_effect=_confirm_side_effect
    ) as mock_confirm:
        apply_resp = recheck.apply_recheck(
            db_apply,
            TaxonomyRecheckApplyRequest(
                confirmation_token=token,
                outcomes=["refresh", "link", "wcvp"],
                actions=actions,
            ),
            wfo_src,
            wcvp_src,
            actor,
        )
        assert apply_resp.applied == 2
        assert apply_resp.skipped_changed == 1
        assert apply_resp.failed == 2
        # Verify Q2: refresh preserved catalog_selection and set last_recheck
        refresh_call = mock_confirm.call_args_list[0]
        assert refresh_call.kwargs["method"] == "catalog_selection"
        assert refresh_call.kwargs["last_recheck"].method == "bulk_recheck"
        # Verify Q2: new link used method="bulk_recheck"
        link_call = mock_confirm.call_args_list[1]
        assert link_call.kwargs["method"] == "bulk_recheck"

    # WCVP apply happy path (confirm_link + auto-apply native range when empty)
    id_wcvp_ok = uuid7()
    wcvp_ver = uuid7()
    wcvp_action = RecheckActionItem(
        identity_id=id_wcvp_ok,
        outcome="wcvp",
        target_wcvp_id="99999",
        identity_updated_at=now,
        expected_wfo_version=wcvp_ver,
    )
    wcvp_meta = SimpleNamespace(checksum="c" * 64, version="16")
    mock_wcvp_src = MagicMock(spec=WcvpSource)
    mock_wcvp_src.metadata.return_value = wcvp_meta
    wcvp_token = recheck.build_confirmation_token(
        actor, wfo_meta.checksum, wcvp_meta.checksum, [wcvp_action]
    )
    db_wcvp = MagicMock(spec=Session)
    db_wcvp.scalar.return_value = SimpleNamespace(
        id=id_wcvp_ok, merged_into_id=None, updated_at=now
    )
    db_wcvp.get.side_effect = [
        None,  # no global source restrictions
        SimpleNamespace(
            identity_id=id_wcvp_ok, external_id="wfo-0000001001", version=wcvp_ver, evidence={}
        ),
        None,
    ]
    fake_place_id = uuid7()
    fake_proposal = SimpleNamespace(
        id=uuid7(),
        choices=[SimpleNamespace(place_id=fake_place_id, change="ADD")],
    )
    with (
        patch.object(enrichment_service, "confirm_link") as mock_wcvp_confirm,
        patch.object(kew_data, "sync_wcvp_kew_data") as mock_kew_sync,
        patch.object(enrichment_service, "current_ids", return_value=[]),
        patch.object(enrichment_service, "propose", return_value=fake_proposal),
        patch.object(
            enrichment_service,
            "apply",
            return_value=SimpleNamespace(added=[fake_place_id]),
        ),
        patch.object(recheck, "apply_wcvp_origin_distribution_if_empty") as mock_origin,
    ):
        wcvp_resp = recheck.apply_recheck(
            db_wcvp,
            TaxonomyRecheckApplyRequest(
                confirmation_token=wcvp_token,
                outcomes=["wcvp"],
                actions=[wcvp_action],
            ),
            wfo_src,
            mock_wcvp_src,
            actor,
        )
        assert wcvp_resp.applied == 1
        assert wcvp_resp.results[0].native_range_applied == 1
        assert mock_wcvp_confirm.call_count == 1
        assert mock_kew_sync.call_count == 1
        assert mock_origin.call_count == 1


def test_evaluate_existing_wfo_link_name_differs_requires_review() -> None:
    """F2: non-stale WFO link whose taxon scientific_name changed must go to review, not refresh."""
    from florabase.taxonomy.source import WfoTaxon

    now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)
    meta = WfoMetadata(retrieved_at="2026-10-09T14:48:29Z", checksum="a" * 64, version="2026-06")
    root = WfoTaxon(
        source_taxon_id=ROOT,
        scientific_name="Plantae",
        authorship="",
        rank="kingdom",
        taxonomic_status="accepted",
        parent_source_taxon_id=CODE,
        accepted_source_taxon_id=None,
    )
    renamed_taxon = WfoTaxon(
        source_taxon_id="wfo-0000001001",
        scientific_name="Ficus nova",
        authorship="L.",
        rank="species",
        taxonomic_status="accepted",
        parent_source_taxon_id=ROOT,
        accepted_source_taxon_id=None,
    )
    old_taxon = renamed_taxon.model_copy(update={"scientific_name": "Ficus carica"})
    nodes = {ROOT: root, "wfo-0000001001": renamed_taxon}
    identity: Any = SimpleNamespace(
        id=uuid7(),
        scientific_name="Ficus carica",
        cultivar_name=None,
        common_name="Fig",
        updated_at=now,
    )
    link: Any = SimpleNamespace(
        identity_id=identity.id,
        external_id="wfo-0000001001",
        version=uuid7(),
        evidence={"method": "catalog_selection"},
    )
    saved_outdated = SimpleNamespace(
        stale=False,
        evidence=SimpleNamespace(
            source=SimpleNamespace(checksum="old" * 16, version="2025-12"),
            classification=[root, old_taxon],
            taxon=old_taxon,
        ),
    )

    with patch.object(taxonomy_service, "link_response", return_value=saved_outdated):
        state, code, sentence = recheck._evaluate_existing_wfo_link(
            identity, link, meta, nodes, _make_match()
        )
    assert state == "review"
    assert code == "identity_name_differs"
    assert sentence == "WFO 2026-06 now names the linked taxon Ficus nova; review the link."


def test_apply_recheck_identity_ids_subset_and_tampered_full_list_rejected(tmp_path: Path) -> None:
    """F1: subset identity_ids applies only the subset; tampering full actions is still rejected."""
    from florabase.taxonomy.schemas import TaxonomyRecheckApplyRequest

    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path,
        [
            {"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"},
            {
                "ID": "wfo-0000001001",
                "scientificName": "Ficus carica",
                "authorship": "L.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000001002",
                "scientificName": "Olea europaea",
                "authorship": "L.",
                "rank": "species",
            },
        ],
        [
            {"ID": ROOT, "nameID": ROOT, "parentID": CODE},
            {"ID": "wfo-0000001001", "nameID": "wfo-0000001001", "parentID": ROOT},
            {"ID": "wfo-0000001002", "nameID": "wfo-0000001002", "parentID": ROOT},
        ],
        [],
        WFO_META,
    )
    wfo_src = WfoSource(wfo_path)
    wfo_meta = wfo_src.metadata()
    wcvp_src = WcvpSource(tmp_path / "missing-wcvp.sqlite")
    actor = _actor()
    now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)

    id_1, id_2 = uuid7(), uuid7()
    actions = [
        RecheckActionItem(
            identity_id=id_1,
            outcome="link",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=now,
            expected_wfo_version=None,
        ),
        RecheckActionItem(
            identity_id=id_2,
            outcome="link",
            target_wfo_id="wfo-0000001002",
            identity_updated_at=now,
            expected_wfo_version=None,
        ),
    ]
    token = recheck.build_confirmation_token(actor, wfo_meta.checksum, None, actions)

    # Apply only subset [id_1] while passing full reviewed actions
    db = MagicMock(spec=Session)
    db.scalar.return_value = SimpleNamespace(id=id_1, merged_into_id=None, updated_at=now)
    db.get.return_value = None
    with patch.object(taxonomy_service, "confirm") as mock_confirm:
        resp = recheck.apply_recheck(
            db,
            TaxonomyRecheckApplyRequest(
                confirmation_token=token,
                outcomes=["link"],
                actions=actions,
                identity_ids=[id_1],
            ),
            wfo_src,
            wcvp_src,
            actor,
        )
    assert resp.applied == 1
    assert [r.identity_id for r in resp.results] == [id_1]
    assert mock_confirm.call_count == 1
    assert mock_confirm.call_args_list[0].args[1] == id_1

    # Tampering the full actions list (even an entry outside identity_ids) is rejected
    tampered_actions = [
        actions[0],
        actions[1].model_copy(update={"target_wfo_id": "wfo-0000001001"}),
    ]
    try:
        recheck.apply_recheck(
            db,
            TaxonomyRecheckApplyRequest(
                confirmation_token=token,
                outcomes=["link"],
                actions=tampered_actions,
                identity_ids=[id_1],
            ),
            wfo_src,
            wcvp_src,
            actor,
        )
        raise AssertionError("Expected TaxonomyConflictError on tampered actions")
    except taxonomy_service.TaxonomyConflictError:
        pass


def test_wcvp_apply_unexpected_native_range_error_still_reports_applied(tmp_path: Path) -> None:
    """N2: if WCVP link commits and native range apply fails unexpectedly, report applied + note."""
    from florabase.taxonomy.schemas import TaxonomyRecheckApplyRequest

    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path,
        [{"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"}],
        [{"ID": ROOT, "nameID": ROOT, "parentID": CODE}],
        [],
        WFO_META,
    )
    wfo_src = WfoSource(wfo_path)
    wfo_meta = wfo_src.metadata()
    actor = _actor()
    now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)

    id_wcvp = uuid7()
    wcvp_ver = uuid7()
    action = RecheckActionItem(
        identity_id=id_wcvp,
        outcome="wcvp",
        target_wcvp_id="99999",
        identity_updated_at=now,
        expected_wfo_version=wcvp_ver,
    )
    wcvp_meta = SimpleNamespace(checksum="c" * 64, version="16")
    mock_wcvp_src = MagicMock(spec=WcvpSource)
    mock_wcvp_src.metadata.return_value = wcvp_meta
    token = recheck.build_confirmation_token(actor, wfo_meta.checksum, wcvp_meta.checksum, [action])

    db = MagicMock(spec=Session)
    db.scalar.return_value = SimpleNamespace(id=id_wcvp, merged_into_id=None, updated_at=now)
    db.get.side_effect = [
        None,  # no global source restrictions
        SimpleNamespace(
            identity_id=id_wcvp, external_id="wfo-0000001001", version=wcvp_ver, evidence={}
        ),
        None,
    ]
    fake_proposal = SimpleNamespace(
        id=uuid7(),
        choices=[SimpleNamespace(place_id=uuid7(), change="ADD")],
    )
    with (
        patch.object(enrichment_service, "confirm_link"),
        patch.object(kew_data, "sync_wcvp_kew_data"),
        patch.object(enrichment_service, "current_ids", return_value=[]),
        patch.object(enrichment_service, "propose", return_value=fake_proposal),
        patch.object(enrichment_service, "apply", side_effect=RuntimeError("unexpected db error")),
        patch.object(recheck, "apply_wcvp_origin_distribution_if_empty"),
    ):
        resp = recheck.apply_recheck(
            db,
            TaxonomyRecheckApplyRequest(
                confirmation_token=token,
                outcomes=["wcvp"],
                actions=[action],
            ),
            wfo_src,
            mock_wcvp_src,
            actor,
        )
    assert resp.applied == 1
    assert resp.failed == 0
    assert resp.results[0].status == "applied"
    assert resp.results[0].native_range_applied == 0
    assert resp.results[0].message is not None
    assert "WCVP link confirmed" in resp.results[0].message


def test_recheck_helpers_and_cap_branches() -> None:
    from florabase.native_range_enrichment.source import (
        SourcePreparingError as WcvpSourcePreparingError,
    )

    assert recheck._display_label("Ficus carica", "Brown Turkey") == "Ficus carica 'Brown Turkey'"
    assert recheck._display_label("Ficus carica", None) == "Ficus carica"
    assert recheck.probe_wcvp(None) == (None, False, False)

    prep_wcvp = MagicMock(spec=WcvpSource)
    prep_wcvp.metadata.side_effect = WcvpSourcePreparingError("Preparing")
    assert recheck.probe_wcvp(prep_wcvp) == (None, False, True)

    bad_link: Any = SimpleNamespace(evidence={"method": "unknown_method"})
    assert recheck._preserved_method(bad_link) is None

    db = MagicMock(spec=Session)
    assert (
        recheck._load_target_identities(
            db, TaxonomyRecheckPreviewRequest(scope="all", identity_ids=[])
        )
        == []
    )
    id1 = uuid7()
    fake_id: Any = SimpleNamespace(id=id1)
    db.execute.return_value.all.return_value = [(fake_id, 2)]
    loaded = recheck._load_target_identities(
        db, TaxonomyRecheckPreviewRequest(scope="all", identity_ids=[id1, id1])
    )
    assert loaded == [(fake_id, 2)]

    # Represented scope over 5,000 cap
    import pytest

    db.execute.return_value.all.return_value = [
        (MagicMock(), 1) for _ in range(recheck.MAX_RECHECK_IDENTITIES + 1)
    ]
    db.scalar.return_value = 5432
    with pytest.raises(taxonomy_service.TaxonomyConflictError) as exc_info:
        recheck._load_target_identities(db, TaxonomyRecheckPreviewRequest(scope="represented"))
    assert "5,432" in str(exc_info.value)
    assert "represented" in str(exc_info.value).lower()


def test_preview_recheck_wcvp_ok_review_and_existing_links(tmp_path: Path) -> None:
    from florabase.native_range_enrichment.snapshot import (
        NAMES_FIELDS,
    )
    from florabase.native_range_enrichment.snapshot import (
        build_index as build_wcvp_index,
    )
    from florabase.native_range_enrichment.source import DEFAULT_VERSION, SourceMetadata

    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path,
        [
            {"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"},
            {
                "ID": "wfo-0000001001",
                "scientificName": "Ficus carica",
                "authorship": "L.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000001002",
                "scientificName": "Olea europaea",
                "authorship": "L.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000001003",
                "scientificName": "Laurus nobilis",
                "authorship": "L.",
                "rank": "species",
            },
        ],
        [
            {"ID": ROOT, "nameID": ROOT, "parentID": CODE},
            {"ID": "wfo-0000001001", "nameID": "wfo-0000001001", "parentID": ROOT},
            {"ID": "wfo-0000001002", "nameID": "wfo-0000001002", "parentID": ROOT},
            {"ID": "wfo-0000001003", "nameID": "wfo-0000001003", "parentID": ROOT},
        ],
        [],
        WFO_META,
    )
    wfo_src = WfoSource(wfo_path)
    wfo_meta = wfo_src.metadata()

    wcvp_rows = [
        dict.fromkeys(NAMES_FIELDS, "")
        | {
            "plant_name_id": "1001",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": "Ficus carica",
            "taxon_authors": "L.",
            "accepted_plant_name_id": "1001",
            "powo_id": "powo-1001",
            "reviewed": "Y",
        },
        dict.fromkeys(NAMES_FIELDS, "")
        | {
            "plant_name_id": "1002",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": "Olea europaea",
            "taxon_authors": "L.",
            "accepted_plant_name_id": "1002",
            "powo_id": "powo-1002",
            "reviewed": "Y",
        },
    ]
    wcvp_path = tmp_path / "wcvp_v16.sqlite"
    build_wcvp_index(
        wcvp_path,
        wcvp_rows,
        [],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T14:48:29Z"),
    )
    wcvp_src = WcvpSource(wcvp_path, DEFAULT_VERSION, require_seal=False)
    actor = _actor()
    now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)

    nodes = wfo_src.hierarchy(["wfo-0000001001", "wfo-0000001002", "wfo-0000001003"])
    root_node = nodes[ROOT]

    def _ev(taxon_id: str, method: str) -> dict[str, Any]:
        taxon = nodes[taxon_id]
        return {
            "source": wfo_meta.model_dump(mode="json"),
            "taxon": taxon.model_dump(mode="json"),
            "classification": [root_node.model_dump(mode="json"), taxon.model_dump(mode="json")],
            "identity_updated_at": now.isoformat(),
            "method": method,
        }

    id_ok = SimpleNamespace(
        id=uuid7(),
        scientific_name="Ficus carica",
        cultivar_name=None,
        common_name=None,
        authorship=None,
        updated_at=now,
    )
    id_wcvp = SimpleNamespace(
        id=uuid7(),
        scientific_name="Olea europaea",
        cultivar_name=None,
        common_name=None,
        authorship=None,
        updated_at=now,
    )
    id_cat_badge = SimpleNamespace(
        id=uuid7(),
        scientific_name="Laurus nobilis",
        cultivar_name=None,
        common_name=None,
        authorship=None,
        updated_at=now,
    )
    id_wfo_rev = SimpleNamespace(
        id=uuid7(),
        scientific_name="Missing taxon",
        cultivar_name=None,
        common_name=None,
        authorship=None,
        updated_at=now,
    )

    wfo_links = [
        SimpleNamespace(
            identity_id=id_ok.id,
            external_id="wfo-0000001001",
            version=uuid7(),
            evidence=_ev("wfo-0000001001", "manual_confirm"),
            confirmed_at=now,
            updated_at=now,
        ),
        SimpleNamespace(
            identity_id=id_wcvp.id,
            external_id="wfo-0000001002",
            version=uuid7(),
            evidence=_ev("wfo-0000001002", "catalog_selection"),
            confirmed_at=now,
            updated_at=now,
        ),
        SimpleNamespace(
            identity_id=id_cat_badge.id,
            external_id="wfo-0000001003",
            version=uuid7(),
            evidence=_ev("wfo-0000001003", "catalog_selection"),
            confirmed_at=now,
            updated_at=now,
        ),
        SimpleNamespace(
            identity_id=id_wfo_rev.id,
            external_id="wfo-9999999999",
            version=uuid7(),
            evidence={"method": "manual_confirm"},
            confirmed_at=now,
            updated_at=now,
        ),
    ]
    wcvp_links = [
        SimpleNamespace(
            identity_id=id_ok.id,
            external_id="1001",
            taxon={},
            source={},
            identity_snapshot={},
        )
    ]
    gbif_links = [
        SimpleNamespace(
            botanical_identity_id=id_ok.id,
            external_id="123456",
            identity_scientific_name=id_ok.scientific_name,
            provider="gbif",
            canonical_name="Ficus carica",
            scientific_name="Ficus carica L.",
            accepted_external_id="123456",
            accepted_name="Ficus carica",
            authorship="L.",
            taxonomic_status="ACCEPTED",
        )
    ]

    db = MagicMock(spec=Session)
    db.execute.return_value.all.return_value = [
        (id_ok, 1),
        (id_wcvp, 1),
        (id_cat_badge, 1),
        (id_wfo_rev, 1),
    ]
    db.scalars.side_effect = [wfo_links, wcvp_links, gbif_links]

    res = recheck.preview_recheck(
        db, TaxonomyRecheckPreviewRequest(scope="represented"), wfo_src, wcvp_src, actor
    )
    assert res.counts.total == 4
    assert res.counts.ok == 1
    assert res.counts.wcvp == 1
    assert res.counts.review == 2
    assert res.counts.excluded == 0

    # A record the owner excluded from WFO is left alone and is not counted as resolved.
    with patch.object(recheck, "_excluded_sources", return_value={(id_wfo_rev.id, "wfo")}):
        db.scalars.side_effect = [wfo_links, wcvp_links, gbif_links]
        excluded = recheck.preview_recheck(
            db, TaxonomyRecheckPreviewRequest(scope="represented"), wfo_src, wcvp_src, actor
        )
    assert excluded.counts.excluded == 1
    assert excluded.counts.ok == 1
    assert excluded.counts.review == 1

    # Exercise _count_wcvp_follow_ups directly
    db_fu = MagicMock(spec=Session)
    db_fu.scalars.return_value = [id_ok.id]
    fu_count = recheck._count_wcvp_follow_ups(
        db_fu,
        [(id_ok.id, "wfo-0000001001"), (id_wcvp.id, "wfo-0000001002")],
        wfo_meta,
        wfo_src,
        wcvp_src,
        wcvp_src.metadata(),
    )
    assert fu_count == 1
    for disabled, exclusions in (({"wcvp"}, set()), (set(), {(id_wcvp.id, "wcvp")})):
        with (
            patch.object(recheck, "_disabled_sources", return_value=disabled),
            patch.object(recheck, "_excluded_sources", return_value=exclusions),
        ):
            assert (
                recheck._count_wcvp_follow_ups(
                    db_fu,
                    [(id_wcvp.id, "wfo-0000001002")],
                    wfo_meta,
                    wfo_src,
                    wcvp_src,
                    wcvp_src.metadata(),
                )
                == 0
            )


def test_apply_recheck_edge_and_skip_branches(tmp_path: Path) -> None:
    from florabase.native_range_enrichment.service import EnrichmentConflictError
    from florabase.taxonomy.schemas import TaxonomyRecheckApplyRequest

    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path,
        [{"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"}],
        [{"ID": ROOT, "nameID": ROOT, "parentID": CODE}],
        [],
        WFO_META,
    )
    wfo_src = WfoSource(wfo_path)
    wfo_meta = wfo_src.metadata()
    wcvp_meta = SimpleNamespace(checksum="c" * 64, version="16")
    mock_wcvp_src = MagicMock(spec=WcvpSource)
    mock_wcvp_src.metadata.return_value = wcvp_meta
    actor = _actor()
    now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)

    ver_a, ver_b = uuid7(), uuid7()
    id_filtered = uuid7()
    id_ver_drift = uuid7()
    id_ref_mismatch = uuid7()
    id_link_exists = uuid7()
    id_wcvp_exists = uuid7()
    id_wcvp_conflict = uuid7()
    id_unexpected = uuid7()

    actions = [
        RecheckActionItem(
            identity_id=id_filtered,
            outcome="refresh",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=now,
            expected_wfo_version=ver_a,
        ),
        RecheckActionItem(
            identity_id=id_ver_drift,
            outcome="link",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=now,
            expected_wfo_version=None,
        ),
        RecheckActionItem(
            identity_id=id_ref_mismatch,
            outcome="refresh",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=now,
            expected_wfo_version=ver_a,
        ),
        RecheckActionItem(
            identity_id=id_link_exists,
            outcome="link",
            target_wfo_id=None,
            identity_updated_at=now,
            expected_wfo_version=None,
        ),
        RecheckActionItem(
            identity_id=id_wcvp_exists,
            outcome="wcvp",
            target_wcvp_id="1001",
            identity_updated_at=now,
            expected_wfo_version=ver_a,
        ),
        RecheckActionItem(
            identity_id=id_wcvp_conflict,
            outcome="wcvp",
            target_wcvp_id="1002",
            identity_updated_at=now,
            expected_wfo_version=ver_a,
        ),
        RecheckActionItem(
            identity_id=id_unexpected,
            outcome="link",
            target_wfo_id="wfo-0000001001",
            identity_updated_at=now,
            expected_wfo_version=None,
        ),
    ]
    token = recheck.build_confirmation_token(actor, wfo_meta.checksum, wcvp_meta.checksum, actions)

    db = MagicMock(spec=Session)
    db.scalar.side_effect = [
        SimpleNamespace(id=id_ver_drift, merged_into_id=None, updated_at=now),
        SimpleNamespace(id=id_ref_mismatch, merged_into_id=None, updated_at=now),
        SimpleNamespace(id=id_link_exists, merged_into_id=None, updated_at=now),
        SimpleNamespace(id=id_wcvp_exists, merged_into_id=None, updated_at=now),
        SimpleNamespace(id=id_wcvp_conflict, merged_into_id=None, updated_at=now),
        SimpleNamespace(id=id_unexpected, merged_into_id=None, updated_at=now),
    ]
    db.get.side_effect = [
        None,  # no global source restrictions
        SimpleNamespace(identity_id=id_ver_drift, external_id="wfo-x", version=ver_b, evidence={}),
        SimpleNamespace(
            identity_id=id_ref_mismatch, external_id="wfo-other", version=ver_a, evidence={}
        ),
        None,  # id_link_exists -> WfoLink None, target_wfo_id None -> skipped_changed
        SimpleNamespace(
            identity_id=id_wcvp_exists, external_id="wfo-1", version=ver_a, evidence={}
        ),
        SimpleNamespace(identity_id=id_wcvp_exists, external_id="1001"),  # existing WcvpLink
        SimpleNamespace(
            identity_id=id_wcvp_conflict, external_id="wfo-1", version=ver_a, evidence={}
        ),
        None,  # no existing WcvpLink
        None,  # id_unexpected -> no WfoLink
    ]
    fake_proposal = SimpleNamespace(
        id=uuid7(),
        choices=[SimpleNamespace(place_id=uuid7(), change="ADD")],
    )

    with (
        patch.object(enrichment_service, "confirm_link"),
        patch.object(kew_data, "sync_wcvp_kew_data"),
        patch.object(enrichment_service, "current_ids", return_value=[]),
        patch.object(enrichment_service, "propose", return_value=fake_proposal),
        patch.object(
            enrichment_service,
            "apply",
            side_effect=EnrichmentConflictError("concurrent edit"),
        ),
        patch.object(recheck, "apply_wcvp_origin_distribution_if_empty"),
        patch.object(taxonomy_service, "confirm", side_effect=RuntimeError("boom")),
    ):
        resp = recheck.apply_recheck(
            db,
            TaxonomyRecheckApplyRequest(
                confirmation_token=token,
                outcomes=["link", "wcvp", "refresh"],
                actions=actions,
                identity_ids=[
                    id_ver_drift,
                    id_ref_mismatch,
                    id_link_exists,
                    id_wcvp_exists,
                    id_wcvp_conflict,
                    id_unexpected,
                ],
            ),
            wfo_src,
            mock_wcvp_src,
            actor,
        )

    by_id = {entry.identity_id: entry for entry in resp.results}
    assert id_filtered not in by_id
    assert by_id[id_ver_drift].status == "skipped_changed"
    assert by_id[id_ref_mismatch].status == "skipped_changed"
    assert by_id[id_link_exists].status == "skipped_changed"
    assert by_id[id_wcvp_exists].status == "skipped_changed"
    assert by_id[id_wcvp_conflict].status == "applied"
    conflict_msg = by_id[id_wcvp_conflict].message
    assert conflict_msg is not None
    assert "concurrent change" in conflict_msg
    assert by_id[id_unexpected].status == "failed"


def _evidence(
    status: str = "accepted",
    basis: str = "exact_literal",
    eligible: bool = True,
    external_id: str = "wfo-0000000001",
    authorship_relation: str = "not_provided",
) -> Any:
    return SimpleNamespace(
        taxonomic_status=status,
        match_basis=basis,
        provider_eligible=eligible,
        authorship_relation=authorship_relation,
        external_id=external_id,
        scientific_name="Acer palmatum",
        authorship="Thunb.",
    )


def test_relaxed_wfo_candidate_rules() -> None:
    accepted = _evidence()
    # Cultivar of an exact accepted species links to the species.
    cultivar = _make_match(
        wfo_codes=["cultivar_species_anchor"], wfo_outcome="review_required", wfo_selected=accepted
    )
    assert recheck._relaxed_wfo_candidate(cultivar) is accepted
    # Any other review reason next to the cultivar still needs review.
    assert (
        recheck._relaxed_wfo_candidate(
            _make_match(
                wfo_codes=["cultivar_species_anchor", "authorship_mismatch"],
                wfo_outcome="review_required",
                wfo_selected=accepted,
            )
        )
        is None
    )
    # Homonyms: exactly one accepted, exact candidate wins.
    homonyms = _make_match(
        wfo_codes=["homonym_ambiguity"],
        wfo_outcome="ambiguous",
        wfo_candidates=[accepted, _evidence("synonym")],
    )
    assert recheck._relaxed_wfo_candidate(homonyms) is accepted
    mixed_unplaced = _make_match(
        wfo_codes=["homonym_ambiguity"],
        wfo_outcome="ambiguous",
        wfo_candidates=[accepted, _evidence("unplaced")],
    )
    assert recheck._relaxed_wfo_candidate(mixed_unplaced) is None
    for candidates in ([accepted, _evidence()], [_evidence(basis="rank_token_normalized")]):
        assert (
            recheck._relaxed_wfo_candidate(
                _make_match(
                    wfo_codes=["homonym_ambiguity"],
                    wfo_outcome="ambiguous",
                    wfo_candidates=candidates,
                )
            )
            is None
        )
    truncated = _make_match(
        wfo_codes=["homonym_ambiguity", "candidate_list_truncated"],
        wfo_outcome="ambiguous",
        wfo_candidates=[accepted],
    )
    assert recheck._relaxed_wfo_candidate(truncated) is None
    disagreeing = _make_match(
        wfo_codes=["cultivar_species_anchor"],
        wfo_outcome="review_required",
        wfo_selected=accepted,
        disagreements=[SimpleNamespace(kind="x", message="y")],
    )
    assert recheck._relaxed_wfo_candidate(disagreeing) is None
    # The user's authorship names another homonym (a synonym): never relink to the accepted one.
    smith = _evidence("synonym", external_id="wfo-0000000002", authorship_relation="exact")
    jones = _evidence(authorship_relation="mismatch")
    pointed = _make_match(
        wfo_codes=["homonym_ambiguity", "authorship_advisory_disambiguation"],
        wfo_outcome="ambiguous",
        wfo_candidates=[jones, smith],
    )
    pointed.wfo.advisory_authorship_candidate_id = "wfo-0000000002"
    assert recheck._relaxed_wfo_candidate(pointed) is None
    pointed.wfo.advisory_authorship_candidate_id = None
    assert recheck._relaxed_wfo_candidate(pointed) is None  # authorship mismatch
    agreeing = _make_match(
        wfo_codes=["homonym_ambiguity", "authorship_advisory_disambiguation"],
        wfo_outcome="ambiguous",
        wfo_candidates=[accepted, smith],
    )
    agreeing.wfo.advisory_authorship_candidate_id = "wfo-0000000001"
    assert recheck._relaxed_wfo_candidate(agreeing) is accepted


def test_enrichment_013_unplaced_wfo_recheck_branches(tmp_path: Path) -> None:
    """Cover Kew fallback, conflicts, exclusions, and WFO review."""
    from florabase.core.config import get_settings
    from florabase.enrichment_sources.registry import RunContext, WcvpLocalSource
    from florabase.native_range_enrichment import snapshot as wcvp_snapshot
    from florabase.native_range_enrichment.source import SourceMetadata as WcvpMeta

    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path,
        [
            {"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"},
            {
                "ID": "wfo-0000002001",
                "scientificName": "Persicaria odorata",
                "authorship": "(Lour.) Soják",
                "rank": "species",
            },
            {
                "ID": "wfo-0000002002",
                "scientificName": "Unplaced syn",
                "authorship": "A.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000002003",
                "scientificName": "Unplaced hom",
                "authorship": "A.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000002004",
                "scientificName": "Unplaced miss",
                "authorship": "A.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000002005",
                "scientificName": "Dual unplaced",
                "authorship": "A.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000002006",
                "scientificName": "Dual unplaced",
                "authorship": "B.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000002007",
                "scientificName": "Mixed hom",
                "authorship": "A.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000002008",
                "scientificName": "Mixed hom",
                "authorship": "B.",
                "rank": "species",
            },
            {
                "ID": "wfo-0000002009",
                "scientificName": "Ficus target",
                "authorship": "L.",
                "rank": "species",
            },
        ],
        [
            {"ID": ROOT, "nameID": ROOT, "parentID": CODE},
            {"ID": "wfo-0000002009", "nameID": "wfo-0000002009", "parentID": ROOT},
        ],
        [{"ID": "wfo-0000002008-2026-06", "nameID": "wfo-0000002008", "taxonID": "wfo-0000002009"}],
        WFO_META,
    )
    wfo_src = WfoSource(wfo_path)

    def _wcvp_row(
        pid: str,
        name: str,
        status: str = "Accepted",
        accepted: str | None = None,
        author: str = "L.",
        rank: str = "Species",
    ) -> dict[str, str]:
        return {
            "plant_name_id": pid,
            "taxon_name": name,
            "taxon_authors": author,
            "taxon_rank": rank,
            "taxon_status": status,
            "accepted_plant_name_id": pid if accepted is None else accepted,
            "powo_id": f"urn:lsid:ipni.org:names:{pid}-1",
            "reviewed": "Y",
            "family": "Polygonaceae",
            "genus": name.split()[0],
            "species": name.split()[1] if len(name.split()) > 1 else "",
            "infraspecific_rank": "",
            "infraspecies": "",
        }

    wcvp_path = tmp_path / "wcvp.sqlite"
    wcvp_snapshot.build_index(
        wcvp_path,
        [
            _wcvp_row("101", "Persicaria odorata", author="(Lour.) Soják"),
            _wcvp_row("102", "Unplaced syn", status="Synonym", accepted="103"),
            _wcvp_row("103", "Accepted target"),
            _wcvp_row("104", "Unplaced hom", author="A."),
            _wcvp_row("105", "Unplaced hom", author="B."),
            _wcvp_row("106", "Dual unplaced", author="A."),
            _wcvp_row("107", "Mixed hom", author="A."),
        ],
        [],
        WcvpMeta.for_release("16", "2026-10-09T00:00:00Z"),
    )
    wcvp_src = WcvpSource(wcvp_path)
    actor = _actor()
    now = datetime(2026, 12, 1, 10, 0, tzinfo=UTC)

    def _ident(name: str, cultivar: str | None = None) -> Any:
        return SimpleNamespace(
            id=uuid7(),
            scientific_name=name,
            cultivar_name=cultivar,
            common_name=None,
            authorship=None,
            updated_at=now,
        )

    id_ok = _ident("Persicaria odorata")
    id_cv = _ident("Persicaria odorata", "Red")
    id_syn = _ident("Unplaced syn")
    id_hom = _ident("Unplaced hom")
    id_miss = _ident("Unplaced miss")
    id_dual = _ident("Dual unplaced")
    id_mixed = _ident("Mixed hom")
    id_linked = _ident("Persicaria odorata")
    id_gbif = _ident("Persicaria odorata")

    rows = [
        (id_ok, 1),
        (id_cv, 1),
        (id_syn, 1),
        (id_hom, 1),
        (id_miss, 1),
        (id_dual, 1),
        (id_mixed, 1),
        (id_linked, 1),
        (id_gbif, 1),
    ]
    existing_wcvp = SimpleNamespace(
        identity_id=id_linked.id,
        external_id="101",
        source_taxon_id="101",
        source_version="16",
        source_checksum=wcvp_src.metadata().checksum,
        source=wcvp_src.metadata().model_dump(mode="json"),
        identity_snapshot={"scientific_name": id_linked.scientific_name},
        taxon={
            "external_id": "101",
            "name": "Persicaria odorata",
            "authorship": "(Lour.) Soják",
            "rank": "Species",
            "status": "Accepted",
            "accepted_id": "101",
            "accepted_name": "Persicaria odorata",
            "powo_id": "urn:lsid:ipni.org:names:101-1",
            "reviewed": "Y",
        },
        identity_updated_at=now,
    )
    gbif_conflict = SimpleNamespace(
        botanical_identity_id=id_gbif.id,
        provider="gbif",
        external_id="999",
        identity_scientific_name=id_gbif.scientific_name,
        scientific_name="Other species",
        canonical_name="Other species",
        accepted_external_id=None,
        accepted_name="Other species",
        authorship=None,
        taxonomic_status="ACCEPTED",
        evidence={"identity_scientific_name": "Persicaria odorata"},
        identity_updated_at=now,
    )

    db = MagicMock(spec=Session)
    db.execute.return_value.all.return_value = rows
    db.scalars.side_effect = [[], [existing_wcvp], [gbif_conflict]]
    with (
        patch.object(recheck, "_excluded_sources", return_value=set()),
        patch.object(recheck, "_disabled_sources", return_value=set()),
    ):
        resp = recheck.preview_recheck(
            db, TaxonomyRecheckPreviewRequest(scope="all"), wfo_src, wcvp_src, actor
        )

    assert resp.counts.total == 9
    # Exactly one bucket per identity (no double counting).
    assert (
        resp.counts.ok
        + resp.counts.refresh
        + resp.counts.link
        + resp.counts.wcvp
        + resp.counts.review
        + resp.counts.excluded
        == resp.counts.total
    )
    wcvp_action_ids = {a.identity_id for a in resp.actions if a.outcome == "wcvp"}
    assert wcvp_action_ids == {id_ok.id, id_cv.id, id_dual.id}
    assert all(a.expected_wfo_version is None for a in resp.actions)

    reviews = {item.identity_id: item.reason_code for item in resp.review_items}
    assert reviews == {
        id_syn.id: "wcvp_synonym_ineligible",
        id_hom.id: "wcvp_homonym_ambiguity",
        id_mixed.id: "homonym_ambiguity",
        id_gbif.id: "existing_gbif_conflict",
    }
    # id_miss (unplaced + Kew no match) and id_linked (unplaced + already linked to Kew) are ok.
    assert resp.counts.ok == 2
    assert resp.counts.wcvp == 3
    assert resp.counts.review == 4

    def preview_one(
        identity: Any, *, old: WcvpSource | None = None, linked: bool = False
    ) -> TaxonomyRecheckPreviewResponse:
        session = MagicMock(spec=Session)
        session.execute.return_value.all.return_value = [(identity, 1)]
        session.scalars.side_effect = [[], [existing_wcvp] if linked else [], []]
        return recheck.preview_recheck(
            session,
            TaxonomyRecheckPreviewRequest(scope="all"),
            wfo_src,
            wcvp_src,
            actor,
            wcvp_v15_source=old,
        )

    for cultivar_name in (None, "Red"):
        wrong = _ident("Persicaria odorata", cultivar_name)
        wrong.authorship = "WrongAuthor"
        mismatch = preview_one(wrong)
        assert not mismatch.actions
        assert [item.reason_code for item in mismatch.review_items] == ["wcvp_review_required"]

    old_path = tmp_path / "v15.sqlite"
    wcvp_snapshot.build_index(
        old_path,
        [_wcvp_row("201", "Persicaria odorata", author="(Lour.) Soják")],
        [],
        WcvpMeta.for_release("15", "2026-10-09T00:00:00Z"),
    )
    conflict = preview_one(id_ok, old=WcvpSource(old_path, "15"))
    assert not conflict.actions
    assert [item.reason_code for item in conflict.review_items] == ["wcvp_version_conflict"]
    source_db = MagicMock(spec=Session)
    source_db.get.return_value = None
    source_db.execute.return_value.all.return_value = [(id_ok, 1)]
    source_db.scalars.side_effect = [[], [], []]
    context = RunContext(
        source_db,
        actor,
        wfo_src,
        wcvp_src,
        settings=get_settings().model_copy(update={"wcvp_snapshot_path": old_path}),
    )
    result = WcvpLocalSource().run(context, id_ok.id)
    assert result.status == "needs_review"
    assert result.reason_code == "wcvp_version_conflict"

    existing_wcvp.identity_snapshot = {"scientific_name": "Another species"}
    stale = preview_one(id_linked, linked=True)
    assert stale.counts.ok == 0
    assert not stale.actions
    assert [item.reason_code for item in stale.review_items] == ["identity_name_changed"]

    # The historical index became available between the signed preview and Apply.
    from florabase.taxonomy.schemas import TaxonomyRecheckApplyRequest

    action = next(a for a in resp.actions if a.identity_id == id_ok.id)
    assert resp.confirmation_token is not None
    id_ok.merged_into_id = None
    source_db.scalar.return_value = id_ok
    source_db.scalars.side_effect = [[], [], []]
    with patch.object(enrichment_service, "confirm_link") as confirm:
        historical = recheck.apply_recheck(
            source_db,
            TaxonomyRecheckApplyRequest(
                confirmation_token=resp.confirmation_token,
                actions=resp.actions,
                outcomes=["wcvp"],
                identity_ids=[id_ok.id],
            ),
            wfo_src,
            wcvp_src,
            actor,
            wcvp_v15_source=WcvpSource(old_path, "15"),
        )
        assert historical.skipped_changed == 1
        assert historical.applied == 0
        confirm.assert_not_called()
        source_db.commit.assert_not_called()

    for key in ("wfo", "wcvp"):
        for disabled, excluded in (({key}, set()), (set(), {(id_ok.id, key)})):
            with (
                patch.object(recheck, "_disabled_sources", return_value=disabled),
                patch.object(recheck, "_excluded_sources", return_value=excluded),
                patch.object(wcvp_src, "synonyms_by_accepted_ids") as preload,
                patch.object(enrichment_service, "confirm_link") as confirm,
            ):
                skipped = recheck.apply_recheck_actions(db, [action], ["wcvp"], wfo_src, wcvp_src)
                assert skipped.skipped_changed == 1
                assert skipped.applied == 0
                preload.assert_not_called()
                confirm.assert_not_called()

    # With WCVP disabled: Kew is never used, and unplaced WFO is counted ok (not review).
    db_disabled = MagicMock(spec=Session)
    db_disabled.execute.return_value.all.return_value = [(id_ok, 1)]
    db_disabled.scalars.side_effect = [[], [], []]
    with (
        patch.object(recheck, "_excluded_sources", return_value=set()),
        patch.object(recheck, "_disabled_sources", return_value={"wcvp"}),
    ):
        resp_wcvp_off = recheck.preview_recheck(
            db_disabled, TaxonomyRecheckPreviewRequest(scope="all"), wfo_src, wcvp_src, actor
        )
    assert resp_wcvp_off.counts.wcvp == 0
    assert resp_wcvp_off.counts.review == 0
    assert resp_wcvp_off.counts.ok == 1

    # With WFO disabled, no WFO or Kew actions are proposed.
    db_wfo_off = MagicMock(spec=Session)
    db_wfo_off.execute.return_value.all.return_value = [(id_ok, 1)]
    db_wfo_off.scalars.side_effect = [[], [], []]
    with (
        patch.object(recheck, "_excluded_sources", return_value=set()),
        patch.object(recheck, "_disabled_sources", return_value={"wfo"}),
    ):
        resp_wfo_off = recheck.preview_recheck(
            db_wfo_off, TaxonomyRecheckPreviewRequest(scope="all"), wfo_src, wcvp_src, actor
        )
    assert resp_wfo_off.counts.wcvp == 0
    assert resp_wfo_off.counts.review == 0
    assert resp_wfo_off.counts.excluded == 1
    assert not resp_wfo_off.actions

    # Even an accepted name must not be linked while WFO is disabled.
    db_accepted_off = MagicMock(spec=Session)
    db_accepted_off.execute.return_value.all.return_value = [(_ident("Ficus target"), 1)]
    db_accepted_off.scalars.side_effect = [[], [], []]
    with (
        patch.object(recheck, "_excluded_sources", return_value=set()),
        patch.object(recheck, "_disabled_sources", return_value={"wfo"}),
    ):
        accepted_off = recheck.preview_recheck(
            db_accepted_off, TaxonomyRecheckPreviewRequest(scope="all"), wfo_src, wcvp_src, actor
        )
    assert accepted_off.counts.excluded == 1
    assert not accepted_off.actions

    # include_unplaced_wfo=True (used by WfoTaxonomySource) reports wfo_status_unplaced even when
    # WCVP is absent or already linked.
    db_wfo_only = MagicMock(spec=Session)
    db_wfo_only.execute.return_value.all.return_value = [(id_ok, 1), (id_linked, 1)]
    db_wfo_only.scalars.side_effect = [[], [existing_wcvp], []]
    with (
        patch.object(recheck, "_excluded_sources", return_value=set()),
        patch.object(recheck, "_disabled_sources", return_value=set()),
    ):
        resp_wfo_only = recheck.preview_recheck(
            db_wfo_only,
            TaxonomyRecheckPreviewRequest(scope="all"),
            wfo_src,
            None,
            actor,
            include_unplaced_wfo=True,
        )
    assert {item.reason_code for item in resp_wfo_only.review_items} == {"wfo_status_unplaced"}
    assert len(resp_wfo_only.review_items) == 2


def test_enrichment_013_inactive_sources_do_not_change_other_links(tmp_path: Path) -> None:
    from florabase.native_range_enrichment import snapshot as wcvp_snapshot
    from florabase.native_range_enrichment.source import DEFAULT_VERSION, SourceMetadata
    from florabase.taxonomy.schemas import TaxonomyEvidence

    wfo_path = tmp_path / "wfo.sqlite"
    taxon_id = "wfo-0000001001"
    build_wfo_index(
        wfo_path,
        [
            {"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"},
            {
                "ID": taxon_id,
                "scientificName": "Ficus carica",
                "authorship": "L.",
                "rank": "species",
            },
        ],
        [
            {"ID": ROOT, "nameID": ROOT, "parentID": CODE},
            {"ID": taxon_id, "nameID": taxon_id, "parentID": ROOT},
        ],
        [],
        WFO_META,
    )
    wfo = WfoSource(wfo_path)
    now = datetime.now(UTC)
    identity = SimpleNamespace(
        id=uuid7(),
        scientific_name="Ficus carica",
        cultivar_name=None,
        common_name=None,
        authorship=None,
        updated_at=now,
    )
    nodes = wfo.hierarchy([taxon_id])
    evidence = TaxonomyEvidence(
        source=wfo.metadata(),
        taxon=nodes[taxon_id],
        classification=[nodes[ROOT], nodes[taxon_id]],
        identity_updated_at=now,
        identity_scientific_name=identity.scientific_name,
        identity_cultivar_name=None,
    ).model_dump(mode="json")
    link = SimpleNamespace(
        identity_id=identity.id,
        external_id=taxon_id,
        version=uuid7(),
        evidence=evidence,
        confirmed_at=now,
        updated_at=now,
    )
    base = dict.fromkeys(wcvp_snapshot.NAMES_FIELDS, "") | {
        "taxon_rank": "Species",
        "reviewed": "Y",
    }
    metadata = SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T14:48:29Z")
    accepted_path = tmp_path / "accepted.sqlite"
    wcvp_snapshot.build_index(
        accepted_path,
        [
            base
            | {
                "plant_name_id": "1001",
                "taxon_name": "Ficus carica",
                "taxon_authors": "L.",
                "taxon_status": "Accepted",
                "accepted_plant_name_id": "1001",
                "powo_id": "powo-1001",
            }
        ],
        [],
        metadata,
    )
    conflict_path = tmp_path / "conflict.sqlite"
    wcvp_snapshot.build_index(
        conflict_path,
        [
            base
            | {
                "plant_name_id": "1001",
                "taxon_name": "Ficus carica",
                "taxon_authors": "L.",
                "taxon_status": "Synonym",
                "accepted_plant_name_id": "1002",
                "powo_id": "powo-1001",
            },
            base
            | {
                "plant_name_id": "1002",
                "taxon_name": "Ficus other",
                "taxon_authors": "L.",
                "taxon_status": "Accepted",
                "accepted_plant_name_id": "1002",
                "powo_id": "powo-1002",
            },
        ],
        [],
        metadata,
    )
    accepted = WcvpSource(accepted_path, DEFAULT_VERSION, require_seal=False)
    conflict = WcvpSource(conflict_path, DEFAULT_VERSION, require_seal=False)

    def preview(
        source: WcvpSource, disabled: set[str], excluded: set[tuple[Any, str]], linked: bool
    ) -> TaxonomyRecheckPreviewResponse:
        db = MagicMock(spec=Session)
        db.execute.return_value.all.return_value = [(identity, 1)]
        db.scalars.side_effect = [[link] if linked else [], [], []]
        with (
            patch.object(recheck, "_excluded_sources", return_value=excluded),
            patch.object(recheck, "_disabled_sources", return_value=disabled),
        ):
            return recheck.preview_recheck(
                db, TaxonomyRecheckPreviewRequest(scope="all"), wfo, source, None
            )

    assert preview(accepted, {"wfo"}, set(), True).counts.wcvp == 1
    assert not preview(accepted, {"wfo"}, set(), False).actions
    for disabled, excluded in (({"wcvp"}, set()), (set(), {(identity.id, "wcvp")})):
        result = preview(conflict, disabled, excluded, False)
        assert result.counts.link == 1
        assert not result.review_items
