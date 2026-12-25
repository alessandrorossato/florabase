import asyncio
from collections.abc import Awaitable, Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, cast
from uuid import uuid7

import httpx
import pytest
from sqlalchemy import Connection, Engine, delete, func, select
from sqlalchemy.orm import Session

from florabase.auth.service import bootstrap_owner
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.core.config import CookieMode, Environment, Settings, get_settings
from florabase.db.session import get_database_session
from florabase.external_botany.api import get_provider
from florabase.external_botany.model import (
    ExternalProviderCache,
    ExternalTaxonLink,
    OccurrenceDensityGrid,
)
from florabase.external_botany.provider import GbifBotanicalProvider, ProviderError
from florabase.external_botany.service import (
    _taxon_key,
    confirm_link,
    confirm_match,
    get_link,
    link_outdated,
)
from florabase.main import app

pytestmark = pytest.mark.integration

PASSWORD = "correct horse battery staple"
WELWITSCHIA_TILE = (
    Path(__file__).parents[1] / "fixtures" / "gbif" / "welwitschia_mirabilis_1_1_1.mvt"
).read_bytes()
ORIGIN = "https://florabase.example"


def settings() -> Settings:
    return Settings.model_validate(
        {
            "environment": Environment.TEST,
            "database_url": "postgresql+psycopg://unused",
            "canonical_origin": ORIGIN,
            "cookie_mode": CookieMode.SECURE,
            "botanical_cache_ttl_seconds": 3600,
        }
    )


class StubGbifProvider:
    provider_id = "gbif"

    def __init__(self) -> None:
        self.search_calls = 0
        self.taxon_calls = 0
        self.fail_taxon = False
        self.occurrence_count_calls: list[tuple[str, bool]] = []
        self.occurrence_tile_calls: list[tuple[str, int, int, int]] = []
        self.fail_occurrences = False

    async def search_payload(self, query: str) -> dict[str, object]:
        self.search_calls += 1
        return self._payload("A1", query)

    async def taxon_payload(self, scientific_name: str) -> dict[str, object]:
        self.taxon_calls += 1
        if self.fail_taxon:
            raise ProviderError("fixture outage")
        external_id = "B2" if scientific_name.endswith("B2") else "A1"
        return self._payload(external_id, scientific_name)

    async def occurrence_count(self, external_id: str, *, eligible: bool) -> int:
        self.occurrence_count_calls.append((external_id, eligible))
        if self.fail_occurrences:
            raise ProviderError("fixture outage")
        return 1011 if eligible else 1539

    async def occurrence_mvt_tile(
        self, external_id: str, z: int, x: int, y: int, *, square_size: int = 16
    ) -> bytes | None:
        self.occurrence_tile_calls.append((external_id, z, x, y))
        if (z, x, y) in {(2, 2, 2), (3, 4, 4), (4, 8, 8)}:
            return WELWITSCHIA_TILE
        return None

    def normalize_search(self, payload: dict[str, object]) -> list[Any]:
        from florabase.external_botany.provider import GbifBotanicalProvider

        return GbifBotanicalProvider(settings()).normalize_search(payload)

    def normalize_taxon(self, payload: dict[str, object], expected_external_id: str) -> Any:
        from florabase.external_botany.provider import GbifBotanicalProvider

        return GbifBotanicalProvider(settings()).normalize_taxon(payload, expected_external_id)

    @staticmethod
    def _payload(external_id: str, name: str) -> dict[str, object]:
        return {
            "usage": {
                "key": external_id,
                "name": name,
                "canonicalName": name,
                "authorship": "L.",
                "rank": "SPECIES",
                "status": "ACCEPTED",
            },
            "classification": [
                {"key": "P", "name": "Plantae", "rank": "KINGDOM"},
                {"key": "F", "name": "Testaceae", "rank": "FAMILY"},
            ],
            "diagnostics": {"matchType": "EXACT", "confidence": 99},
        }


@pytest.fixture
def external_api(
    database_connection: Connection,
) -> Iterator[tuple[httpx.ASGITransport, StubGbifProvider]]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        bootstrap_owner(database, "owner", PASSWORD, "Florabase Owner")
        database.commit()

    def database_override() -> Iterator[Session]:
        with Session(
            bind=database_connection, join_transaction_mode="create_savepoint"
        ) as database:
            try:
                yield database
                database.commit()
            except Exception:
                database.rollback()
                raise

    provider = StubGbifProvider()
    app.dependency_overrides[get_database_session] = database_override
    app.dependency_overrides[get_settings] = settings
    app.dependency_overrides[get_provider] = lambda: provider
    try:
        yield httpx.ASGITransport(app=app), provider
    finally:
        app.dependency_overrides.clear()


def test_authenticated_explicit_link_cache_refresh_replace_and_unlink(
    external_api: tuple[httpx.ASGITransport, StubGbifProvider],
    database_connection: Connection,
) -> None:
    transport, provider = external_api

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=transport, base_url=ORIGIN) as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"login_name": "owner", "password": PASSWORD},
                headers={"Origin": ORIGIN},
            )
            assert login.status_code == 200
            csrf = login.json()["csrf_token"]
            mutation_headers = {"Origin": ORIGIN, "X-CSRF-Token": csrf}
            created = await client.post(
                "/api/v1/botanical-identities",
                json={
                    "scientific_name": "Operator name",
                    "cultivar_name": "Operator cultivar",
                    "common_name": "Operator common name",
                },
                headers=mutation_headers,
            )
            assert created.status_code == 201
            identity_id = created.json()["id"]
            base = f"/api/v1/botanical-identities/{identity_id}"

            assert (await client.get(f"{base}/external-taxon-link")).json() is None
            first_search = await client.get(
                f"{base}/external-taxa/search", params={"query": "Operator name"}
            )
            second_search = await client.get(
                f"{base}/external-taxa/search", params={"query": "Operator name"}
            )
            assert first_search.status_code == second_search.status_code == 200
            assert first_search.json()["candidates"][0]["external_id"] == "A1"
            assert second_search.json()["from_cache"] is True
            assert provider.search_calls == 1
            assert (await client.get(f"{base}/external-taxon-link")).json() is None

            without_csrf = await client.put(
                f"{base}/external-taxon-link",
                json={"external_id": "A1", "scientific_name": "Provider name A1"},
            )
            assert without_csrf.status_code == 403
            arbitrary_url = await client.put(
                f"{base}/external-taxon-link",
                json={
                    "external_id": "A1",
                    "scientific_name": "Provider name A1",
                    "provider_url": "http://127.0.0.1",
                },
                headers=mutation_headers,
            )
            assert arbitrary_url.status_code == 422

            linked = await client.put(
                f"{base}/external-taxon-link",
                json={"external_id": "A1", "scientific_name": "Provider name A1"},
                headers=mutation_headers,
            )
            assert linked.status_code == 200
            assert linked.json()["provider"] == "gbif"
            assert linked.json()["provider_url"] == "https://www.gbif.org/species/A1"

            # R5: linking a taxon and reading the saved grid never contact GBIF maps.
            grid = await client.get(f"{base}/occurrence-map/grid")
            assert grid.status_code == 200
            assert grid.json()["grid"] is None
            assert grid.headers["cache-control"] == "private, no-store"
            assert provider.occurrence_count_calls == []
            assert provider.occurrence_tile_calls == []
            for retired in (
                "occurrence-map/summary",
                "occurrence-map/tiles/2/1/3.png",
                "occurrence-map/cache",
            ):
                assert (await client.get(f"{base}/{retired}")).status_code == 404

            replaced = await client.put(
                f"{base}/external-taxon-link",
                json={"external_id": "B2", "scientific_name": "Provider name B2"},
                headers=mutation_headers,
            )
            assert replaced.status_code == 200
            assert replaced.json()["external_id"] == "B2"

            provider.fail_taxon = True
            refreshed = await client.post(
                f"{base}/external-taxon-link/refresh", headers=mutation_headers
            )
            assert refreshed.status_code == 200
            assert refreshed.json()["external_id"] == "B2"
            assert refreshed.json()["refresh_error"] == "provider_unavailable"

            unchanged = (await client.get(base)).json()
            assert unchanged["scientific_name"] == "Operator name"
            assert unchanged["cultivar_name"] == "Operator cultivar"
            assert unchanged["common_name"] == "Operator common name"

            removed = await client.delete(f"{base}/external-taxon-link", headers=mutation_headers)
            assert removed.status_code == 204
            assert (await client.get(f"{base}/external-taxon-link")).json() is None
            assert (await client.get(f"{base}/occurrence-map/grid")).status_code == 409
            assert provider.occurrence_count_calls == []

        async with httpx.AsyncClient(transport=transport, base_url=ORIGIN) as anonymous:
            assert (
                await anonymous.get(
                    "/api/v1/botanical-identities/01900000-0000-7000-8000-000000000001/external-taxon-link"
                )
            ).status_code == 401
            assert (
                await anonymous.get(
                    "/api/v1/botanical-identities/01900000-0000-7000-8000-000000000001/occurrence-map/grid"
                )
            ).status_code == 401

    asyncio.run(scenario())

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        assert database.scalar(select(func.count()).select_from(ExternalTaxonLink)) == 0
        assert database.scalar(select(func.count()).select_from(ExternalProviderCache)) == 3
        identity = database.scalar(select(BotanicalIdentity))
        assert identity is not None
        assert identity.scientific_name == "Operator name"


def test_concurrent_confirmations_converge_on_one_link_and_cache_row(
    database_engine: Engine,
) -> None:
    identity_id = uuid7()
    with Session(database_engine) as database:
        database.add(BotanicalIdentity(id=identity_id, scientific_name="Concurrent identity"))
        database.commit()

    def worker(external_id: str) -> None:
        with Session(database_engine) as database:
            asyncio.run(
                confirm_link(
                    database,
                    cast(GbifBotanicalProvider, StubGbifProvider()),
                    identity_id,
                    external_id,
                    f"Provider name {external_id}",
                    3600,
                )
            )
            database.commit()

    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(worker, external_id) for external_id in ("A1", "B2")]
            for future in futures:
                future.result()

        with Session(database_engine) as database:
            links = database.scalars(
                select(ExternalTaxonLink).where(
                    ExternalTaxonLink.botanical_identity_id == identity_id
                )
            ).all()
            assert len(links) == 1
            assert links[0].external_id in {"A1", "B2"}
            assert (
                database.scalar(
                    select(func.count())
                    .select_from(ExternalProviderCache)
                    .where(
                        ExternalProviderCache.resource_key.in_(
                            (
                                _taxon_key("A1", "Provider name A1"),
                                _taxon_key("B2", "Provider name B2"),
                            )
                        )
                    )
                )
                == 2
            )
    finally:
        with Session(database_engine) as database:
            database.execute(
                delete(ExternalProviderCache).where(
                    ExternalProviderCache.resource_key.in_(
                        (
                            _taxon_key("A1", "Provider name A1"),
                            _taxon_key("B2", "Provider name B2"),
                        )
                    )
                )
            )
            identity = database.get(BotanicalIdentity, identity_id)
            if identity is not None:
                database.delete(identity)
            database.commit()


def enable_online_sources(database_connection: Connection, enabled: bool) -> None:
    from sqlalchemy.dialects.postgresql import insert

    from florabase.application_settings.model import ApplicationSettings

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        database.execute(
            insert(ApplicationSettings)
            .values(id=1, default_label_preset="medium", online_enrichment_enabled=enabled)
            .on_conflict_do_update(
                index_elements=["id"], set_={"online_enrichment_enabled": enabled}
            )
        )
        database.commit()


def test_density_grid_is_explicit_gated_durable_shared_and_pruned(
    external_api: tuple[httpx.ASGITransport, StubGbifProvider],
    database_connection: Connection,
) -> None:
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import update

    transport, provider = external_api

    async def scenario() -> None:
        async with httpx.AsyncClient(transport=transport, base_url=ORIGIN) as client:
            assert (
                await client.get(f"/api/v1/botanical-identities/{uuid7()}/occurrence-map/grid")
            ).status_code == 401
            login = await client.post(
                "/api/v1/auth/login",
                json={"login_name": "owner", "password": PASSWORD},
                headers={"Origin": ORIGIN},
            )
            headers = {"Origin": ORIGIN, "X-CSRF-Token": login.json()["csrf_token"]}
            bases = []
            for name in ("Grid identity", "Grid cultivar"):
                created = await client.post(
                    "/api/v1/botanical-identities", json={"scientific_name": name}, headers=headers
                )
                base = f"/api/v1/botanical-identities/{created.json()['id']}"
                linked = await client.put(
                    f"{base}/external-taxon-link",
                    json={"external_id": "A1", "scientific_name": "Provider A1"},
                    headers=headers,
                )
                assert linked.status_code == 200
                bases.append(base)
            first, second = (f"{base}/occurrence-map/grid" for base in bases)

            empty = (await client.get(first)).json()
            assert empty["grid"] is None
            assert empty["online_sources_enabled"] is False
            assert (await client.post(first)).status_code == 403  # no CSRF

            enable_online_sources(database_connection, False)
            refused = await client.post(first, headers=headers)
            assert refused.status_code == 409
            assert refused.json()["detail"]["code"] == "online_sources_disabled"
            assert provider.occurrence_count_calls == []
            assert provider.occurrence_tile_calls == []

            enable_online_sources(database_connection, True)
            loaded = await client.post(first, headers=headers)
            assert loaded.status_code == 200
            body = loaded.json()
            assert body["summary"]["total_matching_records"] == 1539
            assert body["summary"]["eligible_mapped_records"] == 1011
            assert "~28 km" in body["summary"]["binning"]
            assert body["grid"]["resolution"] == 1024
            assert body["grid"]["cell_count"] > 0
            assert body["finer_data_available"] is False
            assert body["refresh_error"] is None
            assert len(provider.occurrence_tile_calls) == 24
            saved_cell_count = body["grid"]["cell_count"]

            # Shared by both identities linked to A1; a light read omits cells.
            light = (await client.get(second, params={"include_cells": "false"})).json()
            assert light["grid"]["cell_count"] == saved_cell_count
            assert light["grid"]["cells"] is None

            with Session(
                bind=database_connection, join_transaction_mode="create_savepoint"
            ) as database:
                database.execute(
                    update(OccurrenceDensityGrid).values(
                        fetched_at=datetime.now(UTC) - timedelta(days=31)
                    )
                )
                database.commit()
            assert (await client.get(first)).json()["stale"] is True

            # A failed refresh keeps the saved grid and records the error.
            provider.fail_occurrences = True
            retained = await client.post(first, headers=headers)
            assert retained.status_code == 200
            assert retained.json()["refresh_error"] == "provider_unavailable"
            assert retained.json()["grid"]["cell_count"] == saved_cell_count
            assert (await client.get(first)).json()["refresh_error"] == "provider_unavailable"
            provider.fail_occurrences = False

            # Offline (Online sources off) the saved grid still renders.
            enable_online_sources(database_connection, False)
            offline = (await client.get(second)).json()
            assert offline["online_sources_enabled"] is False
            assert offline["grid"]["cell_count"] == saved_cell_count

            # R3: replacing one identity's link keeps the grid the other identity still uses.
            replaced = await client.put(
                f"{bases[0]}/external-taxon-link",
                json={"external_id": "B2", "scientific_name": "Provider B2"},
                headers=headers,
            )
            assert replaced.status_code == 200
            assert (await client.get(first)).json()["grid"] is None
            assert (await client.get(second)).json()["grid"]["cell_count"] == saved_cell_count

            # Replacing the last reference prunes the grid in the same transaction.
            replaced = await client.put(
                f"{bases[1]}/external-taxon-link",
                json={"external_id": "B2", "scientific_name": "Provider B2"},
                headers=headers,
            )
            assert replaced.status_code == 200
            with Session(
                bind=database_connection, join_transaction_mode="create_savepoint"
            ) as database:
                assert database.scalar(select(func.count()).select_from(OccurrenceDensityGrid)) == 0

            # Clear and unlink also remove the grid; clear needs CSRF.
            enable_online_sources(database_connection, True)
            assert (await client.post(second, headers=headers)).status_code == 200
            assert (await client.delete(second)).status_code == 403
            assert (await client.delete(second, headers=headers)).status_code == 204
            assert (await client.get(second)).json()["grid"] is None
            assert (await client.post(second, headers=headers)).status_code == 200
            for base, expected in ((bases[1], ["B2"]), (bases[0], [])):
                removed = await client.delete(f"{base}/external-taxon-link", headers=headers)
                assert removed.status_code == 204
                with Session(
                    bind=database_connection, join_transaction_mode="create_savepoint"
                ) as database:
                    remaining = database.scalars(select(OccurrenceDensityGrid)).all()
                    assert [row.external_taxon_id for row in remaining] == expected

    asyncio.run(scenario())


Scenario = Callable[[httpx.AsyncClient, dict[str, str]], Awaitable[None]]


def run(transport: httpx.ASGITransport, scenario: Scenario) -> None:
    async def main() -> None:
        async with httpx.AsyncClient(transport=transport, base_url=ORIGIN) as client:
            login = await client.post(
                "/api/v1/auth/login",
                headers={"Origin": ORIGIN},
                json={"login_name": "owner", "password": PASSWORD},
            )
            headers = {"Origin": ORIGIN, "X-CSRF-Token": login.json()["csrf_token"]}
            await scenario(client, headers)

    asyncio.run(main())


async def linked_identity(client: httpx.AsyncClient, headers: dict[str, str], name: str) -> str:
    created = await client.post(
        "/api/v1/botanical-identities", headers=headers, json={"scientific_name": name}
    )
    assert created.status_code == 201, created.text
    base = f"/api/v1/botanical-identities/{created.json()['id']}"
    linked = await client.put(
        f"{base}/external-taxon-link",
        headers=headers,
        json={"external_id": "A1", "scientific_name": name},
    )
    assert linked.status_code == 200, linked.text
    return base


async def rename(client: httpx.AsyncClient, headers: dict[str, str], base: str, name: str) -> None:
    current = (await client.get(base)).json()
    renamed = await client.put(
        base,
        headers=headers,
        json={
            "scientific_name": name,
            "cultivar_name": current["cultivar_name"],
            "common_name": current["common_name"],
        },
    )
    assert renamed.status_code == 200, renamed.text


def test_after_a_rename_the_old_species_map_is_not_shown(
    database_connection: Connection,
    external_api: tuple[httpx.ASGITransport, StubGbifProvider],
) -> None:
    transport, _provider = external_api

    async def scenario(client: httpx.AsyncClient, headers: dict[str, str]) -> None:
        base = await linked_identity(client, headers, "Acer palmatum")
        grid = f"{base}/occurrence-map/grid"
        # On only for the map: creating or renaming would start the background lookups.
        enable_online_sources(database_connection, True)
        assert (await client.post(grid, headers=headers)).status_code == 200
        enable_online_sources(database_connection, False)
        await rename(client, headers, base, "Quercus robur")
        link = (await client.get(f"{base}/external-taxon-link")).json()
        assert (link["scientific_name"], link.get("needs_review")) == ("Acer palmatum", True)
        for response in (await client.get(grid), await client.post(grid, headers=headers)):
            assert response.status_code == 409
            assert response.json()["detail"]["code"] == "external_taxon_link_outdated"
        # The old name again: the link was confirmed for it.
        await rename(client, headers, base, "Acer palmatum")
        assert (await client.get(f"{base}/external-taxon-link")).json()["needs_review"] is False
        assert (await client.get(grid)).status_code == 200

    run(transport, scenario)


def test_a_correction_keeps_the_link_and_a_new_confirmation_settles_a_rename(
    external_api: tuple[httpx.ASGITransport, StubGbifProvider],
) -> None:
    transport, _provider = external_api

    async def scenario(client: httpx.AsyncClient, headers: dict[str, str]) -> None:
        base = await linked_identity(client, headers, "Acer palmatum")

        async def needs_review() -> bool:
            return bool((await client.get(f"{base}/external-taxon-link")).json()["needs_review"])

        async def correct(name: str) -> None:
            corrected = await client.post(
                f"{base}/reconciliation/correct-name",
                headers=headers,
                json={
                    "scientific_name": name,
                    "cultivar_name": None,
                    "source_provider": "operator",
                    "identity_updated_at": (await client.get(base)).json()["updated_at"],
                },
            )
            assert corrected.status_code == 200, corrected.text

        # The accepted name of the same species: the link stays confirmed.
        await correct("Acer amoenum")
        assert not await needs_review()
        # Another species, and then its accepted name: the link is still the old one.
        await rename(client, headers, base, "Quercus robur")
        assert await needs_review()
        await correct("Quercus pedunculata")
        assert await needs_review()
        # The owner looks at the link and confirms it for the present name.
        confirmed = await client.put(
            f"{base}/external-taxon-link",
            headers=headers,
            json={"external_id": "A1", "scientific_name": "Acer palmatum"},
        )
        assert confirmed.status_code == 200
        assert not await needs_review()

    run(transport, scenario)


def test_an_automatic_match_never_wins_over_a_rename_or_the_owners_choice(
    database_connection: Connection,
) -> None:
    provider = cast(GbifBotanicalProvider, StubGbifProvider())

    def candidate(name: str) -> Any:
        return provider.normalize_taxon(StubGbifProvider._payload("A1", name), "A1")

    def match(database: Session, identity: BotanicalIdentity, checked: str) -> bool:
        return asyncio.run(
            confirm_match(database, provider, identity.id, candidate(checked), checked, 3600)
        )

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        identity = BotanicalIdentity(id=uuid7(), scientific_name="Quercus robur")
        database.add(identity)
        database.flush()
        # The lookup was for the name the identity had when it started.
        assert not match(database, identity, "Acer palmatum")
        assert get_link(database, identity.id) is None

        assert match(database, identity, "Quercus robur")
        link = get_link(database, identity.id)
        assert link is not None
        assert link.identity_scientific_name == "Quercus robur"

        # Renamed, and the owner confirmed a taxon of another name before the lookup ended.
        identity.scientific_name = "Tilia cordata"
        database.flush()
        assert link_outdated(link, identity)
        asyncio.run(confirm_link(database, provider, identity.id, "B2", "Owner choice B2", 3600))
        assert match(database, identity, "Tilia cordata")
        link = get_link(database, identity.id)
        assert link is not None
        assert (link.external_id, link.identity_scientific_name) == ("B2", "Tilia cordata")

        # GBIF's own name is the present one: a corrected spelling needs no review.
        link.canonical_name = "Tilia platyphyllos"
        identity.scientific_name = "Tilia platyphyllos"
        database.flush()
        assert not link_outdated(link, identity)


def test_a_merge_moves_the_link_that_is_right_for_the_survivor(
    external_api: tuple[httpx.ASGITransport, StubGbifProvider],
) -> None:
    transport, _provider = external_api

    async def scenario(client: httpx.AsyncClient, headers: dict[str, str]) -> None:
        survivor = await linked_identity(client, headers, "Acer palmatum")
        await rename(client, headers, survivor, "Quercus robur")
        created = await client.post(
            "/api/v1/botanical-identities",
            headers=headers,
            json={"scientific_name": "Quercus robur", "cultivar_name": "Concordia"},
        )
        duplicate = f"/api/v1/botanical-identities/{created.json()['id']}"
        linked = await client.put(
            f"{duplicate}/external-taxon-link",
            headers=headers,
            json={"external_id": "B2", "scientific_name": "Quercus B2"},
        )
        assert linked.status_code == 200
        ids = [base.rsplit("/", 1)[1] for base in (duplicate, survivor)]
        merged = await client.post(
            f"{duplicate}/reconciliation/merge-duplicate",
            headers=headers,
            json={
                "survivor_identity_id": ids[1],
                "duplicate_updated_at": (await client.get(duplicate)).json()["updated_at"],
                "survivor_updated_at": (await client.get(survivor)).json()["updated_at"],
            },
        )
        assert merged.status_code == 200, merged.text
        link = (await client.get(f"{survivor}/external-taxon-link")).json()
        assert (link["external_id"], link["needs_review"]) == ("B2", False)

    run(transport, scenario)
