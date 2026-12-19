"""Unit tests for the automatic refresh of harmlessly outdated WFO links (TAXONOMY-005)."""

from contextlib import nullcontext
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock
from uuid import UUID

import pytest
from test_taxonomy_service import identity, linked, source

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.taxonomy import auto_refresh, recheck, service
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.source import SourceUnavailableError, WfoSource

__all__ = ["source"]

Pair = tuple[WfoLink, BotanicalIdentity]


class Recheck:
    """Records refreshes and answers the preview with fixed outcomes."""

    def __init__(self) -> None:
        self.refresh: set[UUID] = set()
        self.review: set[UUID] = set()
        self.excluded: set[tuple[UUID, str]] = set()
        self.refreshed: list[UUID] = []
        self.error: Exception | None = None

    def preview(self, _database: object, payload: Any, *_args: object) -> Any:
        ids = payload.identity_ids
        return SimpleNamespace(
            actions=[SimpleNamespace(identity_id=i, outcome="refresh") for i in self.refresh],
            review_items=[SimpleNamespace(identity_id=i) for i in ids if i in self.review],
        )

    def refresh_link(self, _database: object, link: WfoLink, *_args: object) -> None:
        if self.error:
            raise self.error
        self.refreshed.append(link.identity_id)


@pytest.fixture
def stub(monkeypatch: pytest.MonkeyPatch) -> Recheck:
    stub = Recheck()
    monkeypatch.setattr(recheck, "preview_recheck", stub.preview)
    monkeypatch.setattr(recheck, "refresh_link", stub.refresh_link)
    monkeypatch.setattr(recheck, "excluded_sources", lambda _database, _ids: stub.excluded)
    monkeypatch.setattr("florabase.enrichment_sources.state.disabled_keys", lambda _db: set())
    auto_refresh.reset_examined()
    return stub


def pair(source: WfoSource, *, checksum: str | None = None, **evidence: Any) -> Pair:
    record = identity()
    link = linked(record, source)
    link.evidence = {**link.evidence, **evidence}
    if checksum:
        saved: Any = link.evidence["source"]
        link.evidence = {**link.evidence, "source": {**saved, "checksum": checksum}}
    return link, record


def database(*pairs: Pair) -> MagicMock:
    session = MagicMock()
    session.execute.return_value.tuples.return_value = list(pairs)
    links = {link.identity_id: link for link, _ in pairs}
    session.get.side_effect = lambda _model, key, **_options: links.get(key)
    return session


def test_only_safe_links_are_refreshed(source: WfoSource, stub: Recheck) -> None:
    backfill = pair(source)
    current = pair(source, identity_scientific_name="Genus species")
    renamed = pair(source, identity_scientific_name="Genus second")
    outdated, in_review, excluded = (pair(source, checksum="0" * 64) for _ in range(3))
    old_backfill = pair(source)
    invalid = pair(source)
    invalid[0].evidence = {**invalid[0].evidence, "source": None}
    golden = pair(source)
    taxon: Any = golden[0].evidence["taxon"]
    golden[0].evidence = {**golden[0].evidence, "taxon": {**taxon, "authorship": "Golden"}}
    stub.refresh = {outdated[1].id, excluded[1].id, invalid[1].id}
    stub.review = {in_review[1].id, old_backfill[1].id}
    stub.excluded = {(excluded[1].id, "wfo"), (outdated[1].id, "wcvp")}
    session = database(
        backfill, current, renamed, outdated, in_review, excluded, old_backfill, invalid, golden
    )
    assert auto_refresh.auto_refresh_safe_links(session, source, None) == 3
    assert stub.refreshed == [backfill[1].id, outdated[1].id, invalid[1].id]
    assert session.commit.call_count == 3


def test_nothing_runs_without_source_candidates_or_permission(
    source: WfoSource, stub: Recheck, monkeypatch: pytest.MonkeyPatch
) -> None:
    offline = MagicMock()
    offline.metadata.side_effect = SourceUnavailableError("offline")
    assert auto_refresh.auto_refresh_safe_links(database(pair(source)), offline, None) == 0
    auto_refresh.run_auto_refresh(lambda: nullcontext(database(pair(source))), offline, None)
    assert auto_refresh.auto_refresh_safe_links(database(), source, None, identity_ids=[]) == 0
    monkeypatch.setattr("florabase.enrichment_sources.state.disabled_keys", lambda _db: {"wfo"})
    assert auto_refresh.auto_refresh_safe_links(database(pair(source)), source, None) == 0
    assert stub.refreshed == []


def test_a_concurrent_change_is_left_alone(source: WfoSource, stub: Recheck) -> None:
    item = pair(source)
    session = database(item)
    session.get.side_effect = lambda *_args, **_options: None
    assert auto_refresh.auto_refresh_safe_links(session, source, None) == 0
    stub.error = service.TaxonomyConflictError("changed")
    session = database(item)
    assert auto_refresh.auto_refresh_safe_links(session, source, None) == 0
    session.commit.assert_not_called()


def test_background_run_is_single_memoized_and_never_raises(
    source: WfoSource, stub: Recheck, monkeypatch: pytest.MonkeyPatch
) -> None:
    item = pair(source, checksum="0" * 64)
    stub.review = {item[1].id}
    calls: list[object] = []
    refresh = auto_refresh.auto_refresh_safe_links

    def counted(*args: Any, **kwargs: Any) -> int:
        calls.append(args)
        return refresh(*args, **kwargs)

    monkeypatch.setattr(auto_refresh, "auto_refresh_safe_links", counted)

    def run() -> None:
        auto_refresh.run_auto_refresh(lambda: nullcontext(database(item)), source, None)

    with auto_refresh._RUN_LOCK:
        run()
    assert calls == []
    run()
    run()  # Left for review: not examined again on the next page load.
    assert len(calls) == 1
    item[1].updated_at = item[1].updated_at.replace(year=2027)
    run()
    assert len(calls) == 2

    def broken() -> Any:
        raise RuntimeError("database offline")

    auto_refresh.run_auto_refresh(broken, source, None)
    assert not auto_refresh._RUN_LOCK.locked()
