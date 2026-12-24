import asyncio
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid7

import httpx
import pytest
from support.mvt_builder import tile

from florabase.core.config import CookieMode, Environment, Settings
from florabase.external_botany import occurrence_grid
from florabase.external_botany.legacy_cleanup import cleanup_legacy_tile_cache
from florabase.external_botany.model import ExternalTaxonLink, OccurrenceDensityGrid
from florabase.external_botany.occurrence_grid import (
    BUCKET_THRESHOLDS,
    MAX_STORED_JSON_BYTES,
    OnlineSourcesDisabledError,
    bucket_for_count,
    buckets_from_thresholds,
    build_density_grid,
    read,
    refresh,
)
from florabase.external_botany.provider import (
    GbifBotanicalProvider,
    ProviderError,
    ProviderRateLimitedError,
    ProviderResponseError,
)

FIXTURES = Path(__file__).parent / "fixtures" / "gbif"
WELWITSCHIA = (FIXTURES / "welwitschia_mirabilis_1_1_1.mvt").read_bytes()
EMPTY_QUADRANT_BODY = (FIXTURES / "empty_quadrant_epsg3857.400.txt").read_bytes()


def settings() -> Settings:
    return Settings(
        _env_file=None,
        environment=Environment.TEST,
        database_url="postgresql+psycopg://test:test@db/test",
        cookie_mode=CookieMode.SECURE,
        cors_origins=[],
        canonical_origin=None,
    )


def link() -> ExternalTaxonLink:
    now = datetime.now(UTC)
    return ExternalTaxonLink(
        identity_scientific_name="Welwitschia mirabilis",
        id=uuid7(),
        botanical_identity_id=uuid7(),
        provider="gbif",
        external_id="5BX2Q",
        scientific_name="Welwitschia mirabilis",
        canonical_name="Welwitschia mirabilis",
        rank="SPECIES",
        taxonomic_status="ACCEPTED",
        linked_at=now,
        last_refreshed_at=now,
        last_refresh_attempt_at=now,
    )


def saved_row(*, fetched_at: datetime | None = None) -> OccurrenceDensityGrid:
    fetched = fetched_at or datetime.now(UTC)
    return OccurrenceDensityGrid(
        id=uuid7(),
        provider="gbif",
        external_taxon_id="5BX2Q",
        checklist_key="7ddf754f-d193-4cc9-b351-99906754a03b",
        taxon_scientific_name="Welwitschia mirabilis",
        total_matching_records=1539,
        eligible_mapped_records=1011,
        projection="EPSG:3857",
        grid_resolution=512,
        cell_count=1,
        bucket_thresholds=list(BUCKET_THRESHOLDS),
        bounds=[-15.0, 11.95, -14.6, 12.66],
        cells={"1": [141841], "2": [], "3": [], "4": [], "5": []},
        fetched_at=fetched,
        last_refresh_attempt_at=fetched,
        refresh_error=None,
    )


@pytest.mark.parametrize(
    ("count", "level"),
    [(1, 1), (5, 1), (6, 2), (25, 2), (26, 3), (100, 3), (101, 4), (500, 4), (501, 5), (10**6, 5)],
)
def test_bucket_edges(count: int, level: int) -> None:
    assert bucket_for_count(count) == level


def test_bucket_ranges_are_contiguous_and_open_ended() -> None:
    buckets = buckets_from_thresholds(BUCKET_THRESHOLDS)
    assert [(b.level, b.min_count, b.max_count) for b in buckets] == [
        (1, 1, 5),
        (2, 6, 25),
        (3, 26, 100),
        (4, 101, 500),
        (5, 501, None),
    ]


def test_live_fixture_maps_to_expected_regional_cells() -> None:
    grid = build_density_grid({(1, 1): WELWITSCHIA, (0, 0): None, (1, 0): None, (0, 1): None})

    assert grid.resolution == 512
    assert grid.cell_count == 21
    # Square (272..288, 336..352) in tile (1, 1): local (17, 21) -> global (273, 277), count 20.
    assert 277 * 512 + 273 in grid.cells["2"]
    assert grid.bounds is not None
    south, west, north, east = grid.bounds
    assert -40 < south < north < 0
    assert 0 < west < east < 25
    assert sum(len(indices) for indices in grid.cells.values()) == 21
    assert all(indices == sorted(indices) for indices in grid.cells.values())


def test_cell_bounds_match_web_mercator_rows() -> None:
    grid = build_density_grid({(1, 1): tile([(272, 336, 20)])})
    assert grid.bounds == pytest.approx([-15.2842, 11.9531, -14.6048, 12.6563], abs=1e-3)


def test_tiles_are_stitched_and_buffer_squares_are_not_counted_twice() -> None:
    grid = build_density_grid(
        {
            (0, 0): tile([(0, 0, 3), (4096, 0, 900)]),  # second square lies in the right buffer
            (1, 0): tile([(0, 0, 900)]),
        }
    )
    assert grid.cell_count == 2
    assert grid.cells["1"] == [0]
    assert grid.cells["5"] == [256]


def test_coarsens_two_by_two_above_cell_cap() -> None:
    squares = [(x * 16, 0, 1) for x in range(4)] + [(x * 16, 16, 1) for x in range(4)]
    grid = build_density_grid({(0, 0): tile(squares)}, max_cells=4)

    assert grid.resolution == 256
    assert grid.cell_count == 2
    assert grid.cells["1"] == [0, 1]  # each merged cell sums 4 records: still class 1

    with pytest.raises(ProviderResponseError):
        build_density_grid({(0, 0): tile(squares)}, max_cells=1)


def test_storage_size_guard(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(occurrence_grid, "MAX_STORED_JSON_BYTES", 10)
    with pytest.raises(ProviderResponseError):
        build_density_grid({(0, 0): tile([(0, 0, 1), (16, 0, 1)])})
    assert MAX_STORED_JSON_BYTES == 256 * 1024


def test_malformed_tile_is_provider_response_error() -> None:
    with pytest.raises(ProviderResponseError):
        build_density_grid({(0, 0): b"\x1a\x05abc"})


def gbif_handler(
    *, eligible: int = 1011, empty_status: int = 400, calls: list[str] | None = None
) -> httpx.MockTransport:
    async def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request.url.path)
        if request.url.path == "/v1/occurrence/search":
            eligible_query = request.url.params.get("hasCoordinate") == "true"
            return httpx.Response(200, json={"count": eligible if eligible_query else 1539})
        if request.url.path == "/v2/map/occurrence/adhoc/1/1/1.mvt":
            return httpx.Response(200, content=WELWITSCHIA)
        if empty_status == 204:
            return httpx.Response(204)
        return httpx.Response(400, content=EMPTY_QUADRANT_BODY)

    return httpx.MockTransport(handler)


def fetch(provider: GbifBotanicalProvider, **kwargs: float) -> occurrence_grid._FetchedGridSnapshot:
    return asyncio.run(
        occurrence_grid._fetch_from_gbif(
            provider,
            "5BX2Q",
            tile_pacing_seconds=kwargs.get("pacing", 0.0),
            timeout_seconds=kwargs.get("timeout", 5.0),
        )
    )


@pytest.mark.parametrize("empty_status", [400, 204])
def test_fetch_uses_two_counts_and_four_tiles_with_empty_quadrants(empty_status: int) -> None:
    calls: list[str] = []
    provider = GbifBotanicalProvider(
        settings(), gbif_handler(empty_status=empty_status, calls=calls)
    )
    snapshot = fetch(provider)

    assert calls.count("/v1/occurrence/search") == 2
    assert sorted(path for path in calls if path.endswith(".mvt")) == [
        "/v2/map/occurrence/adhoc/1/0/0.mvt",
        "/v2/map/occurrence/adhoc/1/0/1.mvt",
        "/v2/map/occurrence/adhoc/1/1/0.mvt",
        "/v2/map/occurrence/adhoc/1/1/1.mvt",
    ]
    assert snapshot.total_matching_records == 1539
    assert snapshot.eligible_mapped_records == 1011
    assert snapshot.grid.cell_count == 21


def test_zero_eligible_short_circuits_to_two_requests() -> None:
    calls: list[str] = []
    provider = GbifBotanicalProvider(settings(), gbif_handler(eligible=0, calls=calls))
    snapshot = fetch(provider)

    assert calls == ["/v1/occurrence/search", "/v1/occurrence/search"]
    assert snapshot.grid.cell_count == 0
    assert snapshot.grid.bounds is None
    assert snapshot.grid.cells == {str(level): [] for level in range(1, 6)}


def test_fetch_timeout_becomes_provider_error() -> None:
    async def slow(_: httpx.Request) -> httpx.Response:
        await asyncio.sleep(1)
        return httpx.Response(200, json={"count": 1})

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(slow))
    with pytest.raises(ProviderError, match="timed out"):
        fetch(provider, timeout=0.05)


def test_concurrent_refreshes_for_one_taxon_share_one_fetch() -> None:
    calls: list[str] = []
    provider = GbifBotanicalProvider(settings(), gbif_handler(calls=calls))

    async def both() -> list[occurrence_grid._FetchedGridSnapshot]:
        return list(
            await asyncio.gather(
                *(
                    occurrence_grid._fetch_from_gbif(
                        provider, "5BX2Q", tile_pacing_seconds=0.01, timeout_seconds=5.0
                    )
                    for _ in range(2)
                )
            )
        )

    first, second = asyncio.run(both())
    assert first is second
    assert len(calls) == 6


def test_refresh_is_refused_with_no_request_when_online_sources_are_off() -> None:
    calls: list[str] = []
    provider = GbifBotanicalProvider(settings(), gbif_handler(calls=calls))
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=False),
        pytest.raises(OnlineSourcesDisabledError),
    ):
        asyncio.run(refresh(MagicMock(), provider, link()))
    assert calls == []


def test_failed_refresh_keeps_saved_grid_and_records_error() -> None:
    saved = saved_row()
    previous_fetch = saved.fetched_at

    async def limited(_: httpx.Request) -> httpx.Response:
        return httpx.Response(429)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(limited))
    database = MagicMock()
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=True),
        patch.object(occurrence_grid, "_get_row", return_value=saved),
    ):
        response = asyncio.run(refresh(database, provider, link()))

    assert response.refresh_error == ProviderRateLimitedError.code
    assert response.fetched_at == previous_fetch
    assert response.grid is not None
    assert response.grid.cell_count == 1
    assert saved.last_refresh_attempt_at >= previous_fetch
    database.flush.assert_called_once()

    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=True),
        patch.object(occurrence_grid, "_get_row", return_value=None),
        pytest.raises(ProviderRateLimitedError),
    ):
        asyncio.run(refresh(MagicMock(), provider, link()))


def test_read_is_local_and_reports_staleness_and_cell_omission() -> None:
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=False),
        patch.object(occurrence_grid, "_get_row", return_value=None),
    ):
        empty = read(MagicMock(), link())
    assert empty.online_sources_enabled is False
    assert empty.grid is None
    assert empty.summary is None
    assert empty.stale is False

    old = saved_row(fetched_at=datetime.now(UTC) - timedelta(days=31))
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=True),
        patch.object(occurrence_grid, "_get_row", return_value=old),
    ):
        stale = read(MagicMock(), link(), include_cells=False)
    assert stale.stale is True
    assert stale.grid is not None
    assert stale.grid.cells is None
    assert stale.summary is not None
    assert stale.summary.eligible_mapped_records == 1011


def test_legacy_cleanup_removes_only_known_cache_files(tmp_path: Path) -> None:
    objects = tmp_path / "objects"
    objects.mkdir()
    (objects / "keep.jpg").write_bytes(b"photo")
    cache = tmp_path / "occurrence-cache-v1"
    cache.mkdir()
    (cache / f"{'a' * 64}.{'b' * 32}.3.4.2.tile").write_bytes(b"png")
    (cache / ".writing-123").write_bytes(b"")
    (cache / ".lock").write_bytes(b"")

    assert cleanup_legacy_tile_cache(tmp_path) == 3
    assert not cache.exists()
    assert (objects / "keep.jpg").exists()
    assert cleanup_legacy_tile_cache(tmp_path) == 0


def test_legacy_cleanup_keeps_unknown_entries_and_refuses_symlinks(tmp_path: Path) -> None:
    cache = tmp_path / "occurrence-cache-v1"
    cache.mkdir()
    (cache / ".lock").write_bytes(b"")
    (cache / "notes.txt").write_bytes(b"mine")
    (cache / "nested").mkdir()
    target = tmp_path / "target.txt"
    target.write_bytes(b"x")
    os.symlink(target, cache / f"{'c' * 64}.{'d' * 32}.1.0.0.tile")

    assert cleanup_legacy_tile_cache(tmp_path) == 1
    assert (cache / "notes.txt").exists()
    assert (cache / "nested").is_dir()
    assert target.exists()

    linked_root = tmp_path / "linked-root"
    linked_root.symlink_to(tmp_path)
    assert cleanup_legacy_tile_cache(linked_root) == 0
    other = tmp_path / "elsewhere"
    other.mkdir()
    (other / ".lock").write_bytes(b"")
    root = tmp_path / "root"
    root.mkdir()
    (root / "occurrence-cache-v1").symlink_to(other)
    assert cleanup_legacy_tile_cache(root) == 0
    assert (other / ".lock").exists()
