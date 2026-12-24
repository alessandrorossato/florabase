"""Unit tests for ENRICHMENT-008: reason codes, name diagnosis, WCVP staleness, and hooks."""

from __future__ import annotations

import ast
import asyncio
import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import BackgroundTasks, HTTPException

from florabase.botanical_matching.schemas import CandidateEvidence
from florabase.core.config import CookieMode, Environment, ReferencesSetupMode, Settings
from florabase.enrichment_sources import api as enrichment_api
from florabase.enrichment_sources import diagnostics as enrichment_diagnostics
from florabase.enrichment_sources import service as enrichment_service
from florabase.enrichment_sources.diagnostics import (
    build_identity_diagnostics,
    diagnose_botanical_name,
)
from florabase.enrichment_sources.reasons import KNOWN_REASON_CODES, normalize_reason_code
from florabase.enrichment_sources.registry import RunContext
from florabase.enrichment_sources.state import SourceResult
from florabase.external_botany import service as external_botany_service
from florabase.native_range_enrichment.service import is_identity_snapshot_stale
from florabase.reference_setup.runner import ReferenceSetupCoordinator
from florabase.reference_setup.worker import ProvisionOutcome

REPO_ROOT = Path(__file__).resolve().parents[2]
ENRICHMENT_DIR = REPO_ROOT / "backend" / "src" / "florabase" / "enrichment_sources"
FRONTEND_EN_CATALOG = (
    REPO_ROOT / "frontend" / "src" / "i18n" / "locales" / "en" / "enrichmentSources.json"
)


def _extract_source_result_reason_codes() -> set[str]:
    """Collect every literal reason_code passed to SourceResult / OnlineSourceUnavailableError."""
    found: set[str] = set()
    for path in sorted(ENRICHMENT_DIR.glob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            func_name = (
                node.func.id
                if isinstance(node.func, ast.Name)
                else node.func.attr
                if isinstance(node.func, ast.Attribute)
                else ""
            )
            if func_name == "SourceResult":
                if (
                    len(node.args) >= 2
                    and isinstance(node.args[1], ast.Constant)
                    and isinstance(node.args[1].value, str)
                ):
                    found.add(node.args[1].value)
                for kw in node.keywords:
                    if (
                        kw.arg == "reason_code"
                        and isinstance(kw.value, ast.Constant)
                        and isinstance(kw.value.value, str)
                    ):
                        found.add(kw.value.value)
            elif (
                func_name == "OnlineSourceUnavailableError"
                and node.args
                and isinstance(node.args[0], ast.Constant)
                and isinstance(node.args[0].value, str)
            ):
                found.add(node.args[0].value)
    return found


def test_every_emitted_reason_code_is_registered_and_translated() -> None:
    emitted = _extract_source_result_reason_codes()
    missing_from_registry = emitted - KNOWN_REASON_CODES
    assert not missing_from_registry, f"Unregistered reason codes: {sorted(missing_from_registry)}"

    if FRONTEND_EN_CATALOG.exists():
        catalog = json.loads(FRONTEND_EN_CATALOG.read_text(encoding="utf-8"))
        missing_i18n = [
            code
            for code in sorted(KNOWN_REASON_CODES)
            if not isinstance(catalog.get(f"reason.{code}"), str)
            or not catalog[f"reason.{code}"].strip()
        ]
        assert not missing_i18n, f"Missing frontend i18n keys for reason codes: {missing_i18n}"


def test_normalize_reason_code_maps_dynamic_wcvp_status() -> None:
    assert normalize_reason_code(None) is None
    assert normalize_reason_code("no_match_found") == "no_match_found"
    assert normalize_reason_code("wcvp_status_artificial_hybrid") == "wcvp_status_ineligible"
    assert normalize_reason_code("wcvp_status_unplaced") == "wcvp_status_ineligible"


def test_name_diagnosis_abelmoschus_inline_author_and_cultivar() -> None:
    diagnosis = diagnose_botanical_name("Abelmoschus esculentus L. 'Okra Burgundy'")
    assert diagnosis.canonical_stem == "Abelmoschus esculentus"
    assert diagnosis.extracted_authorship == "L."
    assert diagnosis.extracted_cultivar == "Okra Burgundy"
    assert diagnosis.cultivar_stripped is True
    assert "inline_cultivar" in diagnosis.issues
    assert "inline_authorship" in diagnosis.issues
    assert diagnosis.suggestion is not None
    assert diagnosis.suggestion.scientific_name == "Abelmoschus esculentus"
    assert diagnosis.suggestion.authorship == "L."
    assert diagnosis.suggestion.cultivar_name == "Okra Burgundy"


def test_name_diagnosis_handles_whitespace_hybrid_rank_and_fuzzy_candidate() -> None:
    ws = diagnose_botanical_name("  Salvia\u00a0  officinalis  ")
    assert "extra_whitespace" in ws.issues
    assert ws.suggestion is not None
    assert ws.suggestion.scientific_name == "Salvia officinalis"

    hybrid = diagnose_botanical_name("Mentha x piperita")
    assert "hybrid_notation" in hybrid.issues
    assert hybrid.suggestion is not None
    assert hybrid.suggestion.scientific_name == "Mentha \u00d7 piperita"

    rank = diagnose_botanical_name("Brassica oleracea ssp. capitata")
    assert "rank_notation" in rank.issues
    assert rank.suggestion is not None
    assert rank.suggestion.scientific_name == "Brassica oleracea subsp. capitata"

    clean = diagnose_botanical_name("Abelmoschus esculentus", authorship="L.", cultivar_name="Okra")
    assert clean.issues == []
    assert clean.suggestion is None

    fuzzy_candidate = CandidateEvidence(
        provider="wfo",
        external_id="wfo-00001",
        scientific_name="Abelmoschus esculentus",
        authorship="(L.) Moench",
        rank="species",
        taxonomic_status="accepted",
        accepted_external_id="wfo-00001",
        accepted_scientific_name="Abelmoschus esculentus",
        provider_eligible=True,
        match_basis="fuzzy_genus_fallback",
        authorship_relation="not_provided",
        similarity_score=0.95,
    )
    typo = diagnose_botanical_name("Abelmoschus esculentuss", wfo_candidates=[fuzzy_candidate])
    assert typo.issues == ["close_match_suggestion"]
    assert typo.suggestion is not None
    assert typo.suggestion.scientific_name == "Abelmoschus esculentus"
    assert typo.suggestion.authorship == "(L.) Moench"


def test_wcvp_identity_snapshot_staleness_ignores_updated_at_and_common_name() -> None:
    now = datetime.now(UTC)
    identity = cast(
        Any,
        SimpleNamespace(
            scientific_name="Abelmoschus esculentus",
            cultivar_name="Okra Burgundy",
            common_name="Okra",
            updated_at=now,
        ),
    )
    legacy_snapshot = {
        "scientific_name": "Abelmoschus esculentus",
        "cultivar_name": "Okra Burgundy",
        "common_name": None,
        "updated_at": (now - timedelta(days=3)).isoformat(),
    }
    assert is_identity_snapshot_stale(legacy_snapshot, identity) is False

    # Case/whitespace-only difference is not stale
    assert (
        is_identity_snapshot_stale(
            {"scientific_name": "  abelmoschus  esculentus ", "cultivar_name": "okra burgundy"},
            identity,
        )
        is False
    )

    # Scientific name or cultivar change IS stale
    assert (
        is_identity_snapshot_stale(
            {"scientific_name": "Abelmoschus moschatus", "cultivar_name": "Okra Burgundy"},
            identity,
        )
        is True
    )
    assert (
        is_identity_snapshot_stale(
            {"scientific_name": "Abelmoschus esculentus", "cultivar_name": "Clemson Spineless"},
            identity,
        )
        is True
    )
    assert is_identity_snapshot_stale({}, identity) is True
    assert is_identity_snapshot_stale(None, identity) is True


def test_reference_setup_coordinator_notifies_on_both_wfo_and_wcvp_ready(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = Settings.model_validate(
        {
            "environment": Environment.TEST,
            "database_url": "postgresql+psycopg://unused",
            "canonical_origin": "https://flora.example",
            "cookie_mode": CookieMode.SECURE,
            "references_setup": ReferencesSetupMode.AUTO,
            "references_state_dir": str(tmp_path),
        }
    )
    ready_keys: list[str] = []
    ready_set: set[str] = set()

    async def fake_worker(key: str, _state_dir: Path, _max_seconds: float) -> ProvisionOutcome:
        ready_set.add(key)
        return ProvisionOutcome(status="ready")

    monkeypatch.setattr(
        "florabase.reference_setup.runner.is_index_ready",
        lambda key, _path, **_kw: key in ready_set,
    )

    async def run() -> None:
        coordinator = ReferenceSetupCoordinator(
            settings,
            worker_runner=cast(Any, fake_worker),
            on_index_ready=lambda key: ready_keys.append(key),
        )
        coordinator.start()
        assert coordinator._task is not None
        await coordinator._task
        await coordinator.stop()

    asyncio.run(run())
    assert ready_keys == ["wfo", "wcvp_v16"]


def test_build_identity_diagnostics_and_api_endpoints(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ident_id = uuid7()
    identity = SimpleNamespace(
        id=ident_id,
        scientific_name="Abelmoschus esculentus cv. Okra Burgundy",
        authorship=None,
        cultivar_name=None,
        merged_into_id=None,
    )
    wfo_link = SimpleNamespace(
        external_id="wfo-0000008001",
        evidence={"taxon": {"scientific_name": "Abelmoschus esculentus"}},
    )
    states = [
        SimpleNamespace(
            source_key="wfo",
            status="needs_review",
            reason_code="inline_cultivar_syntax",
            reason="Cultivar in name",
            checked_at=datetime.now(UTC),
            excluded=False,
            details=None,
        ),
        SimpleNamespace(
            source_key="wikidata",
            status="linked",
            reason_code=None,
            reason=None,
            checked_at=datetime.now(UTC),
            excluded=False,
            details={"qid": "Q80531"},
        ),
    ]
    database = MagicMock()
    database.get.side_effect = lambda model, key: (
        identity
        if model.__name__ == "BotanicalIdentity"
        else wfo_link
        if model.__name__ == "WfoLink"
        else None
    )
    database.scalars.return_value = states

    cand = CandidateEvidence(
        provider="wfo",
        external_id="wfo-0000008001",
        scientific_name="Abelmoschus esculentus",
        authorship="L.",
        rank="species",
        taxonomic_status="accepted",
        accepted_external_id="wfo-0000008001",
        accepted_scientific_name="Abelmoschus esculentus",
        provider_eligible=True,
        match_basis="inline_cultivar_stripped",
        authorship_relation="not_provided",
    )
    fake_report = SimpleNamespace(
        results=[
            SimpleNamespace(
                wfo=SimpleNamespace(candidates=[cand]),
                wcvp_v16=SimpleNamespace(candidates=[cand]),
            )
        ]
    )
    monkeypatch.setattr(
        enrichment_diagnostics, "match_collection_identities", lambda *_a, **_k: fake_report
    )
    monkeypatch.setattr(
        external_botany_service,
        "get_link",
        lambda *_a, **_k: SimpleNamespace(
            external_id="3152707",
            identity_scientific_name=identity.scientific_name,
            canonical_name=None,
        ),
    )
    monkeypatch.setattr(enrichment_diagnostics, "disabled_keys", lambda _db: set())

    wfo = MagicMock()
    wcvp = MagicMock()
    actor = cast(Any, SimpleNamespace(user_id=uuid7(), owner=True))
    ctx = RunContext(database, actor, wfo, wcvp)
    result = build_identity_diagnostics(ctx, ident_id)
    assert result.identity_id == ident_id
    assert result.name_diagnosis.extracted_cultivar == "Okra Burgundy"
    by_key = {item.key: item for item in result.sources}
    assert by_key["wfo"].matcher_input == "Abelmoschus esculentus"
    assert by_key["wcvp"].matcher_input == "Abelmoschus esculentus"
    assert by_key["wikidata"].matcher_input == "P7715=wfo-0000008001"
    assert by_key["wikipedia"].matcher_input == "Q80531"
    assert len(by_key["wfo"].top_candidates) == 1

    # API endpoint delegates to build_identity_diagnostics and enforces owner + 404
    monkeypatch.setattr(
        enrichment_diagnostics, "build_identity_diagnostics", lambda *_a, **_k: result
    )
    assert enrichment_api.identity_diagnostics(ident_id, actor, database, wfo, wcvp) == result

    monkeypatch.setattr(
        enrichment_diagnostics,
        "build_identity_diagnostics",
        MagicMock(side_effect=enrichment_service.SourceNotFoundError("missing")),
    )
    with pytest.raises(HTTPException) as exc:
        enrichment_api.identity_diagnostics(ident_id, actor, database, wfo, wcvp)
    assert exc.value.status_code == 404


def test_retry_identity_source_and_dataset_rerun_unit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ident_id = uuid7()
    identity = SimpleNamespace(id=ident_id, merged_into_id=None)
    actor = cast(Any, SimpleNamespace(user_id=uuid7(), owner=True))
    database = MagicMock()
    wfo = MagicMock()
    wcvp = MagicMock()
    ctx = RunContext(database, actor, wfo, wcvp)

    # Unknown source -> SourceNotFoundError
    with pytest.raises(enrichment_service.SourceNotFoundError):
        enrichment_service.retry_identity_source(ctx, ident_id, "unknown")

    # Disabled source -> SourceRetryBlockedError
    database.get.side_effect = lambda model, _key: (
        identity if model.__name__ == "BotanicalIdentity" else None
    )
    monkeypatch.setattr(enrichment_service, "disabled_keys", lambda _db: {"wfo"})
    with pytest.raises(enrichment_service.SourceRetryBlockedError) as blocked:
        enrichment_service.retry_identity_source(ctx, ident_id, "wfo")
    assert blocked.value.code == "enrichment_source_disabled"

    # Excluded source -> SourceRetryBlockedError
    monkeypatch.setattr(enrichment_service, "disabled_keys", lambda _db: set())
    database.get.side_effect = lambda model, _key: (
        identity if model.__name__ == "BotanicalIdentity" else SimpleNamespace(excluded=True)
    )
    with pytest.raises(enrichment_service.SourceRetryBlockedError) as excl:
        enrichment_service.retry_identity_source(ctx, ident_id, "wfo")
    assert excl.value.code == "enrichment_source_excluded"

    # Successful WFO retry cascades WCVP + online
    database.get.side_effect = lambda model, _key: (
        identity if model.__name__ == "BotanicalIdentity" else None
    )
    ran: list[tuple[tuple[str, ...], tuple[str, ...] | None]] = []

    def fake_run(
        _ctx: Any, _id: Any, *, kinds: Any, only_keys: Any = None
    ) -> dict[str, SourceResult]:
        ran.append((kinds, only_keys))
        return {k: SourceResult("linked") for k in (only_keys or ("wfo",))}

    monkeypatch.setattr(enrichment_service, "run_sources", fake_run)
    monkeypatch.setattr(enrichment_service, "schedule_online_sources", lambda *_a, **_k: True)
    fake_resp = MagicMock()
    monkeypatch.setattr(enrichment_service, "identity_sources", lambda *_a, **_k: fake_resp)

    res = enrichment_service.retry_identity_source(
        ctx, ident_id, "wfo", background_tasks=BackgroundTasks()
    )
    assert res is fake_resp
    assert ran == [(("local",), ("wfo",)), (("local",), ("wcvp",))]

    # Online retry when online switch is off records online_disabled
    recorded: list[tuple[str, SourceResult]] = []
    monkeypatch.setattr(enrichment_service, "online_enrichment_enabled", lambda _db: False)
    monkeypatch.setattr(
        enrichment_service,
        "record_state",
        lambda _db, _id, key, result: recorded.append((key, result)),
    )
    enrichment_service.retry_identity_source(
        ctx, ident_id, "gbif", background_tasks=BackgroundTasks()
    )
    assert recorded == [("gbif", SourceResult("unavailable", "online_disabled"))]

    # API retry endpoint maps blocked -> 409 and missing -> 404
    monkeypatch.setattr(
        enrichment_service,
        "retry_identity_source",
        MagicMock(
            side_effect=enrichment_service.SourceRetryBlockedError(
                "enrichment_source_disabled", "disabled"
            )
        ),
    )
    with pytest.raises(HTTPException) as exc409:
        enrichment_api.retry_source(
            ident_id,
            "wfo",
            actor,
            database,
            wfo,
            wcvp,
            BackgroundTasks(),
            cast(Any, None),
            None,
            enrichment_service.default_background_session,
            0.0,
        )
    assert exc409.value.status_code == 409

    # Dataset-ready auto re-run processes unavailable rows and schedules on worker
    assert (
        enrichment_service.rerun_unavailable_for_dataset(
            "unknown", enrichment_service.default_background_session, wfo, wcvp
        )
        == 0
    )
    assert (
        enrichment_service.schedule_unavailable_dataset_rerun(
            "unknown", enrichment_service.default_background_session, wfo, wcvp
        )
        is None
    )

    bg_db = MagicMock()
    bg_db.scalars.return_value = [ident_id]

    @contextmanager
    def fake_session_factory() -> Iterator[Any]:
        yield bg_db

    ran.clear()
    submitted_online: list[tuple[Any, Any, tuple[str, ...]]] = []
    monkeypatch.setattr(
        enrichment_service, "runnable_online_source_keys", lambda _db, _id: ["gbif", "wikidata"]
    )
    monkeypatch.setattr(enrichment_service, "mark_sources_scheduled", lambda *_a, **_k: None)
    monkeypatch.setattr(
        enrichment_service,
        "submit_online_sources_background",
        lambda iid, act, *_a, scheduled_keys=(), **_k: submitted_online.append(
            (iid, act, scheduled_keys)
        ),
    )
    processed = enrichment_service.rerun_unavailable_for_dataset(
        "wfo", fake_session_factory, wfo, wcvp
    )
    assert processed == 1
    assert ran == [(("local",), ("wfo",)), (("local",), ("wcvp",))]
    assert submitted_online == [(ident_id, None, ("gbif", "wikidata"))]
