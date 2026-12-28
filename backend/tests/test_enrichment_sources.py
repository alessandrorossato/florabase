"""Unit tests for the enrichment source registry, orchestrator and API (ENRICHMENT-005)."""

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import BackgroundTasks, HTTPException

from florabase.botanical_profiles.enrichment import ProfileEnrichmentConflictError
from florabase.enrichment_sources import api, registry, service
from florabase.enrichment_sources.registry import RunContext, WcvpLocalSource, WfoTaxonomySource
from florabase.enrichment_sources.schemas import (
    IdentitySourceWrite,
    SourceSetting,
    SourceSettingWrite,
)
from florabase.enrichment_sources.state import SourceResult, disabled_keys
from florabase.native_range_enrichment import kew_data
from florabase.native_range_enrichment import service as range_service
from florabase.native_range_enrichment.service import EnrichmentConflictError
from florabase.native_range_enrichment.source import SourcePreparingError as WcvpPreparing
from florabase.native_range_enrichment.source import SourceUnavailableError as WcvpUnavailable
from florabase.taxonomy.schemas import (
    RecheckActionItem,
    RecheckApplyEntry,
    RecheckCounts,
    RecheckReviewItem,
    TaxonomyRecheckApplyResponse,
    TaxonomyRecheckPreviewResponse,
)
from florabase.taxonomy.source import SourcePreparingError as WfoPreparing
from florabase.taxonomy.source import SourceUnavailableError as WfoUnavailable

IDENTITY = uuid7()


def _context(database: Any = None, wfo: Any = None, wcvp: Any = None) -> RunContext:
    actor = cast(Any, SimpleNamespace(user_id=uuid7(), owner=True))
    return RunContext(database or MagicMock(), actor, wfo or MagicMock(), wcvp or MagicMock())


def _preview(
    actions: list[str] | None = None, review: str | None = None
) -> TaxonomyRecheckPreviewResponse:
    return TaxonomyRecheckPreviewResponse(
        scope="represented",
        source_available=True,
        counts=RecheckCounts(),
        confirmation_token="token",
        actions=[
            RecheckActionItem(
                identity_id=IDENTITY,
                outcome=cast(Any, outcome),
                identity_updated_at=datetime.now(UTC),
            )
            for outcome in actions or []
        ],
        review_items=(
            [
                RecheckReviewItem(
                    identity_id=IDENTITY,
                    display_label="Acer",
                    scientific_name="Acer",
                    reason_code=review,
                    reason_sentence="Plain reason.",
                )
            ]
            if review
            else []
        ),
    )


def _applied(status: str = "applied") -> TaxonomyRecheckApplyResponse:
    return TaxonomyRecheckApplyResponse(
        results=[
            RecheckApplyEntry(
                identity_id=IDENTITY, outcome="link", status=cast(Any, status), message="m"
            )
        ]
    )


@pytest.mark.parametrize(
    ("source", "error", "expected"),
    [
        (WfoTaxonomySource(), WfoPreparing("x"), "preparing"),
        (WfoTaxonomySource(), WfoUnavailable("x"), "dataset_missing"),
        (WfoTaxonomySource(), None, "ready"),
        (WcvpLocalSource(), WcvpPreparing("x"), "preparing"),
        (WcvpLocalSource(), WcvpUnavailable("x"), "dataset_missing"),
        (WcvpLocalSource(), None, "ready"),
    ],
)
def test_availability(source: Any, error: Exception | None, expected: str) -> None:
    reference = MagicMock()
    reference.metadata.side_effect = error
    assert source.availability(_context(wfo=reference, wcvp=reference)) == expected


def test_wfo_source_outcomes(monkeypatch: pytest.MonkeyPatch) -> None:
    source = WfoTaxonomySource()
    database = MagicMock()
    database.get.return_value = None
    previews = iter(
        [
            _preview(["link"]),
            _preview(["link"]),
            _preview(review="homonym_ambiguity"),
            _preview(review="no_match_found"),
            _preview(review="wfo_status_unplaced"),
            _preview(review="wfo_status_unplaced"),
            _preview(),
            _preview(),
        ]
    )
    applies = iter([_applied(), _applied("failed")])
    monkeypatch.setattr(registry, "preview_recheck", lambda *_a, **_k: next(previews))
    monkeypatch.setattr(registry, "apply_recheck", lambda *_a, **_k: next(applies))
    context = _context(database)
    assert source.run(context, IDENTITY) == SourceResult("linked")
    assert source.run(context, IDENTITY) == SourceResult("failed", "apply_failed", "m")
    assert source.run(context, IDENTITY) == SourceResult(
        "needs_review", "homonym_ambiguity", "Plain reason."
    )
    assert source.run(context, IDENTITY).status == "not_found"
    # Unplaced without an existing WFO link is not_found, not needs_review.
    assert source.run(context, IDENTITY) == SourceResult(
        "not_found", "wfo_status_unplaced", "Plain reason."
    )
    # Existing WFO link that became unplaced stays in needs_review.
    database.get.return_value = object()
    assert source.run(context, IDENTITY) == SourceResult(
        "needs_review", "wfo_status_unplaced", "Plain reason."
    )
    assert source.run(context, IDENTITY) == SourceResult("linked")
    database.get.return_value = None
    assert source.run(context, IDENTITY) == SourceResult("not_found", "no_match_found")


def test_wcvp_source_outcomes(monkeypatch: pytest.MonkeyPatch) -> None:
    source = WcvpLocalSource()
    database = MagicMock()
    links: dict[str, object | None] = {
        "WfoLink": None,
        "WcvpLink": None,
        "EnrichmentSourceState": None,
        "ApplicationSettings": None,
        "BotanicalIdentity": SimpleNamespace(scientific_name="Acer example", cultivar_name=None),
    }
    database.get.side_effect = lambda model, _id, **_k: links[model.__name__]
    context = _context(database)
    monkeypatch.setattr(range_service, "range_gap", lambda *_a: None)
    monkeypatch.setattr(kew_data, "sync_wcvp_kew_data", lambda *_a, **_k: True)
    profile: list[object] = []
    monkeypatch.setattr(
        registry,
        "apply_wcvp_origin_distribution_if_empty",
        lambda *_a, **_k: profile.append(True),
    )

    # An excluded or disabled WFO prevents fallback without a link.
    links["EnrichmentSourceState"] = SimpleNamespace(excluded=True)
    assert source.run(context, IDENTITY) == SourceResult("not_found", "taxonomy_link_missing")
    links["EnrichmentSourceState"] = None
    links["ApplicationSettings"] = SimpleNamespace(disabled_enrichment_sources=["wfo"])
    assert source.run(context, IDENTITY) == SourceResult("not_found", "taxonomy_link_missing")
    links["ApplicationSettings"] = None

    # No WFO link, WFO dataset unavailable -> taxonomy_link_missing.
    unavailable_preview = TaxonomyRecheckPreviewResponse(
        scope="represented", source_available=False, counts=RecheckCounts()
    )
    monkeypatch.setattr(registry, "preview_recheck", lambda *_a, **_k: unavailable_preview)
    assert source.run(context, IDENTITY) == SourceResult("not_found", "taxonomy_link_missing")

    # No WFO link, WFO is unplaced and Kew accepts -> links directly without WFO.
    monkeypatch.setattr(registry, "preview_recheck", lambda *_a, **_k: _preview(["wcvp"]))
    monkeypatch.setattr(registry, "apply_recheck", lambda *_a, **_k: _applied())
    assert source.run(context, IDENTITY) == SourceResult("linked")
    assert profile == [True]
    profile.clear()

    # No WFO link, WFO unplaced + GBIF conflict -> needs_review with existing_gbif_conflict.
    monkeypatch.setattr(
        registry, "preview_recheck", lambda *_a, **_k: _preview(review="existing_gbif_conflict")
    )
    assert source.run(context, IDENTITY) == SourceResult(
        "needs_review", "existing_gbif_conflict", "Plain reason."
    )

    # A manual WcvpLink works without a WfoLink.
    links["WcvpLink"] = SimpleNamespace(identity_snapshot={"scientific_name": "Acer example"})
    filled_manual: list[object] = []
    monkeypatch.setattr(registry, "_fill_native_range", lambda *_a: filled_manual.append(True))
    assert source.run(context, IDENTITY) == SourceResult("linked")
    assert filled_manual == [True]
    # A renamed identity requires review before any existing range or Kew data is changed.
    links["BotanicalIdentity"].scientific_name = "Acer changed"
    assert source.run(context, IDENTITY).status == "needs_review"
    assert filled_manual == [True]
    links["WcvpLink"] = None
    profile.clear()

    links["WfoLink"] = object()

    previews = iter(
        [
            _preview(),
            _preview(review="wfo_status_changed"),
            _preview(["refresh"]),
            _preview(review="cross_source_status_divergence"),
            _preview(review="wcvp_homonym_ambiguity"),
            _preview(["wcvp"]),
        ]
    )
    applies = iter([_applied("failed"), _applied()])
    monkeypatch.setattr(registry, "preview_recheck", lambda *_a, **_k: next(previews))
    monkeypatch.setattr(registry, "apply_recheck", lambda *_a, **_k: next(applies))
    assert source.run(context, IDENTITY) == SourceResult("not_found", "wcvp_no_match")
    # A WFO link waiting for review or refresh is not reported as a WCVP result.
    assert source.run(context, IDENTITY) == SourceResult("not_found", "taxonomy_link_missing")
    assert source.run(context, IDENTITY) == SourceResult("not_found", "taxonomy_link_missing")
    # WFO and WCVP disagree: a doubtful case stays in review with its plain reason.
    assert source.run(context, IDENTITY) == SourceResult(
        "needs_review", "cross_source_status_divergence", "Plain reason."
    )
    assert source.run(context, IDENTITY).status == "needs_review"
    assert source.run(context, IDENTITY).status == "failed"
    monkeypatch.setattr(registry, "preview_recheck", lambda *_a, **_k: _preview(["wcvp"]))
    assert source.run(context, IDENTITY) == SourceResult("linked")
    assert profile == [True]

    # Existing link: fill an empty native range, then the profile; a conflict asks for review.
    links["BotanicalIdentity"].scientific_name = "Acer example"
    links["WcvpLink"] = SimpleNamespace(identity_snapshot={"scientific_name": "Acer example"})
    filled: list[object] = []
    monkeypatch.setattr(registry, "_fill_native_range", lambda *_a: filled.append(True))
    assert source.run(context, IDENTITY) == SourceResult("linked")
    assert filled == [True]

    def conflict(*_args: object) -> None:
        raise EnrichmentConflictError("Proposal is stale")

    monkeypatch.setattr(registry, "_fill_native_range", conflict)
    assert source.run(context, IDENTITY) == SourceResult(
        "needs_review", "native_range_review", "Proposal is stale"
    )

    def profile_conflict(*_args: object, **_kwargs: object) -> None:
        raise ProfileEnrichmentConflictError("changed")

    monkeypatch.setattr(registry, "_fill_native_range", lambda *_a: None)
    monkeypatch.setattr(registry, "apply_wcvp_origin_distribution_if_empty", profile_conflict)
    assert source.run(context, IDENTITY) == SourceResult("linked")

    # A link whose range could not be placed says so instead of a bare "linked".
    monkeypatch.setattr(range_service, "range_gap", lambda *_a: ("native_range_unplaced", "Korea"))
    assert source.run(context, IDENTITY) == SourceResult("linked", "native_range_unplaced", "Korea")


def test_fill_native_range(monkeypatch: pytest.MonkeyPatch) -> None:
    database = MagicMock()
    applied: list[list[object]] = []
    monkeypatch.setattr(range_service, "current_ids", lambda *_a: [uuid7()])
    monkeypatch.setattr(range_service, "can_extend", lambda *_a: False)
    registry._fill_native_range(database, IDENTITY, MagicMock())
    database.commit.assert_not_called()

    place = uuid7()
    proposal = SimpleNamespace(
        id=uuid7(),
        choices=[
            SimpleNamespace(change="ADD", place_id=place),
            SimpleNamespace(change="KEEP", place_id=uuid7()),
        ],
    )
    monkeypatch.setattr(range_service, "current_ids", lambda *_a: [])
    monkeypatch.setattr(range_service, "propose", lambda *_a: SimpleNamespace(choices=[]))
    registry._fill_native_range(database, IDENTITY, MagicMock())
    database.rollback.assert_called_once()  # nothing to add: no proposal row is kept
    database.commit.assert_not_called()
    monkeypatch.setattr(range_service, "propose", lambda *_a: proposal)
    monkeypatch.setattr(
        range_service,
        "apply",
        lambda _db, _id, _proposal, write: applied.append(write.selected_place_ids),
    )
    registry._fill_native_range(database, IDENTITY, MagicMock())
    assert applied == [[place]]


class _Source:
    def __init__(self, key: str, availability: str, result: SourceResult | Exception) -> None:
        self.key = key
        self.kind = "local"
        self.fills = ("taxonomy",)
        self._availability = availability
        self._result = result
        self.calls = 0

    def availability(self, _context: RunContext) -> str:
        return self._availability

    def run(self, _context: RunContext, _identity_id: object) -> SourceResult:
        self.calls += 1
        if isinstance(self._result, Exception):
            raise self._result
        return self._result


def test_run_sources_order_switches_exclusions_and_failures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sources = [
        _Source("one", "ready", SourceResult("linked")),
        _Source("two", "ready", RuntimeError("boom")),
        _Source("off", "ready", SourceResult("linked")),
        _Source("skip", "ready", SourceResult("linked")),
        _Source("later", "dataset_missing", SourceResult("linked")),
    ]
    monkeypatch.setattr(service, "SOURCES", tuple(sources))
    monkeypatch.setattr("florabase.enrichment_sources.service.disabled_keys", lambda _db: {"off"})
    recorded: list[tuple[str, SourceResult]] = []
    monkeypatch.setattr(
        service, "record_state", lambda _db, _id, key, result: recorded.append((key, result))
    )
    database = MagicMock()
    database.scalars.return_value = ["skip"]
    refreshed: list[object] = []

    def refresh(*_args: object, identity_ids: list[object]) -> int:
        refreshed.extend(identity_ids)
        raise RuntimeError("refresh failed")

    monkeypatch.setattr(service, "auto_refresh_safe_links", refresh)
    service.run_sources(_context(database), IDENTITY)
    assert refreshed == [IDENTITY]
    assert recorded == [
        ("one", SourceResult("linked")),
        ("two", SourceResult("failed", "source_failed")),
        ("later", SourceResult("unavailable", "dataset_missing")),
    ]
    assert [source.calls for source in sources] == [1, 1, 0, 0, 0]
    assert database.rollback.call_count == 2  # the failing source and the failing refresh


def test_switch_and_exclusion_validate_keys() -> None:
    database = MagicMock()
    database.get.return_value = SimpleNamespace(disabled_enrichment_sources=["wcvp"])
    service.set_source_enabled(database, "wcvp", True)
    service.set_source_enabled(database, "wfo", False)
    service.set_excluded(database, IDENTITY, "wcvp", True)
    assert database.execute.call_count == 5  # two row locks, two upserts, one exclusion
    with pytest.raises(service.SourceNotFoundError):
        service.set_source_enabled(database, "nope", True)
    with pytest.raises(service.SourceNotFoundError):
        service.set_excluded(database, IDENTITY, "nope", True)
    database.get.return_value = None
    assert disabled_keys(database) == set()


def test_identity_sources_view(monkeypatch: pytest.MonkeyPatch) -> None:
    database = MagicMock()
    database.get.return_value = None
    with pytest.raises(service.SourceNotFoundError):
        service.identity_sources(_context(database), IDENTITY)

    identity = SimpleNamespace(merged_into_id=None, cultivar_name="Red")
    database.get.side_effect = lambda model, _pk, **_k: (
        identity if model.__name__ == "BotanicalIdentity" else None
    )
    monkeypatch.setattr("florabase.enrichment_sources.service.disabled_keys", lambda _db: set())
    reference = MagicMock()
    checked = datetime.now(UTC)
    database.scalars.return_value = [
        SimpleNamespace(
            source_key="wfo",
            excluded=False,
            status="needs_review",
            reason_code="homonym_ambiguity",
            reason="Two names.",
            checked_at=checked,
        )
    ]
    view = service.identity_sources(_context(database, reference, reference), IDENTITY)
    assert view.species_level is True
    by_key = {item.key: item for item in view.sources}
    assert by_key["wfo"].status == "needs_review"
    assert by_key["wfo"].checked_at == checked
    assert by_key["wcvp"].status is None
    assert by_key["wcvp"].fills == ["native_range", "profile"]


def test_identity_sources_rereads_an_unplaced_range(monkeypatch: pytest.MonkeyPatch) -> None:
    identity = SimpleNamespace(merged_into_id=None, cultivar_name=None)
    database = MagicMock()
    database.get.side_effect = lambda model, _pk, **_k: (
        identity if model.__name__ == "BotanicalIdentity" else None
    )
    monkeypatch.setattr("florabase.enrichment_sources.service.disabled_keys", lambda _db: set())
    database.scalars.return_value = [
        SimpleNamespace(
            source_key="wcvp",
            excluded=False,
            status="linked",
            reason_code="native_range_unplaced",
            reason="Ireland",
            checked_at=datetime.now(UTC),
        )
    ]

    def wcvp_state() -> tuple[str | None, str | None]:
        view = service.identity_sources(_context(database, MagicMock(), MagicMock()), IDENTITY)
        item = next(item for item in view.sources if item.key == "wcvp")
        return item.reason_code, item.reason

    gap: Any = ("native_range_unplaced", "Korea")
    monkeypatch.setattr(service, "range_gap", lambda *_a: gap)
    assert wcvp_state() == ("native_range_unplaced", "Korea")
    gap = None  # the owner recorded the missing country
    assert wcvp_state() == (None, None)

    def unavailable(*_args: object) -> None:
        raise WcvpUnavailable("missing")

    monkeypatch.setattr(service, "range_gap", unavailable)
    assert wcvp_state() == ("native_range_unplaced", "Ireland")


def test_range_accepted_is_worked_out_again(monkeypatch: pytest.MonkeyPatch) -> None:
    context = _context(MagicMock(), MagicMock(), MagicMock())
    answers: list[bool | Exception] = [True, False, WcvpUnavailable("missing")]

    def answer(*_args: object) -> bool:
        value = answers.pop(0)
        if isinstance(value, Exception):
            raise value
        return value

    monkeypatch.setattr(service, "empty_on_purpose", answer)
    decided = cast(Any, SimpleNamespace(details={"accepted_areas": {"UKR": {}}}))
    assert service._range_accepted(context, IDENTITY, decided) is True
    # A stored decision is not enough on its own.
    assert service._range_accepted(context, IDENTITY, decided) is False
    assert service._range_accepted(context, IDENTITY, decided) is False
    assert answers == []
    assert service._range_accepted(context, IDENTITY, None) is False


def test_api_handlers(monkeypatch: pytest.MonkeyPatch) -> None:
    actor = cast(Any, SimpleNamespace(owner=True))
    database, wfo, wcvp, settings = MagicMock(), MagicMock(), MagicMock(), MagicMock()
    view = cast(Any, object())
    calls: list[str] = []
    monkeypatch.setattr(service, "source_settings", lambda _c: [])
    monkeypatch.setattr(service, "set_source_enabled", lambda *_a: calls.append("switch"))
    monkeypatch.setattr(service, "identity_sources", lambda *_a, **_k: view)
    monkeypatch.setattr(service, "run_sources", lambda *_a, **_k: calls.append("run"))
    monkeypatch.setattr(service, "schedule_online_sources", lambda *_a, **_k: False)
    monkeypatch.setattr(service, "set_excluded", lambda *_a: calls.append("exclude"))

    assert api.list_sources(actor, database, wfo, wcvp) == []
    write = SourceSettingWrite(enabled=False)
    assert api.set_enabled("wfo", write, actor, database, wfo, wcvp) == []
    assert api.identity_sources(IDENTITY, actor, database, wfo, wcvp) is view
    assert (
        api.refresh(
            IDENTITY,
            actor,
            database,
            wfo,
            wcvp,
            BackgroundTasks(),
            settings,
            None,
            service.default_background_session,
            0.0,
        )
        is view
    )
    excluded = IdentitySourceWrite(excluded=True)
    assert api.set_excluded(IDENTITY, "wfo", excluded, actor, database, wfo, wcvp) is view
    assert calls == ["switch", "run", "exclude"]

    def missing(*_args: object, **_kwargs: object) -> None:
        raise service.SourceNotFoundError("x")

    for name in ("set_source_enabled", "identity_sources"):
        monkeypatch.setattr(service, name, missing)
    for call in (
        lambda: api.set_enabled("x", write, actor, database, wfo, wcvp),
        lambda: api.identity_sources(IDENTITY, actor, database, wfo, wcvp),
        lambda: api.refresh(
            IDENTITY,
            actor,
            database,
            wfo,
            wcvp,
            BackgroundTasks(),
            settings,
            None,
            service.default_background_session,
            0.0,
        ),
        lambda: api.set_excluded(IDENTITY, "x", excluded, actor, database, wfo, wcvp),
    ):
        with pytest.raises(HTTPException) as error:
            call()
        assert error.value.status_code == 404

    with pytest.raises(HTTPException) as forbidden:
        api.refresh(
            IDENTITY,
            cast(Any, SimpleNamespace(owner=False)),
            database,
            wfo,
            wcvp,
            BackgroundTasks(),
            settings,
            None,
            service.default_background_session,
            0.0,
        )
    assert forbidden.value.status_code == 403


def test_enrichment_013_dynamic_wfo_unplaced_reason_and_retry_cascade(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """ENRICHMENT-013: dynamic WFO unplaced wording reflects WCVP state; WFO retry cascades WCVP."""
    from florabase.enrichment_sources.state import (
        WFO_UNPLACED_KEW_USED_REASON,
        WFO_UNPLACED_NO_LINK_REASON,
    )

    database = MagicMock()
    database.get.return_value = SimpleNamespace(
        id=IDENTITY, merged_into_id=None, cultivar_name=None
    )
    wfo_state = SimpleNamespace(
        source_key="wfo",
        excluded=False,
        status="not_found",
        reason_code="wfo_status_unplaced",
        reason="Stored stale text.",
        checked_at=datetime.now(UTC),
        details=None,
    )
    wcvp_state = SimpleNamespace(
        source_key="wcvp",
        excluded=False,
        status="linked",
        reason_code=None,
        reason=None,
        checked_at=datetime.now(UTC),
        details=None,
    )
    database.scalars.return_value = [wfo_state, wcvp_state]
    context = _context(database)
    monkeypatch.setattr(
        service,
        "source_settings",
        lambda _ctx: [
            SourceSetting(
                key="wfo", kind="local", fills=["taxonomy"], enabled=True, availability="ready"
            ),
            SourceSetting(
                key="wcvp",
                kind="local",
                fills=["native_range", "profile"],
                enabled=True,
                availability="ready",
            ),
        ],
    )

    monkeypatch.setattr(service, "disabled_keys", lambda _db: set())
    with_kew = service.identity_sources(context, IDENTITY)
    by_key = {s.key: s for s in with_kew.sources}
    assert by_key["wfo"].status == "not_found"
    assert by_key["wfo"].reason_code == "wfo_status_unplaced"
    assert by_key["wfo"].reason == WFO_UNPLACED_KEW_USED_REASON

    disabled: set[str] = set()
    monkeypatch.setattr(service, "disabled_keys", lambda _db: disabled)
    disabled.add("wcvp")
    assert (
        next(
            s for s in service.identity_sources(context, IDENTITY).sources if s.key == "wfo"
        ).reason
        == WFO_UNPLACED_NO_LINK_REASON
    )
    disabled.clear()
    assert (
        next(
            s for s in service.identity_sources(context, IDENTITY).sources if s.key == "wfo"
        ).reason
        == WFO_UNPLACED_KEW_USED_REASON
    )

    # If Kew is not linked (or excluded), WFO reason switches immediately to the no-link text.
    wcvp_state.status = "not_found"
    without_kew = service.identity_sources(context, IDENTITY)
    assert (
        next(s for s in without_kew.sources if s.key == "wfo").reason == WFO_UNPLACED_NO_LINK_REASON
    )

    wcvp_state.status = "linked"
    wcvp_state.excluded = True
    excluded_kew = service.identity_sources(context, IDENTITY)
    assert (
        next(s for s in excluded_kew.sources if s.key == "wfo").reason
        == WFO_UNPLACED_NO_LINK_REASON
    )

    # Retry on WFO returning not_found/wfo_status_unplaced cascades to local WCVP.
    ran_keys: list[tuple[str, ...]] = []

    def fake_run(_ctx: Any, _id: Any, *, kinds: Any = (), only_keys: Any = None) -> dict[str, Any]:
        ran_keys.append(tuple(only_keys or ()))
        if only_keys == ("wfo",):
            return {"wfo": SourceResult("not_found", "wfo_status_unplaced")}
        return {"wcvp": SourceResult("linked")}

    retry_db = MagicMock()
    retry_db.get.side_effect = lambda model, _id, **_k: (
        SimpleNamespace(id=IDENTITY, merged_into_id=None, cultivar_name=None)
        if model.__name__ == "BotanicalIdentity"
        else None
    )
    monkeypatch.setattr(service, "disabled_keys", lambda _db: set())
    monkeypatch.setattr(service, "run_sources", fake_run)
    monkeypatch.setattr(service, "identity_sources", lambda *_a, **_k: with_kew)
    service.retry_identity_source(_context(retry_db), IDENTITY, "wfo")
    assert ran_keys == [("wfo",), ("wcvp",)]
