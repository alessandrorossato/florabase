"""TAXONOMY-005: harmless edits never outdate a WFO link, and safe refreshes are automatic."""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from pathlib import Path
from time import monotonic, sleep
from typing import Any, cast
from uuid import UUID, uuid7

import pytest
from sqlalchemy import Connection, Engine, text
from sqlalchemy.orm import Session
from test_taxonomy import META, SECOND, SPECIES, SYNONYM, data

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import OperatorSynonymCreate
from florabase.botanical_identities.service import add_operator_synonym, sync_common_name_cache
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.service import background_session_factory_dependency
from florabase.main import app
from florabase.native_range_enrichment.service import identity_snapshot
from florabase.taxonomy import auto_refresh, service
from florabase.taxonomy.api import source_dependency
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyConfirmMethod, TaxonomyLinkWrite
from florabase.taxonomy.snapshot import build_index
from florabase.taxonomy.source import WfoSource

from .test_supplier_api import authenticated_browser as authenticated_browser
from .test_taxonomy import request

pytestmark = pytest.mark.integration


@pytest.fixture
def source(tmp_path: Path) -> WfoSource:
    index = tmp_path / "wfo.sqlite"
    build_index(index, *data(), META)
    return WfoSource(index)


@pytest.fixture(autouse=True)
def _fresh_process_state() -> Iterator[None]:
    auto_refresh.reset_examined()
    yield
    auto_refresh.reset_examined()


def _linked(
    database: Session,
    source: WfoSource,
    name: str = "Genus species",
    taxon_id: str = SPECIES,
    *,
    cultivar: str | None = None,
    method: TaxonomyConfirmMethod | None = None,
) -> BotanicalIdentity:
    identity = BotanicalIdentity(scientific_name=name, cultivar_name=cultivar)
    database.add(identity)
    database.flush()
    service.confirm(
        database,
        identity.id,
        TaxonomyLinkWrite(
            source_taxon_id=taxon_id,
            checksum=META.checksum,
            expected_version=None,
            identity_updated_at=identity.updated_at,
        ),
        source,
        method=method,
    )
    return identity


def _edit_evidence(database: Session, identity_id: UUID, *, drop_snapshot: bool = True) -> None:
    """Make the evidence look like it was saved before TAXONOMY-005."""
    link = database.get(WfoLink, identity_id)
    assert link is not None
    evidence = dict(link.evidence)
    if drop_snapshot:
        evidence.pop("identity_scientific_name")
        evidence.pop("identity_cultivar_name")
    link.evidence = evidence
    database.flush()


def _other_release(database: Session, identity_id: UUID) -> None:
    link = database.get(WfoLink, identity_id)
    assert link is not None
    saved = cast(dict[str, Any], link.evidence["source"])
    link.evidence = {**link.evidence, "source": {**saved, "checksum": "0" * 64}}
    database.flush()


def _stale(database: Session, identity: BotanicalIdentity) -> bool:
    link = database.get(WfoLink, identity.id)
    assert link is not None
    return service.link_response(link, identity).stale


def _session(connection: Connection) -> Session:
    return Session(
        bind=connection, join_transaction_mode="create_savepoint", expire_on_commit=False
    )


def test_common_names_and_synonyms_keep_the_link_but_a_rename_does_not(
    database_connection: Connection, source: WfoSource
) -> None:
    with _session(database_connection) as database:
        identity = _linked(database, source)
        before = identity.updated_at
        identity.common_name = "Garden flower"
        identity.updated_at = before + timedelta(seconds=5)
        database.flush()
        sync_common_name_cache(database, identity)
        add_operator_synonym(
            database, identity.id, OperatorSynonymCreate(scientific_name="Genus oldname")
        )
        database.flush()
        assert identity.updated_at != before
        assert not _stale(database, identity)

        identity.cultivar_name = "Red"
        database.flush()
        assert _stale(database, identity)


def test_refresh_applies_only_safe_links_once_and_keeps_method_and_audit(
    database_connection: Connection, source: WfoSource
) -> None:
    with _session(database_connection) as database:
        legacy = _linked(database, source, method="catalog_selection")
        _edit_evidence(database, legacy.id)
        legacy.updated_at += timedelta(seconds=5)
        renamed = _linked(database, source, "Genus second", SECOND)
        _edit_evidence(database, renamed.id)
        renamed.scientific_name = "Genus unknown"
        renamed.updated_at += timedelta(seconds=5)
        cultivar = _linked(
            database, source, "Genus second", SECOND, cultivar="Blue", method="catalog_selection"
        )
        _other_release(database, cultivar.id)
        recultivated = _linked(database, source, "Genus second", SECOND, cultivar="Green")
        recultivated.cultivar_name = "Yellow"
        unlinked = BotanicalIdentity(scientific_name="Genus species", cultivar_name="Loose")
        database.add(unlinked)
        database.flush()
        excluded = _linked(database, source, "Genus second", SECOND, cultivar="Kept")
        _other_release(database, excluded.id)
        database.add(
            EnrichmentSourceState(identity_id=excluded.id, source_key="wfo", excluded=True)
        )
        database.commit()
        ids = [i.id for i in (legacy, renamed, cultivar, recultivated, unlinked, excluded)]
        versions = {i: link.version for i in ids if (link := database.get(WfoLink, i))}

        assert not _stale(database, legacy)
        assert _stale(database, renamed)
        assert auto_refresh.auto_refresh_safe_links(database, source, None, identity_ids=ids) == 2
        assert auto_refresh.auto_refresh_safe_links(database, source, None, identity_ids=ids) == 0

        links = {i: database.get(WfoLink, i, populate_existing=True) for i in ids}
        refreshed = links[legacy.id]
        assert refreshed is not None
        assert refreshed.version == versions[legacy.id]  # Only the names were added.
        assert refreshed.evidence["identity_scientific_name"] == "Genus species"
        assert refreshed.evidence["method"] == "catalog_selection"
        assert "last_recheck" not in refreshed.evidence
        moved = links[cultivar.id]
        assert moved is not None
        assert moved.version != versions[cultivar.id]
        assert moved.evidence["method"] == "catalog_selection"
        audit = cast(dict[str, Any], moved.evidence["last_recheck"])
        assert audit["wfo_version"] == META.version
        assert cast(dict[str, Any], moved.evidence["source"])["checksum"] == META.checksum
        assert moved.evidence["identity_cultivar_name"] == "Blue"
        for untouched in (renamed, recultivated, excluded):
            kept = links[untouched.id]
            assert kept is not None
            assert kept.version == versions[untouched.id]
        assert links[unlinked.id] is None
        assert _stale(database, recultivated)


def test_refresh_never_edits_the_identity_or_outdates_its_wcvp_link(
    database_connection: Connection, source: WfoSource
) -> None:
    with _session(database_connection) as database:
        legacy = _linked(database, source)
        _edit_evidence(database, legacy.id)
        outdated = _linked(database, source, cultivar="Blue")
        _other_release(database, outdated.id)
        identities = [legacy, outdated]
        for identity in identities:
            identity.authorship = None  # As on links confirmed before authorship autofill.
        database.commit()
        for item in identities:
            database.refresh(item)
        before = {item.id: identity_snapshot(item) for item in identities}

        assert (
            auto_refresh.auto_refresh_safe_links(
                database, source, None, identity_ids=[item.id for item in identities]
            )
            == 2
        )
        for item in identities:
            database.refresh(item)
            assert item.authorship is None
            # A WCVP link is stale as soon as this snapshot differs.
            assert identity_snapshot(item) == before[item.id]


def test_local_names_synonyms_and_incomplete_evidence_on_postgresql(
    database_connection: Connection, source: WfoSource
) -> None:
    with _session(database_connection) as database:
        local = _linked(database, source, "Local name")
        _edit_evidence(database, local.id)
        null_name = _linked(database, source, "Genus second", SECOND, cultivar="Null")
        link = cast(WfoLink, database.get(WfoLink, null_name.id))
        link.evidence = {**link.evidence, "identity_scientific_name": None}
        synonym = _linked(database, source, "Old species", SYNONYM)
        _other_release(database, synonym.id)
        broken = _linked(database, source, "Genus second", SECOND, cultivar="Broken")
        link = cast(WfoLink, database.get(WfoLink, broken.id))
        link.evidence = {**link.evidence, "source": None}
        database.commit()
        ids = [local.id, null_name.id, synonym.id, broken.id]

        assert auto_refresh.auto_refresh_safe_links(database, source, None, identity_ids=ids) == 4
        for identity, taxon_id in (
            (local, SPECIES),
            (null_name, SECOND),
            (synonym, SYNONYM),
            (broken, SECOND),
        ):
            link = cast(WfoLink, database.get(WfoLink, identity.id, populate_existing=True))
            assert link.external_id == taxon_id
            assert link.evidence["identity_scientific_name"] == identity.scientific_name
            assert not _stale(database, identity)


def test_tree_request_backfills_old_links_after_the_response(
    database_connection: Connection, authenticated_browser: tuple[str, str], source: WfoSource
) -> None:
    runs: list[Session] = []

    @contextmanager
    def factory() -> Iterator[Session]:
        with _session(database_connection) as database:
            runs.append(database)
            yield database

    with _session(database_connection) as database:
        identity = _linked(database, source)
        _edit_evidence(database, identity.id)
        database.commit()

    app.dependency_overrides[source_dependency] = lambda: source
    app.dependency_overrides[background_session_factory_dependency] = lambda: factory
    try:
        cookie, _csrf = authenticated_browser
        status, _, _ = request("GET", "/api/v1/explore/taxonomy/tree", headers={"cookie": cookie})
    finally:
        app.dependency_overrides.pop(source_dependency, None)
        app.dependency_overrides.pop(background_session_factory_dependency, None)
    assert status == 200
    assert len(runs) == 1
    with _session(database_connection) as database:
        link = database.get(WfoLink, identity.id)
        assert link is not None
        assert link.evidence["identity_scientific_name"] == "Genus species"


def test_concurrent_rename_wins_over_the_automatic_refresh(
    database_engine: Engine, source: WfoSource
) -> None:
    with Session(database_engine, expire_on_commit=False) as database, database.begin():
        identity = _linked(database, source, cultivar=f"Race {uuid7()}")
        _edit_evidence(database, identity.id)
        identity_id = identity.id
        version = cast(WfoLink, database.get(WfoLink, identity_id)).version
    try:
        with Session(database_engine) as editor, ThreadPoolExecutor(max_workers=1) as executor:
            row = editor.get(BotanicalIdentity, identity_id)
            assert row is not None
            row.scientific_name = "Genus renamed"
            editor.flush()  # Holds the row lock until commit.

            def refresh() -> int:
                with Session(database_engine) as worker:
                    return auto_refresh.auto_refresh_safe_links(
                        worker, source, None, identity_ids=[identity_id]
                    )

            result = executor.submit(refresh)
            deadline = monotonic() + 10.0
            blocked = False
            while not blocked and not result.done() and monotonic() < deadline:
                with database_engine.connect() as probe:
                    blocked = bool(
                        probe.execute(
                            text(
                                "SELECT count(*) FROM pg_stat_activity "
                                "WHERE cardinality(pg_blocking_pids(pid)) > 0"
                            )
                        ).scalar_one()
                    )
                sleep(0.02)
            assert blocked
            editor.commit()
            assert result.result(timeout=10) == 0
        with Session(database_engine) as check:
            link = check.get(WfoLink, identity_id)
            assert link is not None
            assert link.version == version
            assert "identity_scientific_name" not in link.evidence
    finally:
        with database_engine.begin() as connection:
            connection.execute(
                text("DELETE FROM wfo_links WHERE identity_id = :id"), {"id": identity_id}
            )
            connection.execute(
                text("DELETE FROM botanical_identities WHERE id = :id"), {"id": identity_id}
            )
