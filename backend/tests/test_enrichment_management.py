"""Unit tests for the cross-identity enrichment page API and service (ENRICHMENT-007)."""

from __future__ import annotations

import threading
import time
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import UUID, uuid7

import pytest
from fastapi import BackgroundTasks, HTTPException, Request, Response
from pydantic import ValidationError

from florabase.enrichment_sources import api, service
from florabase.enrichment_sources.registry import SOURCES, RunContext
from florabase.enrichment_sources.schemas import BulkEnrichmentRunRequest
from florabase.enrichment_sources.state import SourceResult


def _actor(*, owner: bool = True) -> Any:
    return cast(Any, SimpleNamespace(user_id=uuid7(), owner=owner))


def _context(database: Any = None, *, owner: bool = True) -> RunContext:
    return RunContext(database or MagicMock(), _actor(owner=owner), MagicMock(), MagicMock())


def _fake_request(path: str = "/api/v1/enrichment/identities") -> Request:
    scope = {
        "type": "http",
        "method": "GET",
        "path": path,
        "query_string": b"",
        "headers": [],
        "scheme": "http",
        "server": ("testserver", 80),
    }
    return Request(scope)


def test_bulk_run_request_limits() -> None:
    with pytest.raises(ValidationError):
        BulkEnrichmentRunRequest(identity_ids=[])
    with pytest.raises(ValidationError):
        BulkEnrichmentRunRequest(identity_ids=[uuid7() for _ in range(101)])
    valid = BulkEnrichmentRunRequest(identity_ids=[uuid7() for _ in range(100)])
    assert len(valid.identity_ids) == 100


def test_parse_iso_datetime_and_pending_helpers() -> None:
    now = datetime(2026, 12, 13, 12, 0, tzinfo=UTC)
    assert service._parse_iso_datetime(None) is None
    assert service._parse_iso_datetime(123) is None
    assert service._parse_iso_datetime("not-a-date") is None
    naive = datetime.fromisoformat("2026-12-13T11:59:00")
    assert service._parse_iso_datetime(naive) == datetime(2026, 12, 13, 11, 59, tzinfo=UTC)
    assert service._parse_iso_datetime("2026-12-13T11:59:00") == datetime(
        2026, 12, 13, 11, 59, tzinfo=UTC
    )
    assert service._is_scheduled_at_pending(None, now=now) is False
    assert service._is_scheduled_at_pending("bad", now=now) is False
    assert (
        service._is_scheduled_at_pending((now - timedelta(seconds=30)).isoformat(), now=now) is True
    )
    assert (
        service._is_scheduled_at_pending((now - timedelta(seconds=600)).isoformat(), now=now)
        is False
    )


def test_cell_from_raw_covers_all_states() -> None:
    now = datetime(2026, 12, 13, 12, 0, tzinfo=UTC)
    empty = service._cell_from_raw(None, is_online=False, enabled=True, online_on=False, now=now)
    assert empty.status == "never_checked"
    assert empty.excluded is False

    dismissed = service._cell_from_raw(
        {
            "source_key": "commons",
            "status": None,
            "reason_code": "photo_dismissed",
            "reason": None,
            "excluded": False,
            "checked_at": now.isoformat(),
            "details": None,
        },
        is_online=True,
        enabled=True,
        online_on=True,
        now=now,
    )
    assert dismissed.status == "dismissed"
    assert dismissed.checked_at == now

    pending_online = service._cell_from_raw(
        {
            "source_key": "gbif",
            "status": None,
            "reason_code": None,
            "reason": None,
            "excluded": False,
            "checked_at": None,
            "scheduled_at": now.isoformat(),
        },
        is_online=True,
        enabled=True,
        online_on=True,
        now=now,
    )
    assert pending_online.status == "never_checked"
    assert pending_online.pending is True

    linked = service._cell_from_raw(
        {
            "source_key": "wfo",
            "status": "linked",
            "reason_code": None,
            "reason": None,
            "excluded": True,
            "checked_at": now,
            "details": None,
        },
        is_online=False,
        enabled=True,
        online_on=False,
        now=now,
    )
    assert linked.status == "linked"
    assert linked.excluded is True
    assert linked.pending is False


def test_classify_identity_outcome_priority() -> None:
    assert (
        service._classify_identity_outcome(
            {"wfo": "linked", "wcvp": "failed"}, online_scheduled=False
        )
        == "failed"
    )
    assert (
        service._classify_identity_outcome(
            {"wfo": "linked", "wcvp": "needs_review"}, online_scheduled=False
        )
        == "needs_review"
    )
    assert (
        service._classify_identity_outcome(
            {"wfo": "linked", "wcvp": "not_found"}, online_scheduled=False
        )
        == "linked"
    )
    assert (
        service._classify_identity_outcome(
            {"wfo": "unavailable", "wcvp": "not_found"}, online_scheduled=False
        )
        == "unavailable"
    )
    assert (
        service._classify_identity_outcome({"wfo": "not_found"}, online_scheduled=False)
        == "not_found"
    )
    assert service._classify_identity_outcome({}, online_scheduled=True) == "scheduled"
    assert service._classify_identity_outcome({}, online_scheduled=False) == "skipped"


def test_list_enrichment_identities_builds_cells_and_rejects_unknown_source() -> None:
    database = MagicMock()
    database.get.return_value = SimpleNamespace(
        disabled_enrichment_sources=["wcvp"], online_enrichment_enabled=False
    )
    ident_id = uuid7()
    created = datetime(2026, 12, 10, 9, 0, tzinfo=UTC)
    checked = datetime(2026, 12, 13, 10, 0, tzinfo=UTC)
    database.execute.return_value.all.return_value = [
        (
            ident_id,
            "Acer palmatum",
            "Bloodgood",
            created,
            checked,
            [
                {
                    "source_key": "wfo",
                    "status": "linked",
                    "reason_code": None,
                    "reason": None,
                    "excluded": False,
                    "checked_at": checked.isoformat(),
                    "details": None,
                }
            ],
        )
    ]

    for sort in ("name", "name_desc", "last_checked", "last_checked_asc"):
        rows = service.list_enrichment_identities(
            database, source="wfo", status="linked", q="Acer%", sort=cast(Any, sort)
        )
        assert len(rows) == 1
        assert rows[0].id == ident_id
        assert rows[0].display_label == "Acer palmatum \u2018Bloodgood\u2019"
        assert rows[0].sources["wfo"].status == "linked"
        assert rows[0].sources["wcvp"].status == "never_checked"
        assert set(rows[0].sources.keys()) == {s.key for s in SOURCES}

    # Additional filter branches (excluded, never_checked with and without source)
    assert service.list_enrichment_identities(database, status="excluded")
    assert service.list_enrichment_identities(database, source="wfo", status="excluded")
    assert service.list_enrichment_identities(database, status="never_checked")
    assert service.list_enrichment_identities(database, source="gbif", status="never_checked")

    with pytest.raises(service.InvalidSourceError):
        service.list_enrichment_identities(database, source="nonexistent")


def test_list_enrichment_review_builds_items_and_rejects_unknown_source() -> None:
    database = MagicMock()
    ident_id = uuid7()
    checked = datetime(2026, 12, 13, 10, 0, tzinfo=UTC)
    state = SimpleNamespace(
        identity_id=ident_id,
        source_key="commons",
        status="needs_review",
        reason_code="photo_suggestion",
        reason="Suggested photo from Wikimedia Commons.",
        checked_at=checked,
        details={
            "file_title": "File:Acer.jpg",
            "image_url": "https://upload.wikimedia.org/acer.jpg",
            "file_page_url": "https://commons.wikimedia.org/wiki/File:Acer.jpg",
            "thumbnail_url": "https://upload.wikimedia.org/thumb/acer.jpg",
            "author": "Botanist",
            "licence_label": "CC BY-SA 4.0",
            "licence_url": "https://creativecommons.org/licenses/by-sa/4.0/",
            "attribution": "Botanist (CC BY-SA 4.0)",
        },
    )
    identity = SimpleNamespace(id=ident_id, scientific_name="Acer palmatum", cultivar_name=None)
    database.execute.return_value.all.return_value = [(state, identity)]

    items = service.list_enrichment_review(database, source="commons")
    assert len(items) == 1
    assert items[0].identity_id == ident_id
    assert items[0].source_key == "commons"
    assert items[0].photo_suggestion is not None
    assert items[0].photo_suggestion.thumbnail_url == "https://upload.wikimedia.org/thumb/acer.jpg"

    with pytest.raises(service.InvalidSourceError):
        service.list_enrichment_review(database, source="nope")


def test_run_bulk_enrichment_handles_skips_isolation_and_online(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    id_missing = uuid7()
    id_merged = uuid7()
    id_excluded = uuid7()
    id_failing = uuid7()
    id_ok = uuid7()

    database = MagicMock()
    identities: dict[UUID, Any] = {
        id_merged: SimpleNamespace(id=id_merged, merged_into_id=uuid7()),
        id_excluded: SimpleNamespace(id=id_excluded, merged_into_id=None),
        id_failing: SimpleNamespace(id=id_failing, merged_into_id=None),
        id_ok: SimpleNamespace(id=id_ok, merged_into_id=None),
    }
    database.get.side_effect = lambda model, key, **_k: (
        SimpleNamespace(disabled_enrichment_sources=[], online_enrichment_enabled=True)
        if model.__name__ == "ApplicationSettings"
        else identities.get(key)
    )

    all_keys = [s.key for s in SOURCES]
    scalars_calls = iter(
        [
            all_keys,  # id_excluded: excluded keys
            [],  # id_failing: excluded keys
            [],  # id_ok: excluded keys
            [SimpleNamespace(source_key="wfo", status="linked")],  # id_ok: local state readout
        ]
    )
    database.scalars.side_effect = lambda *_a, **_k: next(scalars_calls)

    def fake_run_sources(_ctx: RunContext, identity_id: UUID, **_k: Any) -> None:
        if identity_id == id_failing:
            raise RuntimeError("boom")

    scheduled_ids: list[UUID] = []

    def fake_schedule(_bt: Any, _ctx: RunContext, identity_id: UUID, **_k: Any) -> bool:
        scheduled_ids.append(identity_id)
        return True

    monkeypatch.setattr(service, "run_sources", fake_run_sources)
    monkeypatch.setattr(service, "schedule_online_sources", fake_schedule)
    monkeypatch.setattr(service, "preload_synonyms_for_identities", lambda *_a: {})

    result = service.run_bulk_enrichment(
        _context(database),
        [id_missing, id_merged, id_excluded, id_failing, id_ok, id_ok],
        background_tasks=BackgroundTasks(),
    )
    assert result.requested == 5
    assert result.skipped == 3
    assert result.failed == 1
    assert result.linked == 1
    assert result.online_scheduled == 1
    assert scheduled_ids == [id_ok]
    assert [r.skip_reason for r in result.results[:3]] == ["missing", "merged", "excluded"]
    assert result.results[3].outcome == "failed"
    assert result.results[4].outcome == "linked"
    assert result.results[4].online_scheduled is True
    database.rollback.assert_called_once()


def test_run_bulk_enrichment_no_active_sources() -> None:
    ident_id = uuid7()
    database = MagicMock()
    database.get.side_effect = lambda model, key, **_k: (
        SimpleNamespace(
            disabled_enrichment_sources=[s.key for s in SOURCES],
            online_enrichment_enabled=False,
        )
        if model.__name__ == "ApplicationSettings"
        else SimpleNamespace(id=ident_id, merged_into_id=None)
    )
    result = service.run_bulk_enrichment(_context(database), [ident_id])
    assert result.skipped == 1
    assert result.results[0].skip_reason == "no_active_sources"


def test_api_handlers_enforce_owner_and_map_invalid_source(monkeypatch: pytest.MonkeyPatch) -> None:
    response = Response()
    with pytest.raises(HTTPException) as exc_info:
        api.run_bulk_enrichment(
            BulkEnrichmentRunRequest(identity_ids=[uuid7()]),
            _actor(owner=False),
            MagicMock(),
            MagicMock(),
            MagicMock(),
            BackgroundTasks(),
            MagicMock(),
            None,
            MagicMock(),
            0.0,
        )
    assert exc_info.value.status_code == 403

    monkeypatch.setattr(
        service,
        "list_enrichment_identities",
        lambda *_a, **_k: (_ for _ in ()).throw(service.InvalidSourceError("bad")),
    )
    with pytest.raises(HTTPException) as exc_info:
        api.list_enrichment_identities(
            _fake_request(), response, _actor(owner=False), MagicMock(), source="bad"
        )
    assert exc_info.value.status_code == 422

    monkeypatch.setattr(
        service,
        "list_enrichment_review",
        lambda *_a, **_k: (_ for _ in ()).throw(service.InvalidSourceError("bad")),
    )
    with pytest.raises(HTTPException) as exc_info:
        api.list_enrichment_review(
            _fake_request("/api/v1/enrichment/review"),
            response,
            _actor(owner=False),
            MagicMock(),
            source="bad",
        )
    assert exc_info.value.status_code == 422


def test_online_serial_worker_runs_sequentially_and_survives_failures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    id_first = uuid7()
    id_second = uuid7()
    active = 0
    max_concurrent = 0
    order: list[UUID] = []
    lock = threading.Lock()
    first_started = threading.Event()
    release_first = threading.Event()

    def fake_run_background(
        identity_id: UUID, *_args: Any, **_kwargs: Any
    ) -> dict[str, SourceResult]:
        nonlocal active, max_concurrent
        with lock:
            active += 1
            max_concurrent = max(max_concurrent, active)
            order.append(identity_id)
        try:
            if identity_id == id_first:
                first_started.set()
                release_first.wait(timeout=5)
                raise RuntimeError("simulated worker crash")
            time.sleep(0.02)
            return {}
        finally:
            with lock:
                active -= 1

    monkeypatch.setattr(service, "run_online_sources_background", fake_run_background)

    database = MagicMock()
    database.get.return_value = SimpleNamespace(
        online_enrichment_enabled=True,
        disabled_enrichment_sources=[],
    )
    database.scalars.return_value = []
    monkeypatch.setattr(service, "mark_sources_scheduled", lambda *_a, **_k: None)

    ctx = _context(database)
    bg1 = BackgroundTasks()
    bg2 = BackgroundTasks()
    bg_dup = BackgroundTasks()

    assert service.schedule_online_sources(bg1, ctx, id_first) is True
    assert len(bg1.tasks) == 1
    assert service.schedule_online_sources(bg_dup, ctx, id_first) is True
    assert len(bg_dup.tasks) == 1
    assert service.schedule_online_sources(bg2, ctx, id_second) is True
    assert len(bg2.tasks) == 1

    t1 = cast(Any, bg1.tasks[0])
    t_dup = cast(Any, bg_dup.tasks[0])
    t2 = cast(Any, bg2.tasks[0])
    assert t1.func is service.submit_online_sources_background
    assert t_dup.func is service.submit_online_sources_background
    assert t2.func is service.submit_online_sources_background
    f1 = t1.func(*t1.args, **t1.kwargs)
    assert f1 is not None
    # Duplicate submission while already queued/running is deduplicated.
    assert t_dup.func(*t_dup.args, **t_dup.kwargs) is None
    f2 = t2.func(*t2.args, **t2.kwargs)
    assert f2 is not None

    assert first_started.wait(timeout=5)
    # While first job is still blocked, second job must not have started concurrently.
    time.sleep(0.05)
    assert order == [id_first]
    release_first.set()

    with pytest.raises(RuntimeError, match="simulated worker crash"):
        f1.result(timeout=5)
    f2.result(timeout=5)

    assert max_concurrent == 1
    assert order == [id_first, id_second]
    # Both identities are cleared from pending set after completion/failure.
    assert id_first not in service._PENDING_ONLINE_IDS
    assert id_second not in service._PENDING_ONLINE_IDS


def test_unexecuted_schedule_does_not_stick_pending_online_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    identity_id = uuid7()
    ran: list[UUID] = []

    def fake_run(ident: UUID, *_args: Any, **_kwargs: Any) -> dict[str, SourceResult]:
        ran.append(ident)
        return {}

    monkeypatch.setattr(service, "run_online_sources_background", fake_run)
    database = MagicMock()
    database.get.return_value = SimpleNamespace(
        online_enrichment_enabled=True,
        disabled_enrichment_sources=[],
    )
    database.scalars.return_value = []
    monkeypatch.setattr(service, "mark_sources_scheduled", lambda *_a, **_k: None)

    ctx = _context(database)
    aborted_bg = BackgroundTasks()
    assert service.schedule_online_sources(aborted_bg, ctx, identity_id) is True
    assert len(aborted_bg.tasks) == 1
    # Request failed before Starlette ran BackgroundTasks: identity must not be stuck.
    assert identity_id not in service._PENDING_ONLINE_IDS

    retry_bg = BackgroundTasks()
    assert service.schedule_online_sources(retry_bg, ctx, identity_id) is True
    task = cast(Any, retry_bg.tasks[0])
    future = task.func(*task.args, **task.kwargs)
    assert future is not None
    future.result(timeout=5)
    assert ran == [identity_id]
    assert identity_id not in service._PENDING_ONLINE_IDS


def test_shutdown_online_worker_cancels_queued_jobs_and_allows_future_schedules(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    id_running = uuid7()
    id_queued = uuid7()
    id_after = uuid7()
    started = threading.Event()
    release = threading.Event()
    ran: list[UUID] = []

    def fake_run(ident: UUID, *_args: Any, **_kwargs: Any) -> dict[str, SourceResult]:
        ran.append(ident)
        if ident == id_running:
            started.set()
            release.wait(timeout=5)
        return {}

    monkeypatch.setattr(service, "run_online_sources_background", fake_run)
    database = MagicMock()
    database.get.return_value = SimpleNamespace(
        online_enrichment_enabled=True,
        disabled_enrichment_sources=[],
    )
    database.scalars.return_value = []
    monkeypatch.setattr(service, "mark_sources_scheduled", lambda *_a, **_k: None)
    ctx = _context(database)

    bg_running = BackgroundTasks()
    bg_queued = BackgroundTasks()
    assert service.schedule_online_sources(bg_running, ctx, id_running) is True
    assert service.schedule_online_sources(bg_queued, ctx, id_queued) is True

    t_running = cast(Any, bg_running.tasks[0])
    t_queued = cast(Any, bg_queued.tasks[0])
    f_running = t_running.func(*t_running.args, **t_running.kwargs)
    f_queued = t_queued.func(*t_queued.args, **t_queued.kwargs)
    assert f_running is not None
    assert f_queued is not None
    assert started.wait(timeout=5)

    service.shutdown_online_worker()
    assert f_queued.cancelled() is True
    assert not service._PENDING_ONLINE_IDS
    assert service._ONLINE_WORKER is None

    # A new schedule after shutdown lazily creates a fresh worker and runs cleanly.
    bg_after = BackgroundTasks()
    assert service.schedule_online_sources(bg_after, ctx, id_after) is True
    t_after = cast(Any, bg_after.tasks[0])
    f_after = t_after.func(*t_after.args, **t_after.kwargs)
    assert f_after is not None
    f_after.result(timeout=5)
    release.set()
    f_running.result(timeout=5)

    assert id_after in ran
    assert id_queued not in ran
    service.wait_for_online_worker_idle(timeout=5)


def test_run_online_sources_background_refreshes_scheduled_marker_on_start(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    identity_id = uuid7()
    events: list[str] = []

    from contextlib import contextmanager

    @contextmanager
    def fake_factory() -> Any:
        yield MagicMock()

    monkeypatch.setattr(
        service,
        "mark_sources_scheduled",
        lambda *_a, **_k: events.append("mark"),
    )
    monkeypatch.setattr(
        service,
        "run_sources",
        lambda *_a, **_k: events.append("run"),
    )
    monkeypatch.setattr(
        service,
        "clear_scheduled_markers",
        lambda *_a, **_k: events.append("clear"),
    )

    service.run_online_sources_background(
        identity_id,
        _actor(owner=True),
        MagicMock(),
        MagicMock(),
        session_factory=fake_factory,
        scheduled_keys=("gbif",),
    )
    assert events == ["mark", "run", "clear"]
