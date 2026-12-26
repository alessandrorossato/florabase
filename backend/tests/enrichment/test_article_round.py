"""The thread of the automatic article round (ENRICHMENT-002)."""

from __future__ import annotations

import threading
from concurrent.futures import Future
from contextlib import nullcontext
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid7

import pytest

from florabase.enrichment_sources import article_round, service
from florabase.enrichment_sources.article_round import (
    IDLE_SECONDS,
    PAUSE_SECONDS,
    ArticleRound,
    DueSpecies,
)


def _round(database: Any = None) -> ArticleRound:
    return ArticleRound(
        lambda: nullcontext(database or MagicMock()), lambda: (MagicMock(), MagicMock())
    )


def _submit(monkeypatch: pytest.MonkeyPatch, job: Future[None] | None) -> MagicMock:
    due = DueSpecies(uuid7(), ("wikipedia",), has_article=True)
    monkeypatch.setattr(article_round, "cooldown_seconds", lambda: 0.0)
    monkeypatch.setattr(article_round, "next_due", lambda *_, **__: due)
    submit = MagicMock(return_value=job)
    monkeypatch.setattr(service, "submit_online_sources_background", submit)
    return submit


def test_a_lookup_without_any_outcome_does_not_come_up_again_at_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    done: Future[None] = Future()
    done.set_result(None)
    submit = _submit(monkeypatch, done)
    database = MagicMock()
    database.scalars.return_value = []
    assert _round(database).step() == IDLE_SECONDS
    assert submit.call_args.kwargs["articles_only"] is True
    database.scalars.return_value = ["wikipedia"]
    assert _round(database).step() == PAUSE_SECONDS


def test_a_species_already_in_the_queue_is_not_asked_twice(monkeypatch: pytest.MonkeyPatch) -> None:
    _submit(monkeypatch, None)
    assert _round().step() == PAUSE_SECONDS


def test_shutdown_stops_the_round_at_once(monkeypatch: pytest.MonkeyPatch) -> None:
    submit = _submit(monkeypatch, Future())  # A job that never ends.
    looking = _round()
    looking.stop()
    assert looking.step() == IDLE_SECONDS
    submit.assert_not_called()

    monkeypatch.setattr(article_round, "START_DELAY_SECONDS", 0.0)
    waiting = _round()
    waiting.start()
    waiting.stop()
    assert waiting._thread is not None
    waiting._thread.join(5)
    assert not waiting._thread.is_alive()


def test_an_error_does_not_end_the_round(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(article_round, "START_DELAY_SECONDS", 0.0)
    monkeypatch.setattr(article_round, "IDLE_SECONDS", 0.0)
    looking, again = _round(), threading.Event()
    turns: list[int] = []

    def step() -> float:
        turns.append(1)
        if len(turns) == 1:
            raise RuntimeError("database away")
        again.set()
        looking.stop()
        return 0.0

    monkeypatch.setattr(looking, "step", step)
    looking.start()
    assert again.wait(5)
