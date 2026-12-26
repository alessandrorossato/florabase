"""The automatic article round against PostgreSQL (ENRICHMENT-002)."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import pytest
from sqlalchemy import Connection, text
from sqlalchemy.orm import Session

from florabase.enrichment_sources import article_round, online_client, service
from florabase.enrichment_sources.article_round import (
    IDLE_SECONDS,
    PAUSE_SECONDS,
    ArticleRound,
    next_due,
)

from .. import test_online_enrichment_sources as online
from ..test_supplier_api import authenticated_browser as authenticated_browser
from . import test_species_articles_api as about
from .test_species_articles_api import _Browser, _Wikipedia
from .test_species_articles_api import browser as browser
from .test_species_articles_api import wikipedia as wikipedia

pytestmark = pytest.mark.integration

Step = Callable[[], float]


@pytest.fixture
def step(
    database_connection: Connection,
    wikipedia: _Wikipedia,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[Step]:
    """One turn of the round, against the fake services."""
    online_client.reset_host_limits()
    service.allow_automatic_lookups()  # An earlier test may have shut the app down.

    @contextmanager
    def session() -> Iterator[Session]:
        with Session(
            bind=database_connection, join_transaction_mode="create_savepoint"
        ) as database:
            yield database
            database.commit()

    monkeypatch.setattr(
        service,
        "submit_online_sources_background",
        partial(
            service.submit_online_sources_background,
            online_transport=wikipedia.transport(),
            request_delay_seconds=0.0,
        ),
    )
    with about._online(database_connection, tmp_path, wikipedia):
        sources = online._local_sources(tmp_path / "round")
        yield ArticleRound(session, lambda: sources).step
    online_client.reset_host_limits()


@pytest.fixture(autouse=True)
def round_folder(tmp_path: Path) -> None:
    (tmp_path / "round").mkdir()


def _state(browser: _Browser, identity: str, key: str = "wikipedia") -> dict[str, Any]:
    sources = browser.call("GET", f"/botanical-identities/{identity}/enrichment-sources")["sources"]
    found: dict[str, Any] = next(item for item in sources if item["key"] == key)
    return found


def _age(connection: Connection, days: int) -> None:
    about._sql(connection, f"UPDATE species_articles SET retrieved_at = now() - interval '{days}d'")
    about._sql(
        connection, f"UPDATE enrichment_source_states SET checked_at = now() - interval '{days}d'"
    )


def test_a_species_from_before_gets_its_article_without_being_asked(
    step: Step, browser: _Browser, wikipedia: _Wikipedia
) -> None:
    identity = browser.create("Acer palmatum")
    assert step() == IDLE_SECONDS
    assert wikipedia.calls == []  # The owner's switch is off.

    about._switch_on(browser)
    assert step() == PAUSE_SECONDS
    assert browser.about(identity)["article"]["title"] == "Acer palmatum"
    assert _state(browser, identity)["pending"] is False
    # Photo suggestions and map links were not part of it.
    assert _state(browser, identity, "commons")["status"] is None
    assert _state(browser, identity, "gbif")["status"] is None

    assert step() == IDLE_SECONDS
    assert len(wikipedia.calls) == 1


def test_a_newer_version_replaces_the_text_but_nothing_of_the_owner(
    step: Step, browser: _Browser, wikipedia: _Wikipedia, database_connection: Connection
) -> None:
    about._switch_on(browser)
    identity = browser.create("Acer palmatum")
    notes = browser.note(identity, "Mine")["notes"]
    about._sql(database_connection, "UPDATE botanical_profiles SET description = NULL")
    wikipedia.revision, wikipedia.text = 101, "A better introduction."

    _age(database_connection, 89)
    assert step() == IDLE_SECONDS
    _age(database_connection, 91)
    assert step() == PAUSE_SECONDS

    after = browser.about(identity)
    assert after["article"]["introduction"] == "A better introduction."
    assert after["notes"] == notes
    # A description the owner cleared does not come back.
    assert (
        database_connection.scalar(
            text("SELECT count(*) FROM botanical_profiles WHERE description IS NOT NULL")
        )
        == 0
    )
    assert step() == IDLE_SECONDS


def test_a_picked_article_is_updated_and_never_swapped(
    step: Step, browser: _Browser, wikipedia: _Wikipedia, database_connection: Connection
) -> None:
    about._switch_on(browser)
    identity = browser.create("Acer palmatum")
    wikipedia.pages["en", "Japanese maple"] = 77
    about._choose(browser, identity, "Japanese maple")
    _age(database_connection, 91)
    assert step() == PAUSE_SECONDS
    assert wikipedia.calls[-1].url.params["titles"] == "Japanese maple"
    article = browser.about(identity)["article"]
    assert (article["title"], article["chosen"]) == ("Japanese maple", True)


def test_a_picked_page_that_now_leads_elsewhere_keeps_its_text(
    step: Step, browser: _Browser, wikipedia: _Wikipedia, database_connection: Connection
) -> None:
    about._switch_on(browser)
    identity = browser.create("Acer palmatum")
    wikipedia.pages["en", "Japanese maple"] = 77
    about._choose(browser, identity, "Japanese maple")
    before = browser.about(identity)
    _age(database_connection, 91)
    wikipedia.pages["en", "Japanese maple"] = 4242
    wikipedia.text = "Another article."
    step()
    assert browser.about(identity)["article"]["introduction"] == before["article"]["introduction"]
    assert browser.about(identity)["article"]["title"] == "Japanese maple"


@pytest.mark.parametrize(("status", "days"), [("unavailable", 7), ("not_found", 90)])
def test_no_answer_from_wikidata_is_not_the_same_as_no_article(
    step: Step, browser: _Browser, database_connection: Connection, status: str, days: int
) -> None:
    identity = browser.create("Acer palmatum")
    about._switch_on(browser)
    for key, outcome, reason in (
        ("wikidata", status, "no_match_found"),
        ("wikipedia", "not_found", "wikidata_item_missing"),
    ):
        about._sql(
            database_connection,
            "INSERT INTO enrichment_source_states "
            "(identity_id, source_key, status, reason_code, checked_at) "
            f"VALUES ('{identity}', '{key}', '{outcome}', '{reason}', now())",
        )

    def looked_up_after(age: int) -> bool:
        about._sql(
            database_connection,
            f"UPDATE enrichment_source_states SET checked_at = now() - interval '{age}d'",
        )
        with Session(bind=database_connection) as database:
            return next_due(database, now=datetime.now(UTC)) is not None

    assert not looked_up_after(days - 1)
    assert looked_up_after(days + 1)


def test_without_wikidata_an_unknown_species_waits_for_it(
    step: Step, browser: _Browser, wikipedia: _Wikipedia, database_connection: Connection
) -> None:
    identity = browser.create("Acer palmatum")
    about._switch_on(browser)
    about._sql(
        database_connection,
        "UPDATE application_settings SET disabled_enrichment_sources = '{wikidata}'",
    )
    assert step() == IDLE_SECONDS
    assert _state(browser, identity)["status"] is None
    about._sql(
        database_connection, "UPDATE application_settings SET disabled_enrichment_sources = '{}'"
    )
    assert step() == PAUSE_SECONDS
    assert len(wikipedia.calls) == 1


def test_a_service_that_kept_refusing_is_left_alone_for_a_day(
    step: Step, browser: _Browser, wikipedia: _Wikipedia, database_connection: Connection
) -> None:
    refused = browser.create("Acer palmatum")
    browser.create("Acer rubrum")
    about._switch_on(browser)
    insert = (
        "INSERT INTO enrichment_source_states "
        "(identity_id, source_key, status, reason_code, checked_at) "
        f"VALUES ('{refused}', 'wikipedia', 'unavailable', 'rate_limited', now())"
    )
    about._sql(database_connection, insert)
    assert step() == IDLE_SECONDS  # Also when a restart has forgotten the pause.
    about._sql(
        database_connection,
        "UPDATE enrichment_source_states SET checked_at = now() - interval '25h'",
    )
    assert step() == PAUSE_SECONDS


def test_a_failure_stops_the_round_and_the_species_waits_a_week(
    step: Step, browser: _Browser, wikipedia: _Wikipedia, database_connection: Connection
) -> None:
    about._switch_on(browser)
    identity = browser.create("Acer palmatum")
    _age(database_connection, 91)
    before = browser.about(identity)
    wikipedia.failure = httpx.Response(404)
    assert step() == IDLE_SECONDS
    assert browser.about(identity) == before
    asked = len(wikipedia.calls)

    wikipedia.failure = None
    assert step() == IDLE_SECONDS
    assert len(wikipedia.calls) == asked
    about._sql(
        database_connection,
        "UPDATE enrichment_source_states SET checked_at = now() - interval '8d'",
    )
    assert step() == PAUSE_SECONDS
    assert len(wikipedia.calls) == asked + 1


def test_nothing_is_asked_while_a_service_wants_a_pause(
    step: Step, browser: _Browser, wikipedia: _Wikipedia
) -> None:
    browser.create("Acer palmatum")
    about._switch_on(browser)
    online_client._start_cooldown("en.wikipedia.org", "1200")
    assert 1190 < step() <= 1200
    assert wikipedia.calls == []


def test_switched_off_and_excluded_species_are_left_alone(
    step: Step, browser: _Browser, wikipedia: _Wikipedia, database_connection: Connection
) -> None:
    identity = browser.create("Acer palmatum")
    about._switch_on(browser)
    about._sql(
        database_connection,
        "INSERT INTO enrichment_source_states (identity_id, source_key, excluded) "
        f"VALUES ('{identity}', 'wikipedia', true)",
    )
    assert step() == IDLE_SECONDS
    about._sql(database_connection, "UPDATE enrichment_source_states SET excluded = false")
    about._sql(
        database_connection,
        "UPDATE application_settings SET disabled_enrichment_sources = '{wikipedia}'",
    )
    assert step() == IDLE_SECONDS
    assert wikipedia.calls == []


def test_the_daily_share_the_order_and_species_without_an_article(
    step: Step,
    browser: _Browser,
    database_connection: Connection,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    first, second = (browser.create(name) for name in ("Acer palmatum", "Acer rubrum"))
    about._switch_on(browser)
    now = datetime.now(UTC)

    def due(moment: datetime = now) -> UUID | None:
        with Session(bind=database_connection) as database:
            found = next_due(database, now=moment)
            return found.identity_id if found is not None else None

    def checked(identity: str, status: str, ago: timedelta) -> None:
        about._sql(
            database_connection,
            f"DELETE FROM enrichment_source_states WHERE identity_id = '{identity}'",
        )
        about._sql(
            database_connection,
            "INSERT INTO enrichment_source_states (identity_id, source_key, status, checked_at) "
            f"VALUES ('{identity}', 'wikipedia', '{status}', '{(now - ago).isoformat()}')",
        )

    # Never looked up comes before looked up long ago.
    checked(first, "linked", timedelta(days=30))
    assert due() == UUID(second)
    checked(second, "not_found", timedelta(days=89))
    assert due() == UUID(first)
    checked(first, "not_found", timedelta(days=1, minutes=1))
    assert due() is None
    checked(second, "not_found", timedelta(days=91))
    assert due() == UUID(second)

    monkeypatch.setattr(article_round, "SPECIES_PER_DAY", 1)
    assert due() == UUID(second)
    checked(first, "not_found", timedelta(hours=23))
    assert due() is None
    assert due(now + timedelta(hours=2)) == UUID(second)
