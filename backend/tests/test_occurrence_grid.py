import asyncio
import math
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
    DEFAULT_GRID_RESOLUTION,
    FINER_DATA_THRESHOLD_CELLS,
    MAX_CONCURRENT_TILE_REQUESTS,
    MAX_STORED_JSON_BYTES,
    REFRESH_TIMEOUT_SECONDS,
    OnlineSourcesDisabledError,
    binning_label_for_resolution,
    bucket_for_count,
    buckets_from_thresholds,
    build_density_grid,
    finer_data_available,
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


def saved_row(
    *,
    fetched_at: datetime | None = None,
    resolution: int = 512,
    cell_count: int = 1,
    cells: dict[str, list[int]] | None = None,
) -> OccurrenceDensityGrid:
    fetched = fetched_at or datetime.now(UTC)
    default_cells = (
        {"1": [], "2": [], "3": [], "4": [], "5": []}
        if cell_count == 0
        else {"1": [141841], "2": [], "3": [], "4": [], "5": []}
    )
    return OccurrenceDensityGrid(
        id=uuid7(),
        provider="gbif",
        external_taxon_id="5BX2Q",
        checklist_key="7ddf754f-d193-4cc9-b351-99906754a03b",
        taxon_scientific_name="Welwitschia mirabilis",
        total_matching_records=1539,
        eligible_mapped_records=1011,
        projection="EPSG:3857",
        grid_resolution=resolution,
        cell_count=cell_count,
        bucket_thresholds=list(BUCKET_THRESHOLDS),
        bounds=None if cell_count == 0 else [-15.0, 11.95, -14.6, 12.66],
        cells=cells if cells is not None else default_cells,
        fetched_at=fetched,
        last_refresh_attempt_at=fetched,
        refresh_error=None,
    )


def _lat_to_z4_tile_and_cy(lat_deg: float) -> tuple[int, int]:
    """Convert a latitude in degrees to (z4 tile_y, MVT cy in 0..4095)."""
    lat_rad = math.radians(lat_deg)
    y_norm = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0
    tile_y = int(y_norm * 16)
    cy = int(((y_norm * 16) - tile_y) * 4096)
    return tile_y, cy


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


def test_defaults_and_binning_labels_match_contract() -> None:
    assert DEFAULT_GRID_RESOLUTION == 1024
    assert MAX_CONCURRENT_TILE_REQUESTS == 4
    assert REFRESH_TIMEOUT_SECONDS == 25.0
    assert "~28 km" in binning_label_for_resolution(1024)
    assert "~55 km" in binning_label_for_resolution(512)
    assert "~110 km" in binning_label_for_resolution(256)


def test_live_fixture_still_maps_at_legacy_z1_and_512() -> None:
    grid = build_density_grid(
        {(1, 1): WELWITSCHIA, (0, 0): None, (1, 0): None, (0, 1): None},
        resolution=512,
        fetch_zoom=1,
    )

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


def test_z4_1024_placement_and_buffer_squares_are_not_counted_twice() -> None:
    # At z=4, 16 tiles per axis, 64 cells per tile, extent=4096 -> 64 extent units per cell.
    # Square (0..16, 0..16) -> centre (8, 8) -> local (0, 0) in tile (8, 8) -> global (512, 512).
    # Square (4096..4112, 0..16) -> centre (4104, 8) lies in the right buffer -> ignored.
    grid = build_density_grid(
        {
            (8, 8): tile([(0, 0, 3), (4096, 0, 900)]),
            (9, 8): tile([(0, 0, 900)]),
        }
    )
    assert grid.resolution == 1024
    assert grid.cell_count == 2
    assert grid.cells["1"] == [512 * 1024 + 512]
    assert grid.cells["5"] == [512 * 1024 + 576]


@pytest.mark.parametrize("latitude", [65.0, -65.0])
def test_latitude_fill_populates_adjacent_row_at_high_latitudes(latitude: float) -> None:
    # Place a square near the boundary of a 1024 row at +-65 deg where cell height (~0.1486 deg)
    # is smaller than GBIF's 0.17578125 deg lattice, so the neighbouring row's centre falls within
    # half a lattice step and receives the same count.
    tile_y, cy = _lat_to_z4_tile_and_cy(latitude)
    # Align square centre close to the top boundary of its 64-unit cell so the row above is
    # within 0.17578125 / 2 = 0.08789 deg (~0.59 cells at 65 deg).
    cell_top = (cy // 64) * 64
    sq = tile([(0, cell_top, 10)], size=4)  # centre at cell_top + 2 (~0.53 cells from row above)
    grid = build_density_grid({(8, tile_y): sq})

    assert grid.resolution == 1024
    assert grid.cell_count >= 2
    # Every filled cell is in the same column (col = 8 * 64 = 512) and in class 2 (count 10).
    cols = {idx % 1024 for idx in grid.cells["2"]}
    rows = sorted(idx // 1024 for idx in grid.cells["2"])
    assert cols == {512}
    assert len(rows) >= 2
    assert rows[-1] - rows[0] == len(rows) - 1


@pytest.mark.parametrize("hemisphere", [1, -1])
def test_a_full_northern_lattice_snapped_to_squares_leaves_no_empty_row(hemisphere: int) -> None:
    # GBIF snaps each point of its 0.17578125 deg lattice to a square of 16 units, so centres are
    # off by up to half a square. Every 1024 row between 60 and 70 deg must still be filled.
    tiles: dict[tuple[int, int], list[tuple[int, int, int]]] = {}
    for step in range(math.ceil(60 / 0.17578125), math.floor(70 / 0.17578125) + 1):
        tile_y, cy = _lat_to_z4_tile_and_cy(hemisphere * step * 0.17578125)
        tiles.setdefault((8, tile_y), []).append((0, cy // 16 * 16, 1))
    grid = build_density_grid({key: tile(squares, size=16) for key, squares in tiles.items()})

    rows = sorted(index // 1024 for index in grid.cells["1"])
    assert rows == list(range(rows[0], rows[-1] + 1))
    assert len(rows) >= 60


def test_coarsens_1024_to_512_to_256_above_cell_cap_counting_each_square_once() -> None:
    # Place 16 squares in a 4x4 block at 65 deg N so 1024 latitude fill adds rows (count 1 each).
    # Merging 2x2 to 512 sums 4 squares = 4 (class 1), not multiplied by filled rows into class 2.
    # Merging 2x2 again to 256 sums all 16 squares = 16 (class 2).
    tile_y, cy = _lat_to_z4_tile_and_cy(65.0)
    base_y = (cy // 256) * 256  # align on a 4-cell boundary (4 * 64 = 256)
    squares = [(col * 64, base_y + row * 64, 1) for row in range(4) for col in range(4)]

    # Verify latitude fill expanded 1024 beyond 16 cells (so merging filled_counts would multiply).
    grid_1024 = build_density_grid({(8, tile_y): tile(squares, size=4)})
    assert grid_1024.resolution == 1024
    assert grid_1024.cell_count > 16

    # At max_cells=8, 1024 (>16 cells) coarsens to 512 (4 cells, 4 records each -> class 1).
    grid_512 = build_density_grid({(8, tile_y): tile(squares, size=4)}, max_cells=8)
    assert grid_512.resolution == 512
    assert grid_512.cell_count == 4
    assert len(grid_512.cells["1"]) == 4
    assert all(not grid_512.cells[str(k)] for k in range(2, 6))

    # At max_cells=2, 512 (4 cells) also exceeds cap -> coarsens to 256 (1 cell, 16 -> class 2).
    grid_256 = build_density_grid({(8, tile_y): tile(squares, size=4)}, max_cells=2)
    assert grid_256.resolution == 256
    assert grid_256.cell_count == 1
    assert len(grid_256.cells["2"]) == 1

    # At max_cells=0, even 256 exceeds the cap.
    with pytest.raises(ProviderResponseError):
        build_density_grid({(8, tile_y): tile(squares, size=4)}, max_cells=0)


def test_coarsens_when_json_exceeds_storage_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    # 16 squares in a 4x4 block at z=4 -> 16 cells at 1024, 4 at 512, 1 at 256.
    squares = [(col * 64, row * 64, 1) for row in range(4) for col in range(4)]
    # Full 1024 JSON (~140 bytes) > 70 bytes, 512 JSON (~60 bytes) <= 70 bytes.
    monkeypatch.setattr(occurrence_grid, "MAX_STORED_JSON_BYTES", 70)
    grid = build_density_grid({(8, 8): tile(squares, size=16)})
    assert grid.resolution == 512
    assert grid.cell_count == 4

    # Even 256 JSON (~45 bytes) > 10 bytes -> raises ProviderResponseError.
    monkeypatch.setattr(occurrence_grid, "MAX_STORED_JSON_BYTES", 10)
    with pytest.raises(ProviderResponseError):
        build_density_grid({(8, 8): tile(squares, size=16)})
    assert MAX_STORED_JSON_BYTES == 256 * 1024


def test_malformed_tile_is_provider_response_error() -> None:
    with pytest.raises(ProviderResponseError):
        build_density_grid({(0, 0): b"\x1a\x05abc"})


def test_finer_data_available_rules() -> None:
    assert FINER_DATA_THRESHOLD_CELLS == 7_500
    # Old 512 or 256 grids with fewer than 7,500 cells -> True.
    assert finer_data_available(512, 1) is True
    assert finer_data_available(512, 7_499) is True
    assert finer_data_available(256, 500) is True
    # New 1024 grids -> False.
    assert finer_data_available(1024, 1) is False
    assert finer_data_available(1024, 24_000) is False
    # Coarsened new grids at 512 or 256 (>= 7,500 cells) -> False.
    assert finer_data_available(512, 7_500) is False
    assert finer_data_available(512, 10_202) is False
    assert finer_data_available(256, 7_500) is False
    # Empty grids are never marked.
    assert finer_data_available(512, 0) is False
    assert finer_data_available(256, 0) is False
    assert finer_data_available(1024, 0) is False


def _z4_descent_handler(
    *,
    eligible: int = 1011,
    empty_status: int = 400,
    calls: list[str] | None = None,
    occupied_z4: dict[tuple[int, int], bytes] | None = None,
) -> httpx.MockTransport:
    """Mock GBIF server supporting z=2 -> z=3 -> z=4 descent with pruning."""
    z4_map = occupied_z4 if occupied_z4 is not None else {(8, 8): tile([(0, 0, 20)], size=16)}
    occupied_z3 = {(x // 2, y // 2) for x, y in z4_map}
    occupied_z2 = {(x // 2, y // 2) for x, y in occupied_z3}
    marker_tile = tile([(0, 0, 1)], size=16)

    async def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request.url.path)
        if request.url.path == "/v1/occurrence/search":
            eligible_query = request.url.params.get("hasCoordinate") == "true"
            return httpx.Response(200, json={"count": eligible if eligible_query else 1539})
        parts = request.url.path.removesuffix(".mvt").split("/")
        z, x, y = int(parts[-3]), int(parts[-2]), int(parts[-1])
        if z == 2 and (x, y) in occupied_z2:
            return httpx.Response(200, content=marker_tile)
        if z == 3 and (x, y) in occupied_z3:
            return httpx.Response(200, content=marker_tile)
        if z == 4 and (x, y) in z4_map:
            return httpx.Response(200, content=z4_map[(x, y)])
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
            retry_delay_seconds=kwargs.get("retry_delay", 0.0),
        )
    )


@pytest.mark.parametrize("empty_status", [400, 204])
def test_fetch_descends_from_z2_to_z4_and_prunes_empty_subtrees(empty_status: int) -> None:
    calls: list[str] = []
    # Only z4 tile (8, 8) is occupied -> parent z3 (4, 4) -> parent z2 (2, 2).
    # Expected tile requests: 16 at z=2 + 4 at z=3 + 4 at z=4 = 24.
    provider = GbifBotanicalProvider(
        settings(), _z4_descent_handler(empty_status=empty_status, calls=calls)
    )
    snapshot = fetch(provider)

    assert calls.count("/v1/occurrence/search") == 2
    mvt_calls = [path for path in calls if path.endswith(".mvt")]
    assert len(mvt_calls) == 16 + 4 + 4
    assert sum(1 for p in mvt_calls if "/adhoc/2/" in p) == 16
    assert sum(1 for p in mvt_calls if "/adhoc/3/" in p) == 4
    assert sum(1 for p in mvt_calls if "/adhoc/4/" in p) == 4
    # Grid is built from z=4 only (count 20 -> class 2 at (512, 512)), not z=2/z=3 marker tiles.
    assert snapshot.grid.resolution == 1024
    assert snapshot.grid.cell_count == 1
    assert snapshot.grid.cells["2"] == [512 * 1024 + 512]
    assert snapshot.total_matching_records == 1539
    assert snapshot.eligible_mapped_records == 1011


def test_fetch_bounds_parallel_tile_requests_to_four() -> None:
    in_flight = 0
    max_in_flight = 0
    z4_tile = tile([(0, 0, 10)], size=16)

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal in_flight, max_in_flight
        if request.url.path == "/v1/occurrence/search":
            return httpx.Response(200, json={"count": 100})
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        await asyncio.sleep(0.01)
        in_flight -= 1
        if request.url.path == "/v2/map/occurrence/adhoc/2/2/2.mvt":
            return httpx.Response(200, content=z4_tile)
        if request.url.path == "/v2/map/occurrence/adhoc/3/4/4.mvt":
            return httpx.Response(200, content=z4_tile)
        if request.url.path == "/v2/map/occurrence/adhoc/4/8/8.mvt":
            return httpx.Response(200, content=z4_tile)
        return httpx.Response(204)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
    snapshot = fetch(provider)

    assert snapshot.grid.cell_count == 1
    assert 2 <= max_in_flight <= 4


def test_fetch_retries_transport_and_5xx_once_and_never_retries_429() -> None:
    attempts: dict[str, int] = {}
    z4_tile = tile([(0, 0, 10)], size=16)

    async def flaky_handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        attempts[path] = attempts.get(path, 0) + 1
        if path == "/v1/occurrence/search":
            return httpx.Response(200, json={"count": 10})
        if path == "/v2/map/occurrence/adhoc/2/2/2.mvt" and attempts[path] == 1:
            raise httpx.RemoteProtocolError("RemoteDisconnected")
        if path == "/v2/map/occurrence/adhoc/3/4/4.mvt" and attempts[path] == 1:
            return httpx.Response(503)
        if path in {
            "/v2/map/occurrence/adhoc/2/2/2.mvt",
            "/v2/map/occurrence/adhoc/3/4/4.mvt",
            "/v2/map/occurrence/adhoc/4/8/8.mvt",
        }:
            return httpx.Response(200, content=z4_tile)
        return httpx.Response(204)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(flaky_handler))
    snapshot = fetch(provider)
    assert snapshot.grid.cell_count == 1
    assert attempts["/v2/map/occurrence/adhoc/2/2/2.mvt"] == 2
    assert attempts["/v2/map/occurrence/adhoc/3/4/4.mvt"] == 2

    # 429 must never be retried and stops the refresh immediately.
    rl_attempts: dict[str, int] = {}

    async def rate_limited_tile(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        rl_attempts[path] = rl_attempts.get(path, 0) + 1
        if path == "/v1/occurrence/search":
            return httpx.Response(200, json={"count": 10})
        if path == "/v2/map/occurrence/adhoc/2/0/0.mvt":
            return httpx.Response(429)
        return httpx.Response(204)

    rl_provider = GbifBotanicalProvider(settings(), httpx.MockTransport(rate_limited_tile))
    with pytest.raises(ProviderRateLimitedError):
        fetch(rl_provider)
    assert rl_attempts["/v2/map/occurrence/adhoc/2/0/0.mvt"] == 1


def test_persistent_tile_failure_never_saves_partial_grid() -> None:
    saved = saved_row(resolution=512, cell_count=5)
    z4_tile = tile([(0, 0, 10)], size=16)

    async def failing_child(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/v1/occurrence/search":
            return httpx.Response(200, json={"count": 10})
        if path == "/v2/map/occurrence/adhoc/2/2/2.mvt":
            return httpx.Response(200, content=z4_tile)
        if path == "/v2/map/occurrence/adhoc/3/4/4.mvt":
            return httpx.Response(200, content=z4_tile)
        if path == "/v2/map/occurrence/adhoc/4/8/8.mvt":
            return httpx.Response(200, content=z4_tile)
        if path == "/v2/map/occurrence/adhoc/4/9/8.mvt":
            return httpx.Response(502)  # fails both initial and retry
        return httpx.Response(204)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(failing_child))
    database = MagicMock()
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=True),
        patch.object(occurrence_grid, "_get_row", return_value=saved),
        patch.object(occurrence_grid, "TILE_RETRY_DELAY_SECONDS", 0.0),
    ):
        response = asyncio.run(refresh(database, provider, link()))

    assert response.refresh_error == ProviderError.code
    assert response.grid is not None
    assert response.grid.resolution == 512
    assert response.grid.cell_count == 5
    database.scalar.assert_not_called()  # no upsert occurred


def test_zero_eligible_short_circuits_to_two_requests() -> None:
    calls: list[str] = []
    provider = GbifBotanicalProvider(settings(), _z4_descent_handler(eligible=0, calls=calls))
    snapshot = fetch(provider)

    assert calls == ["/v1/occurrence/search", "/v1/occurrence/search"]
    assert snapshot.grid.resolution == 1024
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
    provider = GbifBotanicalProvider(settings(), _z4_descent_handler(calls=calls))

    async def both() -> list[occurrence_grid._FetchedGridSnapshot]:
        return list(
            await asyncio.gather(
                *(
                    occurrence_grid._fetch_from_gbif(
                        provider,
                        "5BX2Q",
                        tile_pacing_seconds=0.005,
                        timeout_seconds=5.0,
                        retry_delay_seconds=0.0,
                    )
                    for _ in range(2)
                )
            )
        )

    first, second = asyncio.run(both())
    assert first is second
    assert len(calls) == 2 + 16 + 4 + 4


def test_refresh_is_refused_with_no_request_when_online_sources_are_off() -> None:
    calls: list[str] = []
    provider = GbifBotanicalProvider(settings(), _z4_descent_handler(calls=calls))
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
    assert response.finer_data_available is True
    assert saved.last_refresh_attempt_at >= previous_fetch
    database.flush.assert_called_once()

    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=True),
        patch.object(occurrence_grid, "_get_row", return_value=None),
        pytest.raises(ProviderRateLimitedError),
    ):
        asyncio.run(refresh(MagicMock(), provider, link()))


def test_read_is_local_and_reports_staleness_finer_data_and_binning() -> None:
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=False),
        patch.object(occurrence_grid, "_get_row", return_value=None),
    ):
        empty = read(MagicMock(), link())
    assert empty.online_sources_enabled is False
    assert empty.grid is None
    assert empty.summary is None
    assert empty.stale is False
    assert empty.finer_data_available is False

    old = saved_row(fetched_at=datetime.now(UTC) - timedelta(days=31), resolution=512, cell_count=1)
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=True),
        patch.object(occurrence_grid, "_get_row", return_value=old),
    ):
        stale = read(MagicMock(), link(), include_cells=False)
    assert stale.stale is True
    assert stale.finer_data_available is True
    assert stale.grid is not None
    assert stale.grid.cells is None
    assert stale.summary is not None
    assert stale.summary.eligible_mapped_records == 1011
    assert "~55 km" in stale.summary.binning

    fine = saved_row(resolution=1024, cell_count=200)
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=True),
        patch.object(occurrence_grid, "_get_row", return_value=fine),
    ):
        fine_resp = read(MagicMock(), link())
    assert fine_resp.finer_data_available is False
    assert fine_resp.summary is not None
    assert "~28 km" in fine_resp.summary.binning

    zero = saved_row(resolution=512, cell_count=0)
    with (
        patch.object(occurrence_grid, "online_enrichment_enabled", return_value=True),
        patch.object(occurrence_grid, "_get_row", return_value=zero),
    ):
        zero_resp = read(MagicMock(), link())
    assert zero_resp.finer_data_available is False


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
