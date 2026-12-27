"""The About tab against PostgreSQL: saving, notes, merge, delete, migration (ENRICHMENT-009)."""

from __future__ import annotations

import json
from collections.abc import Callable
from contextlib import AbstractContextManager
from pathlib import Path
from typing import Any
from uuid import UUID, uuid7

import httpx
import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, delete, func, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from florabase.enrichment_sources import online_sources
from florabase.species_articles.fetch import fetch_article
from florabase.species_articles.model import IdentityArticle, IdentityNotes, SpeciesArticle
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.source import WfoMetadata

from .. import test_online_enrichment_sources as online
from ..test_supplier_api import ORIGIN
from ..test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration

request = online.request


GENUS_ITEM = {
    "claims": {
        "P7715": [{"mainsnak": {"datavalue": {"value": "wfo-4000000319", "type": "string"}}}]
    },
    "sitelinks": {"enwiki": {"title": "Acer (genus)"}},
}


class _Wikipedia:
    """Answers the article calls; everything else goes to the shared online fake."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.revision = 100
        self.text = "Acer palmatum is a tree.\n\n== Uses ==\nGardens and <b>bonsai</b>."
        self.failure: httpx.Response | None = None
        # Runs once, while an article is being downloaded.
        self.meanwhile: Callable[[], object] | None = None
        self.openings_failure: httpx.Response | None = None
        # Taxon openings asked for, and the articles besides the maple's.
        self.openings: list[httpx.Request] = []
        self.pages: dict[tuple[str, str], int] = {}
        self.sitelinks: dict[str, str] = {}
        self.language_failures: dict[str, list[httpx.Response]] = {}
        self._rest = online._full_online_transport([])

    def transport(self) -> httpx.MockTransport:
        def handler(req: httpx.Request) -> httpx.Response:
            params = req.url.params
            if req.url.host == "www.wikidata.org" and "P7715=wfo-4" in params.get("srsearch", ""):
                return httpx.Response(200, json={"query": {"search": [{"title": "Q42292"}]}})
            if params.get("ids") == "Q42292":
                return httpx.Response(200, json={"entities": {"Q42292": GENUS_ITEM}})
            if (
                req.url.host == "www.wikidata.org"
                and params.get("action") == "wbgetentities"
                and self.sitelinks
            ):
                response = self._rest.handler(req)
                assert isinstance(response, httpx.Response)
                data = response.json()
                for entity in data.get("entities", {}).values():
                    if isinstance(entity, dict) and isinstance(entity.get("sitelinks"), dict):
                        for lang, title in self.sitelinks.items():
                            entity["sitelinks"][f"{lang}wiki"] = {
                                "site": f"{lang}wiki",
                                "title": title,
                            }
                return httpx.Response(response.status_code, json=data)
            if req.url.path != "/w/api.php" or not req.url.host.endswith(".wikipedia.org"):
                return self._rest.handler(req)  # type: ignore[return-value]
            if "exintro" in params:
                self.openings.append(req)
                if self.openings_failure is not None:
                    return self.openings_failure
                page: dict[str, Any] = {
                    "title": "Acer (genus)",
                    "revisions": [{"revid": 7, "timestamp": "2026-11-02T08:15:00Z"}],
                    "extract": "Acer is a genus of trees. They are maples. There are many.",
                }
                return httpx.Response(200, json={"query": {"pages": [page]}})
            self.calls.append(req)
            if (meanwhile := self.meanwhile) is not None:
                self.meanwhile = None
                meanwhile()
            language, title = req.url.host.split(".")[0], params["titles"]
            if self.language_failures.get(language):
                return self.language_failures[language].pop(0)
            if self.failure is not None:
                return self.failure
            if (language, title) != ("en", "Acer palmatum") and (language, title) not in self.pages:
                missing = {"title": title, "missing": True}
                return httpx.Response(200, json={"query": {"pages": [missing]}})
            page = {
                "pageid": self.pages.get((language, title), 4242),
                "title": title,
                "revisions": [{"revid": self.revision, "timestamp": "2026-11-02T08:15:00Z"}],
                "extract": self.text,
            }
            return httpx.Response(200, json={"query": {"pages": [page]}})

        return httpx.MockTransport(handler)


class _Browser:
    def __init__(self, session: tuple[str, str]) -> None:
        cookie, csrf = session
        self._read = {"cookie": cookie, "origin": ORIGIN}
        self._write = self._read | {"x-csrf-token": csrf}

    def call(self, method: str, path: str, body: Any = None, expect: int = 200) -> Any:
        headers = self._read if method == "GET" else self._write
        status, _, payload = request(method, f"/api/v1{path}", body=body, headers=headers)
        assert status == expect, payload
        return payload

    def about(self, identity: str) -> Any:
        return self.call("GET", f"/botanical-identities/{identity}/about")

    def note(self, identity: str, text: str | None, expect: int = 200, **changes: Any) -> Any:
        stored = self.about(identity)["notes"]
        body = {"text": text, "expected_updated_at": stored and stored["updated_at"]} | changes
        path = f"/botanical-identities/{identity}/about/notes"
        return self.call("PUT", path, body, expect)

    def create(self, name: str, cultivar: str | None = None) -> str:
        body = {"scientific_name": name} | ({"cultivar_name": cultivar} if cultivar else {})
        return str(self.call("POST", "/botanical-identities", body, 201)["id"])


@pytest.fixture
def browser(authenticated_browser: tuple[str, str]) -> _Browser:
    return _Browser(authenticated_browser)


@pytest.fixture
def wikipedia() -> _Wikipedia:
    return _Wikipedia()


def _online(
    connection: Connection, tmp_path: Path, wikipedia: _Wikipedia
) -> AbstractContextManager[None]:
    return online._override_online(connection, tmp_path, wikipedia.transport(), [])


def _switch_on(browser: _Browser) -> None:
    browser.call("PUT", "/enrichment-sources/online", {"enabled": True})


def test_article_is_saved_refreshed_on_request_and_survives_a_failure(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        before = browser.create("Acer campestre")
        assert wikipedia.calls == []
        assert browser.about(before) == {
            "article": None,
            "other_articles": [],
            "languages": ["en"],
            "available_languages": [],
            "lineage": [],
            "species_level": False,
            "notes": None,
        }

        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        assert len(wikipedia.calls) == 1
        article = browser.about(identity)["article"]
        assert article["title"] == "Acer palmatum"
        assert article["introduction"] == "Acer palmatum is a tree."
        assert article["licence_label"] == "CC BY-SA 4.0"
        assert article["groups"] == [
            {
                "key": "uses",
                "health_caution": True,
                "sections": [{"heading": None, "depth": 1, "text": "Gardens and <b>bonsai</b>."}],
            }
        ]

        # A cultivar reads the same saved article: no second request.
        cultivar = browser.create("Acer palmatum", "Osakazuki")
        shared = browser.about(cultivar)
        assert shared["article"] == article
        assert shared["species_level"] is True
        assert len(wikipedia.calls) == 1

        notes = browser.note(identity, "Mine <i>only</i>")["notes"]
        wikipedia.revision, wikipedia.text = 101, "A better introduction."
        retry = f"/botanical-identities/{identity}/enrichment-sources/wikipedia/retry"
        browser.call("POST", retry)
        about = browser.about(identity)
        assert about["article"]["introduction"] == "A better introduction."
        assert about["article"]["groups"] == []
        assert about["notes"] == notes

        for failure in (
            httpx.Response(429, headers={"Retry-After": "60"}),
            httpx.Response(500),
        ):
            wikipedia.failure = failure
            browser.call("POST", retry)
            states = browser.call("GET", f"/botanical-identities/{identity}/enrichment-sources")[
                "sources"
            ]
            state = next(item for item in states if item["key"] == "wikipedia")
            assert (state["status"], state["reason_code"]) == ("unavailable", "rate_limited")
            assert browser.about(identity) == about


def _choose(
    browser: _Browser, identity: str, article: str | None, language: str = "en", expect: int = 200
) -> Any:
    path = f"/botanical-identities/{identity}/about/article"
    return browser.call("PUT", path, {"language": language, "article": article}, expect)


def test_a_picked_article_survives_refreshes_and_can_be_given_back(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.pages = {("en", "Japanese maple"): 77}
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        cultivar = browser.create("Acer palmatum", "Osakazuki")
        assert browser.about(identity)["article"]["chosen"] is False

        address = "https://en.wikipedia.org/wiki/Japanese_maple"
        article = _choose(browser, identity, address)["article"]
        assert (article["title"], article["chosen"]) == ("Japanese maple", True)
        # The other identity keeps the article it reads.
        assert browser.about(cultivar)["article"]["title"] == "Acer palmatum"

        wikipedia.revision, wikipedia.text = 101, "New text."
        refresh = f"/botanical-identities/{identity}/enrichment-sources/refresh"
        for path in (refresh, refresh.replace("refresh", "wikipedia/retry")):
            browser.call("POST", path)
        article = browser.about(identity)["article"]
        assert (article["title"], article["introduction"]) == ("Japanese maple", "New text.")
        assert article["chosen"] is True

        # A pick that cannot be used changes nothing.
        for typed, code in (
            ("No such page", "article_not_found"),
            ("a|b", "article_title_invalid"),
            ("https://fr.wikipedia.org/wiki/Olive", "article_language_not_configured"),
        ):
            assert code in json.dumps(_choose(browser, identity, typed, expect=409))
        wikipedia.failure = httpx.Response(500)
        assert "upstream_unavailable" in json.dumps(_choose(browser, identity, "Other", expect=503))
        wikipedia.failure = None
        assert browser.about(identity)["article"] == article

        # Back to the article Wikidata names: it is still saved for the cultivar.
        asked = len(wikipedia.calls)
        article = _choose(browser, identity, None)["article"]
        assert (article["title"], article["chosen"]) == ("Acer palmatum", False)
        assert len(wikipedia.calls) == asked
        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            assert session.scalars(select(SpeciesArticle.title)).all() == ["Acer palmatum"]

        _switch_off(browser)
        assert "online_disabled" in json.dumps(_choose(browser, identity, "Maple", expect=409))
        assert len(wikipedia.calls) == asked


def test_a_picked_article_needs_no_wikidata_and_follows_the_name(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.pages = {("en", "Japanese maple"): 77}
    with _online(database_connection, tmp_path, wikipedia):
        identity = browser.create("Acer campestre")
        other = browser.create("Acer negundo")
        _switch_on(browser)
        assert _choose(browser, identity, "Japanese maple")["article"]["chosen"] is True
        # A pick is found again by its title only, never because it is a pick.
        assert "article_not_found" in json.dumps(_choose(browser, other, "Olive", expect=409))
        assert browser.about(other)["article"] is None
        _names(browser, identity, scientific_name="Quercus robur")
        assert browser.about(identity)["article"] is None
        _names(browser, identity, scientific_name="Acer campestre")
        assert _choose(browser, identity, None)["article"] is None
        assert "article_not_found" in json.dumps(_choose(browser, identity, None, expect=409))


def test_another_language_is_offered_fetched_on_request_and_kept_up_to_date(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.pages = {("it", "Acero palmato"): 78}
    with _online(database_connection, tmp_path, wikipedia):
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        identity = browser.create("Acer palmatum")
        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            session.execute(
                text(
                    "UPDATE enrichment_source_states SET details = jsonb_set(details,"
                    " '{sitelinks,it}', '\"Acero palmato\"') WHERE source_key = 'wikidata'"
                )
            )
            session.commit()
        about = browser.about(identity)
        assert (about["available_languages"], about["other_articles"]) == (["it"], [])
        about = _choose(browser, identity, None, "it")
        assert about["article"]["language"] == "en"
        assert [(item["title"], item["chosen"]) for item in about["other_articles"]] == [
            ("Acero palmato", False)
        ]
        assert about["available_languages"] == []

        wikipedia.revision, wikipedia.text = 101, "New text."
        browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/wikipedia/retry")
        about = browser.about(identity)
        assert about["article"]["introduction"] == "New text."
        assert about["other_articles"][0]["introduction"] == "New text."


def _sql(connection: Connection, statement: str) -> None:
    with Session(connection, join_transaction_mode="create_savepoint") as session:
        session.execute(text(statement))
        session.commit()


def test_a_choice_made_during_a_refresh_is_kept(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.pages = {("en", "Japanese maple"): 77}
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        other = browser.create("Acer palmatum", "Osakazuki")
        _choose(browser, other, "Japanese maple")
        retry = f"/botanical-identities/{identity}/enrichment-sources/wikipedia/retry"
        # Picked while the automatic article is being downloaded.
        wikipedia.meanwhile = lambda: _sql(
            database_connection,
            "UPDATE identity_articles SET wikidata_item = NULL, article_id ="
            " (SELECT id FROM species_articles WHERE title = 'Japanese maple')"
            f" WHERE botanical_identity_id = '{identity}'",
        )
        browser.call("POST", retry)
        assert wikipedia.meanwhile is None
        article = browser.about(identity)["article"]
        assert (article["title"], article["chosen"]) == ("Japanese maple", True)
        # Given back while the picked article is being downloaded.
        wikipedia.meanwhile = lambda: _sql(
            database_connection,
            "UPDATE identity_articles SET wikidata_item = 'Q158476', article_id ="
            " (SELECT id FROM species_articles WHERE title = 'Acer palmatum')"
            f" WHERE botanical_identity_id = '{identity}'",
        )
        browser.call("POST", retry)
        assert wikipedia.meanwhile is None
        assert browser.about(identity)["article"]["chosen"] is False


def test_one_failing_article_does_not_stop_the_other_language(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.pages = {("en", "Japanese maple"): 77, ("it", "Acero giapponese"): 79}
    with _online(database_connection, tmp_path, wikipedia):
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        identity = browser.create("Acer palmatum")
        _choose(browser, identity, "Japanese maple")
        _choose(browser, identity, "Acero giapponese", "it")
        del wikipedia.pages[("en", "Japanese maple")]
        wikipedia.text = "New text."
        browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/wikipedia/retry")
        about = browser.about(identity)
        texts = {
            item["language"]: item["introduction"]
            for item in (about["article"], *about["other_articles"])
        }
        assert texts["it"] == "New text."
        assert texts["en"] != "New text."
        sources = browser.call("GET", f"/botanical-identities/{identity}/enrichment-sources")
        state = {item["key"]: item for item in sources["sources"]}["wikipedia"]
        assert (state["status"], state["reason_code"]) == ("not_found", "article_not_found")

        # A language taken out of the settings: its choice can still be given back.
        browser.call("PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en"]})
        asked = len(wikipedia.calls)
        about = _choose(browser, identity, None, "it")
        assert about["other_articles"] == []
        assert len(wikipedia.calls) == asked


def test_enrichment_010_saves_all_configured_languages_in_one_run(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.sitelinks = {"it": "Acero palmato"}
    wikipedia.pages = {("it", "Acero palmato"): 78}
    with _online(database_connection, tmp_path, wikipedia):
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        identity = browser.create("Acer palmatum")
        about = browser.about(identity)
        assert about["article"]["language"] == "en"
        assert [(item["language"], item["title"]) for item in about["other_articles"]] == [
            ("it", "Acero palmato")
        ]
        assert about["available_languages"] == []


def test_enrichment_010_added_language_is_offered_and_saved_on_refresh(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.sitelinks = {"it": "Acero palmato"}
    wikipedia.pages = {("it", "Acero palmato"): 78}
    with _online(database_connection, tmp_path, wikipedia):
        browser.call("PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en"]})
        identity = browser.create("Acer palmatum")
        asked = len(wikipedia.calls)
        assert asked == 1

        # Saving the setting does not start a bulk download; the new language is offered.
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        assert len(wikipedia.calls) == asked
        about = browser.about(identity)
        assert about["available_languages"] == ["it"]
        assert about["other_articles"] == []

        # The next refresh saves it.
        browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/refresh")
        about = browser.about(identity)
        assert about["available_languages"] == []
        assert [item["language"] for item in about["other_articles"]] == ["it"]


def test_enrichment_010_extra_language_failure_and_rate_limit(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.sitelinks = {"it": "Acero palmato"}
    wikipedia.pages = {("it", "Acero palmato"): 78}
    wikipedia.language_failures = {"it": [httpx.Response(500)]}
    with _online(database_connection, tmp_path, wikipedia):
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        identity = browser.create("Acer palmatum")
        sources = browser.call("GET", f"/botanical-identities/{identity}/enrichment-sources")
        state = {item["key"]: item for item in sources["sources"]}["wikipedia"]
        assert (state["status"], state["reason_code"]) == ("linked", None)
        about = browser.about(identity)
        assert about["article"]["language"] == "en"
        assert about["other_articles"] == []
        assert about["available_languages"] == ["it"]

        # rate_limited in an extra language is always reported so the job retries.
        wikipedia.language_failures = {"it": [httpx.Response(429, headers={"Retry-After": "60"})]}
        browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/refresh")
        sources = browser.call("GET", f"/botanical-identities/{identity}/enrichment-sources")
        state = {item["key"]: item for item in sources["sources"]}["wikipedia"]
        assert (state["status"], state["reason_code"]) == ("unavailable", "rate_limited")
        assert browser.about(identity)["available_languages"] == ["it"]


def test_enrichment_010_picked_article_in_second_language_survives_run(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.sitelinks = {"it": "Acero palmato"}
    wikipedia.pages = {("it", "Acero palmato"): 78, ("it", "Acero giapponese"): 79}
    with _online(database_connection, tmp_path, wikipedia):
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        identity = browser.create("Acer palmatum")
        _choose(browser, identity, "Acero giapponese", "it")
        browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/refresh")
        browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/wikipedia/retry")
        about = browser.about(identity)
        by_lang = {
            item["language"]: (item["title"], item["chosen"])
            for item in (about["article"], *about["other_articles"])
        }
        assert by_lang == {
            "en": ("Acer palmatum", False),
            "it": ("Acero giapponese", True),
        }


def test_enrichment_010_removed_language_hidden_unless_only_or_picked_and_returns_without_request(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.sitelinks = {"it": "Acero palmato"}
    wikipedia.pages = {("it", "Acero palmato"): 78, ("it", "Acero giapponese"): 79}
    with _online(database_connection, tmp_path, wikipedia):
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        identity = browser.create("Acer palmatum")
        asked = len(wikipedia.calls)
        assert asked == 2

        # Taking "it" out of the setting hides its automatic article without deleting it.
        browser.call("PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en"]})
        about = browser.about(identity)
        assert about["article"]["language"] == "en"
        assert about["other_articles"] == []

        # Putting "it" back shows the article again without any request.
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        about = browser.about(identity)
        assert [item["language"] for item in (about["article"], *about["other_articles"])] == [
            "en",
            "it",
        ]
        assert len(wikipedia.calls) == asked

        # When no configured language is saved, the removed language's article is still shown.
        browser.call("PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["de"]})
        about = browser.about(identity)
        assert about["article"] is not None
        assert {item["language"] for item in (about["article"], *about["other_articles"])} == {
            "en",
            "it",
        }

        # A picked article in a removed language is always returned.
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "it"]}
        )
        _choose(browser, identity, "Acero giapponese", "it")
        browser.call("PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en"]})
        about = browser.about(identity)
        assert [item["language"] for item in (about["article"], *about["other_articles"])] == [
            "it",
            "en",
        ]
        assert about["article"]["chosen"] is True


def test_enrichment_012_saved_german_article_is_grouped_with_health_caution(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.sitelinks = {"de": "Fächer-Ahorn"}
    wikipedia.pages = {("de", "Fächer-Ahorn"): 80}
    wikipedia.text = (
        "Der Fächer-Ahorn ist ein Baum.\n\n"
        "== Beschreibung ==\nEin Laubbaum.\n\n"
        "== Giftigkeit ==\nEnthält geringe Mengen.\n\n"
        "== Verbreitung ==\nOstasien.\n\n"
        "== Literatur ==\nEin Buch.\n"
    )
    with _online(database_connection, tmp_path, wikipedia):
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en", "de"]}
        )
        identity = browser.create("Acer palmatum")
        about = browser.about(identity)
        (article,) = about["other_articles"]
        assert article["language"] == "de"
        assert [(group["key"], group["health_caution"]) for group in article["groups"]] == [
            ("features", True),
            ("description", False),
            ("distribution", False),
        ]
        assert article["groups"][0]["sections"][0]["heading"] == "Giftigkeit"
        assert article["groups"][1]["sections"][0]["heading"] is None
        assert article["groups"][2]["sections"][0]["heading"] is None


def test_an_excluded_source_asks_nothing_for_a_choice(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        _sql(
            database_connection,
            "UPDATE enrichment_source_states SET excluded = true WHERE source_key = 'wikipedia'",
        )
        asked = len(wikipedia.calls)
        assert "online_disabled" in json.dumps(_choose(browser, identity, "Olive", expect=409))
        assert len(wikipedia.calls) == asked


def test_a_merge_keeps_the_article_the_owner_picked(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    wikipedia.pages = {("en", "Japanese maple"): 77, ("en", "Maple"): 78}
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        first = browser.create("Acer palmatum", "Osakazuki")
        second = browser.create("Acer palmatum", "Bloodgood")
        survivor = browser.create("Acer palmatum")
        assert browser.about(survivor)["article"]["chosen"] is False
        _choose(browser, first, "Japanese maple")
        _choose(browser, second, "Maple")
        for duplicate in (first, second):
            _merge(browser, duplicate, survivor)
            # Of two picked articles, the survivor's stays.
            article = browser.about(survivor)["article"]
            assert (article["title"], article["chosen"]) == ("Japanese maple", True)


def _link_wfo(connection: Connection, identity: str, name: str) -> None:
    taxa = [
        {
            "source_taxon_id": wfo_id,
            "parent_source_taxon_id": None,
            "scientific_name": taxon,
            "authorship": "",
            "rank": rank,
            "taxonomic_status": "accepted",
            "accepted_source_taxon_id": None,
        }
        for wfo_id, taxon, rank in (
            ("wfo-7000000538", "Sapindaceae", "family"),
            ("wfo-4000000319", "Acer", "genus"),
            ("wfo-0000514780", name, "species"),
        )
    ]
    evidence = {
        "source": WfoMetadata(retrieved_at="2026-10-09T14:48:29Z").model_dump(mode="json"),
        "taxon": taxa[-1],
        "classification": taxa,
        "identity_updated_at": "2026-12-01T00:00:00Z",
        "identity_scientific_name": name,
    }
    with Session(connection, join_transaction_mode="create_savepoint") as session:
        session.execute(delete(WfoLink).where(WfoLink.identity_id == UUID(identity)))
        session.add(
            WfoLink(identity_id=UUID(identity), external_id="wfo-0000514780", evidence=evidence)
        )
        session.commit()


def test_order_family_and_genus_are_described_once_and_shared(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        first = browser.create("Acer palmatum")
        second = browser.create("Acer palmatum", "Osakazuki")
        for identity in (first, second):
            _link_wfo(database_connection, identity, "Acer palmatum")
        _switch_on(browser)
        assert browser.about(first)["lineage"] == []
        for identity in (first, second):
            browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/refresh")
            assert browser.about(identity)["lineage"] == [
                {
                    "wfo_id": "wfo-7000000538",
                    "rank": "family",
                    "scientific_name": "Sapindaceae",
                    "asked": True,
                    "summaries": [],
                },
                {
                    "wfo_id": "wfo-4000000319",
                    "rank": "genus",
                    "scientific_name": "Acer",
                    "asked": True,
                    "summaries": [
                        {
                            "language": "en",
                            "title": "Acer (genus)",
                            "text": "Acer is a genus of trees. They are maples.",
                            "source_url": "https://en.wikipedia.org/wiki/Acer_(genus)",
                            "licence_label": "CC BY-SA 4.0",
                            "licence_url": "https://creativecommons.org/licenses/by-sa/4.0/",
                        }
                    ],
                },
            ]
        # The family without an article is remembered too, so nobody asks again.
        assert len(wikipedia.openings) == 1
        _switch_off(browser)
        _names(browser, first, scientific_name="Quercus robur")
        assert browser.about(first)["lineage"] == []


def test_a_failure_about_the_family_is_not_one_of_the_article(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        identity = browser.create("Acer palmatum")
        _link_wfo(database_connection, identity, "Acer palmatum")
        _switch_on(browser)
        wikipedia.openings_failure = httpx.Response(500)
        refresh = f"/botanical-identities/{identity}/enrichment-sources/refresh"
        browser.call("POST", refresh)
        about = browser.about(identity)
        assert (about["article"]["title"], about["lineage"]) == ("Acer palmatum", [])
        sources = browser.call("GET", f"/botanical-identities/{identity}/enrichment-sources")
        assert {item["key"]: item["status"] for item in sources["sources"]}["wikipedia"] == "linked"
        wikipedia.openings_failure = None
        browser.call("POST", refresh)
        assert len(browser.about(identity)["lineage"]) == 2
        # A taxon nobody asked about says so.
        _sql(database_connection, "DELETE FROM taxon_summaries WHERE title IS NULL")
        assert [item["asked"] for item in browser.about(identity)["lineage"]] == [False, True]


def test_notes_need_an_identity_and_plain_text(
    browser: _Browser,
) -> None:
    identity = browser.create("Acer rubrum")
    saved = browser.note(identity, " Red. ")["notes"]
    assert saved["text"] == "Red."
    # A second device that still shows the empty notes does not overwrite the first one.
    error = browser.note(identity, "Blue.", 409, expected_updated_at=None)
    assert "identity_notes_changed" in json.dumps(error)
    assert browser.about(identity)["notes"] == saved
    browser.note(identity, "x" * 20_001, 422)
    path = f"/botanical-identities/{identity}/about/notes"
    browser.call("PUT", path, {"text": "Without a version."}, 422)
    assert browser.note(identity, "  ")["notes"] is None
    browser.call("GET", f"/botanical-identities/{uuid7()}/about", expect=404)
    browser.call(
        "PUT",
        f"/botanical-identities/{uuid7()}/about/notes",
        {"text": "x", "expected_updated_at": None},
        404,
    )


def _names(browser: _Browser, identity: str, **changes: Any) -> None:
    stored = browser.call("GET", f"/botanical-identities/{identity}")
    body = {
        key: stored[key] for key in ("scientific_name", "cultivar_name", "authorship")
    } | changes
    browser.call("PUT", f"/botanical-identities/{identity}", body)


def test_a_renamed_identity_never_shows_the_old_species(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        assert browser.about(identity)["article"] is not None
        browser.call("PUT", "/enrichment-sources/online", {"enabled": False})
        _names(browser, identity, scientific_name="Quercus robur")
        assert browser.about(identity)["article"] is None
        # The same species under its old name again: the saved article is still right.
        _names(browser, identity, scientific_name="Acer palmatum")
        assert browser.about(identity)["article"] is not None


def _switch_off(browser: _Browser) -> None:
    browser.call("PUT", "/enrichment-sources/online", {"enabled": False})


def test_a_rename_offline_does_not_bring_the_old_item_back(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        assert browser.about(identity)["article"] is not None
        _switch_off(browser)
        _names(browser, identity, scientific_name="Quercus robur")
        _switch_on(browser)
        for key in ("wikipedia", "commons"):
            browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/{key}/retry")
            assert browser.about(identity)["article"] is None


def test_a_rename_online_does_not_follow_the_links_of_the_old_name(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        _names(browser, identity, scientific_name="Quercus robur")
        assert browser.about(identity)["article"] is None


def test_another_wikidata_item_drops_the_article_of_the_first(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            # As if the article had been found before the WFO link was corrected.
            session.execute(text("UPDATE identity_articles SET wikidata_item = 'Q1'"))
            session.commit()
        wikipedia.failure = httpx.Response(500)
        browser.call("POST", f"/botanical-identities/{identity}/enrichment-sources/wikidata/retry")
        assert browser.about(identity)["article"] is None


def test_a_correction_and_a_merge_do_not_revive_a_hidden_article(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        corrected = browser.create("Acer palmatum")
        duplicate = browser.create("Acer palmatum", "Osakazuki")
        _switch_off(browser)
        _names(browser, corrected, scientific_name="Quercus robur")
        _names(browser, duplicate, scientific_name="Quercus petraea", cultivar_name=None)
        browser.call(
            "POST",
            f"/botanical-identities/{corrected}/reconciliation/correct-name",
            {
                "scientific_name": "Quercus pedunculata",
                "cultivar_name": None,
                "source_provider": "operator",
                "identity_updated_at": browser.call("GET", f"/botanical-identities/{corrected}")[
                    "updated_at"
                ],
            },
        )
        assert browser.about(corrected)["article"] is None
        survivor = browser.create("Quercus cerris")
        _merge(browser, duplicate, survivor)
        assert browser.about(survivor)["article"] is None


def test_an_accepted_name_correction_keeps_the_article(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        browser.call(
            "POST",
            f"/botanical-identities/{identity}/reconciliation/correct-name",
            {
                "scientific_name": "Acer amoenum",
                "cultivar_name": None,
                "source_provider": "operator",
                "identity_updated_at": browser.call("GET", f"/botanical-identities/{identity}")[
                    "updated_at"
                ],
            },
        )
        assert browser.about(identity)["article"]["title"] == "Acer palmatum"


def test_an_old_article_is_reused_until_the_owner_asks(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            session.execute(text("UPDATE species_articles SET retrieved_at = '2026-01-01Z'"))
            session.commit()
        wikipedia.revision, wikipedia.text = 101, "New text."
        browser.create("Acer palmatum", "Osakazuki")
        assert len(wikipedia.calls) == 1
        assert browser.about(identity)["article"]["introduction"] == "Acer palmatum is a tree."

        refresh = f"/botanical-identities/{identity}/enrichment-sources/refresh"
        browser.call("POST", refresh)
        assert browser.about(identity)["article"]["introduction"] == "New text."
        browser.call("POST", refresh)
        assert len(wikipedia.calls) == 2


def test_an_identity_that_changed_during_the_download_keeps_out_of_it(
    database_connection: Connection,
    browser: _Browser,
    wikipedia: _Wikipedia,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    def renamed_meanwhile(*args: Any, **kwargs: Any) -> Any:
        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            session.execute(text("UPDATE botanical_identities SET scientific_name = 'Acer novum'"))
            session.commit()
        return fetch_article(*args, **kwargs)

    monkeypatch.setattr(online_sources, "fetch_article", renamed_meanwhile)
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        identity = browser.create("Acer palmatum")
        assert browser.about(identity)["article"] is None
        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            assert session.scalar(select(func.count()).select_from(SpeciesArticle)) == 0


def _merge(browser: _Browser, duplicate: str, survivor: str, expect: int = 200) -> Any:
    def updated(identity: str) -> str:
        return str(browser.call("GET", f"/botanical-identities/{identity}")["updated_at"])

    return browser.call(
        "POST",
        f"/botanical-identities/{duplicate}/reconciliation/merge-duplicate",
        {
            "survivor_identity_id": survivor,
            "duplicate_updated_at": updated(duplicate),
            "survivor_updated_at": updated(survivor),
            "profile_resolution": "keep_survivor",
        },
        expect,
    )


def test_merge_moves_notes_and_article_and_delete_removes_them(
    database_connection: Connection, browser: _Browser, wikipedia: _Wikipedia, tmp_path: Path
) -> None:
    with _online(database_connection, tmp_path, wikipedia):
        _switch_on(browser)
        duplicate = browser.create("Acer palmatum")
        survivor = browser.create("Acer japonicum")
        for identity, note in ((duplicate, "From Kyoto."), (survivor, "By the gate.")):
            browser.note(identity, note)
        usage = browser.call("GET", f"/botanical-identities/{duplicate}/usage")
        kinds = {group["kind"]: group["disposition"] for group in usage["groups"]}
        assert kinds["identity_notes"] == "auto_purge"

        _merge(browser, duplicate, survivor)
        about = browser.about(survivor)
        assert about["notes"]["text"] == "By the gate.\n\nFrom Kyoto."
        assert about["article"]["title"] == "Acer palmatum"
        assert browser.about(duplicate) == {
            "article": None,
            "other_articles": [],
            "languages": ["en"],
            "available_languages": [],
            "lineage": [],
            "species_level": False,
            "notes": None,
        }

        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            assert session.scalar(select(func.count()).select_from(IdentityNotes)) == 1

        alone = browser.create("Acer rubrum")
        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            article = session.scalars(select(SpeciesArticle)).one()
            copy = {
                column.key: getattr(article, column.key)
                for column in SpeciesArticle.__table__.columns
            } | {"id": uuid7(), "page_id": 9}
            session.add(SpeciesArticle(**copy))
            session.flush()
            session.add(
                IdentityArticle(
                    botanical_identity_id=UUID(alone),
                    language="en",
                    article_id=copy["id"],
                    scientific_name="Acer rubrum",
                    wikidata_item="Q2",
                )
            )
            session.commit()
        browser.call("DELETE", f"/botanical-identities/{alone}", expect=204)
        with Session(database_connection, join_transaction_mode="create_savepoint") as session:
            assert session.scalars(select(SpeciesArticle.page_id)).all() == [4242]


def test_merge_refuses_notes_that_do_not_fit(browser: _Browser) -> None:
    duplicate, survivor = browser.create("Acer rubrum"), browser.create("Acer saccharum")
    for identity in (duplicate, survivor):
        text_value = identity + "x" * 15_000
        browser.note(identity, text_value)
    error = _merge(browser, duplicate, survivor, expect=409)
    assert "identity_notes_too_long" in json.dumps(error)
    assert browser.about(duplicate)["notes"] is not None


def test_migration_0064_up_down_and_refusal(database_engine: Engine) -> None:
    config = Config("alembic.ini")
    tables = {"species_articles", "identity_articles", "identity_notes"}
    command.downgrade(config, "20261220_0063")
    try:
        with database_engine.connect() as connection:
            assert tables.isdisjoint(inspect(connection).get_table_names())
        command.upgrade(config, "20261224_0064")
        identity = uuid7()
        with database_engine.begin() as connection:
            assert tables <= set(inspect(connection).get_table_names())
            connection.execute(
                text(
                    "INSERT INTO botanical_identities (id, scientific_name, created_at, updated_at)"
                    " VALUES (:id, 'Acer migrationtest', now(), now())"
                ),
                {"id": identity},
            )
            insert = text(
                "INSERT INTO identity_notes (botanical_identity_id, text, updated_at)"
                " VALUES (:id, :text, now())"
            )
            with pytest.raises(IntegrityError), connection.begin_nested():
                connection.execute(insert, {"id": identity, "text": "  "})
            connection.execute(insert, {"id": identity, "text": "Keep me"})
        with pytest.raises(RuntimeError, match="1 identity note"):
            command.downgrade(config, "20261220_0063")
        with database_engine.begin() as connection:
            connection.execute(
                text("DELETE FROM botanical_identities WHERE id = :id"), {"id": identity}
            )
        command.downgrade(config, "20261220_0063")
    finally:
        command.upgrade(config, "head")


def test_migration_0065_keeps_wikidata_links_and_drops_picks(database_engine: Engine) -> None:
    config = Config("alembic.ini")
    identity, kept, picked = uuid7(), uuid7(), uuid7()
    try:
        with database_engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO botanical_identities (id, scientific_name, created_at, updated_at)"
                    " VALUES (:id, 'Acer migrationtest', now(), now())"
                ),
                {"id": identity},
            )
            for article, language, item in ((kept, "en", "Q1"), (picked, "it", None)):
                connection.execute(
                    text(
                        "INSERT INTO species_articles (id, language, page_id, title, revision_id,"
                        " revision_at, retrieved_at, source_url, licence_label, licence_url, lead,"
                        " sections) VALUES (:id, :language, 990001, 'T', 1, now(), now(),"
                        " 'https://x', 'L', 'https://l', '', '[]')"
                    ),
                    {"id": article, "language": language},
                )
                connection.execute(
                    text(
                        "INSERT INTO identity_articles VALUES"
                        " (:identity, :language, :article, 'Acer migrationtest', :item)"
                    ),
                    {"identity": identity, "language": language, "article": article, "item": item},
                )
            half = text(
                "INSERT INTO taxon_summaries (wfo_id, language, scientific_name, title,"
                " retrieved_at) VALUES ('wfo-4000000001', 'en', 'Acer', 'Maple', now())"
            )
            with pytest.raises(IntegrityError), connection.begin_nested():
                connection.execute(half)
        command.downgrade(config, "20261224_0064")
        with database_engine.connect() as connection:
            assert "taxon_summaries" not in inspect(connection).get_table_names()
            assert connection.scalars(text("SELECT id FROM species_articles")).all() == [kept]
            assert connection.scalars(text("SELECT article_id FROM identity_articles")).all() == [
                kept
            ]
    finally:
        command.upgrade(config, "head")
        with database_engine.begin() as connection:
            connection.execute(
                text("DELETE FROM botanical_identities WHERE id = :id"), {"id": identity}
            )
            connection.execute(text("DELETE FROM species_articles WHERE page_id = 990001"))
