"""The About tab against PostgreSQL: saving, notes, merge, delete, migration (ENRICHMENT-009)."""

from __future__ import annotations

import json
from contextlib import AbstractContextManager
from pathlib import Path
from typing import Any
from uuid import UUID, uuid7

import httpx
import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, func, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from florabase.species_articles.model import IdentityArticle, IdentityNotes, SpeciesArticle

from .. import test_online_enrichment_sources as online
from ..test_supplier_api import ORIGIN
from ..test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration

request = online.request


class _Wikipedia:
    """Answers the article calls; everything else goes to the shared online fake."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.revision = 100
        self.text = "Acer palmatum is a tree.\n\n== Uses ==\nGardens and <b>bonsai</b>."
        self.failure: httpx.Response | None = None
        self._rest = online._full_online_transport([])

    def transport(self) -> httpx.MockTransport:
        def handler(req: httpx.Request) -> httpx.Response:
            if req.url.path != "/w/api.php" or req.url.host != "en.wikipedia.org":
                return self._rest.handler(req)  # type: ignore[return-value]
            self.calls.append(req)
            if self.failure is not None:
                return self.failure
            page = {
                "pageid": 4242,
                "title": "Acer palmatum",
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
        assert browser.about(before) == {"article": None, "species_level": False, "notes": None}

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

        # A cultivar reads the same saved article: no second request in the same day.
        cultivar = browser.create("Acer palmatum", "Osakazuki")
        shared = browser.about(cultivar)
        assert shared["article"] == article
        assert shared["species_level"] is True
        assert len(wikipedia.calls) == 1

        notes = browser.call(
            "PUT", f"/botanical-identities/{identity}/about/notes", {"text": "Mine <i>only</i>"}
        )["notes"]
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


def test_notes_need_an_identity_and_plain_text(
    browser: _Browser,
) -> None:
    identity = browser.create("Acer rubrum")
    path = f"/botanical-identities/{identity}/about/notes"
    assert browser.call("PUT", path, {"text": " Red. "})["notes"]["text"] == "Red."
    browser.call("PUT", path, {"text": "x" * 20_001}, 422)
    browser.call("PUT", path, {}, 422)
    assert browser.call("PUT", path, {"text": "  "})["notes"] is None
    browser.call("GET", f"/botanical-identities/{uuid7()}/about", expect=404)
    browser.call("PUT", f"/botanical-identities/{uuid7()}/about/notes", {"text": "x"}, 404)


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
            browser.call("PUT", f"/botanical-identities/{identity}/about/notes", {"text": note})
        usage = browser.call("GET", f"/botanical-identities/{duplicate}/usage")
        kinds = {group["kind"]: group["disposition"] for group in usage["groups"]}
        assert kinds["identity_notes"] == "auto_purge"

        _merge(browser, duplicate, survivor)
        about = browser.about(survivor)
        assert about["notes"]["text"] == "By the gate.\n\nFrom Kyoto."
        assert about["article"]["title"] == "Acer palmatum"
        assert browser.about(duplicate) == {
            "article": None,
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
                    botanical_identity_id=UUID(alone), language="en", article_id=copy["id"]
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
        browser.call("PUT", f"/botanical-identities/{identity}/about/notes", {"text": text_value})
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
