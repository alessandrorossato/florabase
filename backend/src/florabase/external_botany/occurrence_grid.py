"""Stored regional species distribution density grid builder and local-first repository.

Never fetches from GBIF on read, link confirmation, enrichment, or staleness (R5).
Only explicit owner-triggered ``refresh()`` contacts GBIF when Online sources are enabled.
"""

from __future__ import annotations

import asyncio
import json
import math
from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import uuid7
from weakref import WeakKeyDictionary

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.enrichment_sources.state import online_enrichment_enabled
from florabase.external_botany.model import ExternalTaxonLink, OccurrenceDensityGrid, utc_now
from florabase.external_botany.mvt import MvtDecodeError, decode_occurrence_mvt
from florabase.external_botany.provider import (
    GBIF_COL_XR_CHECKLIST_KEY,
    GbifBotanicalProvider,
    ProviderError,
    ProviderResponseError,
)
from florabase.external_botany.schemas import (
    DensityBucket,
    OccurrenceDensityGridPayload,
    OccurrenceDensityGridResponse,
    OccurrenceMapSummary,
    OccurrenceQualityPolicy,
)

PROJECTION = "EPSG:3857"
DEFAULT_GRID_RESOLUTION = 512
COARSENED_GRID_RESOLUTION = 256
FETCH_ZOOM = 1
FETCH_SQUARE_SIZE = 16
FETCH_TILES: tuple[tuple[int, int], ...] = ((0, 0), (1, 0), (0, 1), (1, 1))
MAX_GRID_CELLS = 30_000
MAX_STORED_JSON_BYTES = 256 * 1024
STALE_AFTER = timedelta(days=30)
BUCKET_THRESHOLDS: tuple[int, ...] = (1, 6, 26, 101, 501)
REFRESH_TIMEOUT_SECONDS = 30.0
TILE_PACING_SECONDS = 0.15
GRID_BINNING_LABEL = "Regional square density grid (~55 km at 45° latitude, 5 logarithmic classes)"


class OnlineSourcesDisabledError(Exception):
    """Raised when an explicit GBIF grid refresh is requested while Online sources are off."""


@dataclass(frozen=True, slots=True)
class BuiltDensityGrid:
    resolution: int
    cell_count: int
    bounds: list[float] | None
    cells: dict[str, list[int]]


@dataclass(frozen=True, slots=True)
class _FetchedGridSnapshot:
    total_matching_records: int
    eligible_mapped_records: int
    grid: BuiltDensityGrid
    fetched_at: datetime


_inflight: WeakKeyDictionary[
    asyncio.AbstractEventLoop, dict[tuple[str, str], asyncio.Task[_FetchedGridSnapshot]]
] = WeakKeyDictionary()


def bucket_for_count(count: int, thresholds: tuple[int, ...] = BUCKET_THRESHOLDS) -> int:
    """Map a positive raw occurrence count to density class 1..5."""
    level = 1
    for idx, minimum in enumerate(thresholds, start=1):
        if count >= minimum:
            level = idx
    return level


def buckets_from_thresholds(thresholds: list[int] | tuple[int, ...]) -> list[DensityBucket]:
    result: list[DensityBucket] = []
    for idx, minimum in enumerate(thresholds):
        maximum = thresholds[idx + 1] - 1 if idx + 1 < len(thresholds) else None
        result.append(DensityBucket(level=idx + 1, min_count=minimum, max_count=maximum))
    return result


def _row_to_lat(row: int, resolution: int) -> float:
    return math.degrees(math.atan(math.sinh(math.pi * (1.0 - 2.0 * row / resolution))))


def _col_to_lon(col: int, resolution: int) -> float:
    return -180.0 + (col / resolution) * 360.0


def _empty_cells() -> dict[str, list[int]]:
    return {str(level): [] for level in range(1, len(BUCKET_THRESHOLDS) + 1)}


def build_density_grid(
    tile_payloads: Mapping[tuple[int, int], bytes | None],
    *,
    resolution: int = DEFAULT_GRID_RESOLUTION,
    fetch_zoom: int = FETCH_ZOOM,
    max_cells: int = MAX_GRID_CELLS,
) -> BuiltDensityGrid:
    """Decode z=1 MVT square tiles into a bounded, bucketed EPSG:3857 density grid."""
    tiles_per_axis = 1 << fetch_zoom
    cells_per_tile = resolution // tiles_per_axis
    raw_counts: dict[tuple[int, int], int] = defaultdict(int)

    for tile_x, tile_y in FETCH_TILES:
        payload = tile_payloads.get((tile_x, tile_y))
        if not payload:
            continue
        try:
            layer = decode_occurrence_mvt(payload, layer_name="occurrence", count_key="total")
        except MvtDecodeError as error:
            raise ProviderResponseError(f"GBIF MVT tile was malformed: {error}") from error
        if layer is None:
            continue
        extent = layer.extent
        for cell in layer.cells:
            cx = (cell.min_x + cell.max_x) / 2.0
            cy = (cell.min_y + cell.max_y) / 2.0
            # Squares in the tile buffer belong to the neighbouring tile; counting them double.
            if not (0 <= cx < extent and 0 <= cy < extent):
                continue
            local_col = int(cx * cells_per_tile // extent)
            local_row = int(cy * cells_per_tile // extent)
            col = tile_x * cells_per_tile + local_col
            row = tile_y * cells_per_tile + local_row
            raw_counts[(col, row)] += cell.count

    effective_resolution = resolution
    if len(raw_counts) > max_cells and effective_resolution == DEFAULT_GRID_RESOLUTION:
        coarsened: dict[tuple[int, int], int] = defaultdict(int)
        for (col, row), count in raw_counts.items():
            coarsened[(col // 2, row // 2)] += count
        raw_counts = coarsened
        effective_resolution = COARSENED_GRID_RESOLUTION

    if len(raw_counts) > max_cells:
        raise ProviderResponseError("GBIF density grid exceeded safe cell limit")

    grouped = _empty_cells()
    if not raw_counts:
        return BuiltDensityGrid(
            resolution=effective_resolution, cell_count=0, bounds=None, cells=grouped
        )

    min_col = effective_resolution
    max_col = -1
    min_row = effective_resolution
    max_row = -1
    for (col, row), count in raw_counts.items():
        if col < min_col:
            min_col = col
        if col > max_col:
            max_col = col
        if row < min_row:
            min_row = row
        if row > max_row:
            max_row = row
        level = bucket_for_count(count)
        grouped[str(level)].append(row * effective_resolution + col)

    for indices in grouped.values():
        indices.sort()

    serialized_size = len(json.dumps(grouped, separators=(",", ":")).encode("utf-8"))
    if serialized_size > MAX_STORED_JSON_BYTES:
        raise ProviderResponseError("GBIF density grid exceeded safe storage size limit")

    bounds = [
        round(_row_to_lat(max_row + 1, effective_resolution), 4),
        round(_col_to_lon(min_col, effective_resolution), 4),
        round(_row_to_lat(min_row, effective_resolution), 4),
        round(_col_to_lon(max_col + 1, effective_resolution), 4),
    ]
    return BuiltDensityGrid(
        resolution=effective_resolution,
        cell_count=len(raw_counts),
        bounds=bounds,
        cells=grouped,
    )


def _get_row(
    database: Session, provider: str, external_taxon_id: str
) -> OccurrenceDensityGrid | None:
    return database.scalar(
        select(OccurrenceDensityGrid).where(
            OccurrenceDensityGrid.provider == provider,
            OccurrenceDensityGrid.external_taxon_id == external_taxon_id,
        )
    )


def _row_to_response(
    row: OccurrenceDensityGrid,
    *,
    online_enabled: bool,
    include_cells: bool,
) -> OccurrenceDensityGridResponse:
    summary = OccurrenceMapSummary(
        source="GBIF occurrence records",
        provider=row.provider,
        external_taxon_id=row.external_taxon_id,
        taxon_scientific_name=row.taxon_scientific_name,
        taxon_provider_url=f"https://www.gbif.org/species/{row.external_taxon_id}",
        checklist_key=row.checklist_key,
        checklist_name="Catalogue of Life eXtended Release",
        total_matching_records=row.total_matching_records,
        eligible_mapped_records=row.eligible_mapped_records,
        retrieved_at=row.fetched_at,
        quality_policy=OccurrenceQualityPolicy(
            occurrence_status="PRESENT",
            has_coordinate=True,
            has_geospatial_issue=False,
        ),
        binning=GRID_BINNING_LABEL,
        attribution="GBIF.org and the contributing data publishers",
        provider_url="https://www.gbif.org",
        licensing_url="https://www.gbif.org/terms",
    )
    grid_payload = OccurrenceDensityGridPayload(
        projection=row.projection,
        resolution=row.grid_resolution,
        cell_count=row.cell_count,
        bounds=row.bounds,
        buckets=buckets_from_thresholds(row.bucket_thresholds),
        cells=row.cells if include_cells else None,
    )
    return OccurrenceDensityGridResponse(
        online_sources_enabled=online_enabled,
        summary=summary,
        grid=grid_payload,
        fetched_at=row.fetched_at,
        last_refresh_attempt_at=row.last_refresh_attempt_at,
        stale=row.fetched_at < utc_now() - STALE_AFTER,
        refresh_error=row.refresh_error,
    )


def read(
    database: Session, link: ExternalTaxonLink, *, include_cells: bool = True
) -> OccurrenceDensityGridResponse:
    """Local database read only; never triggers any GBIF request."""
    online_enabled = online_enrichment_enabled(database)
    row = _get_row(database, link.provider, link.external_id)
    if row is None:
        return OccurrenceDensityGridResponse(online_sources_enabled=online_enabled)
    return _row_to_response(row, online_enabled=online_enabled, include_cells=include_cells)


async def _fetch_from_gbif(
    provider: GbifBotanicalProvider,
    external_id: str,
    *,
    tile_pacing_seconds: float,
    timeout_seconds: float,
) -> _FetchedGridSnapshot:
    async def _run() -> _FetchedGridSnapshot:
        async with asyncio.timeout(timeout_seconds):
            total, eligible = await asyncio.gather(
                provider.occurrence_count(external_id, eligible=False),
                provider.occurrence_count(external_id, eligible=True),
            )
            if eligible == 0:
                built = BuiltDensityGrid(
                    resolution=DEFAULT_GRID_RESOLUTION,
                    cell_count=0,
                    bounds=None,
                    cells=_empty_cells(),
                )
            else:
                tile_payloads: dict[tuple[int, int], bytes | None] = {}
                for idx, (tile_x, tile_y) in enumerate(FETCH_TILES):
                    if idx > 0 and tile_pacing_seconds > 0:
                        await asyncio.sleep(tile_pacing_seconds)
                    tile_payloads[(tile_x, tile_y)] = await provider.occurrence_mvt_tile(
                        external_id,
                        FETCH_ZOOM,
                        tile_x,
                        tile_y,
                        square_size=FETCH_SQUARE_SIZE,
                    )
                built = build_density_grid(tile_payloads)
            return _FetchedGridSnapshot(
                total_matching_records=total,
                eligible_mapped_records=eligible,
                grid=built,
                fetched_at=utc_now(),
            )

    loop = asyncio.get_running_loop()
    pending = _inflight.setdefault(loop, {})
    key = (provider.provider_id, external_id)
    if key not in pending:
        task = asyncio.create_task(_run())
        pending[key] = task

        def _done(completed: asyncio.Task[_FetchedGridSnapshot]) -> None:
            pending.pop(key, None)
            if not completed.cancelled():
                completed.exception()

        task.add_done_callback(_done)
    try:
        return await asyncio.shield(pending[key])
    except TimeoutError as error:
        raise ProviderError("GBIF refresh timed out") from error


async def refresh(
    database: Session,
    provider: GbifBotanicalProvider,
    link: ExternalTaxonLink,
    *,
    tile_pacing_seconds: float = TILE_PACING_SECONDS,
    timeout_seconds: float = REFRESH_TIMEOUT_SECONDS,
) -> OccurrenceDensityGridResponse:
    """Explicit owner refresh: fetches counts + z=1 MVT tiles and persists atomically."""
    if not online_enrichment_enabled(database):
        raise OnlineSourcesDisabledError(
            "Online sources are turned off. Enable them in Settings -> Data sources to refresh "
            "distribution grids from GBIF."
        )

    existing = _get_row(database, link.provider, link.external_id)
    try:
        snapshot = await _fetch_from_gbif(
            provider,
            link.external_id,
            tile_pacing_seconds=tile_pacing_seconds,
            timeout_seconds=timeout_seconds,
        )
    except ProviderError as error:
        if existing is None:
            raise
        existing.last_refresh_attempt_at = utc_now()
        existing.refresh_error = error.code
        database.flush()
        return _row_to_response(existing, online_enabled=True, include_cells=True)

    values = {
        "id": uuid7(),
        "provider": link.provider,
        "external_taxon_id": link.external_id,
        "checklist_key": GBIF_COL_XR_CHECKLIST_KEY,
        "taxon_scientific_name": link.scientific_name,
        "total_matching_records": snapshot.total_matching_records,
        "eligible_mapped_records": snapshot.eligible_mapped_records,
        "projection": PROJECTION,
        "grid_resolution": snapshot.grid.resolution,
        "cell_count": snapshot.grid.cell_count,
        "bucket_thresholds": list(BUCKET_THRESHOLDS),
        "bounds": snapshot.grid.bounds,
        "cells": snapshot.grid.cells,
        "fetched_at": snapshot.fetched_at,
        "last_refresh_attempt_at": snapshot.fetched_at,
        "refresh_error": None,
    }
    base_stmt = insert(OccurrenceDensityGrid).values(**values)
    excluded = base_stmt.excluded
    upsert_stmt = base_stmt.on_conflict_do_update(
        constraint="uq_occurrence_density_grids_provider_taxon",
        set_={
            column: getattr(excluded, column)
            for column in values
            if column not in {"id", "provider", "external_taxon_id"}
        },
    ).returning(OccurrenceDensityGrid)
    # ``existing`` may already sit in the identity map; refresh it from RETURNING.
    saved = database.scalar(upsert_stmt.execution_options(populate_existing=True))
    assert saved is not None
    database.flush()
    return _row_to_response(saved, online_enabled=True, include_cells=True)


def clear(database: Session, link: ExternalTaxonLink) -> None:
    database.execute(
        delete(OccurrenceDensityGrid).where(
            OccurrenceDensityGrid.provider == link.provider,
            OccurrenceDensityGrid.external_taxon_id == link.external_id,
        )
    )
    database.flush()


def prune_if_unreferenced(database: Session, provider: str, external_taxon_id: str) -> None:
    """Delete a stored density grid if no external_taxon_links row still references it."""
    remaining = database.scalar(
        select(func.count())
        .select_from(ExternalTaxonLink)
        .where(
            ExternalTaxonLink.provider == provider,
            ExternalTaxonLink.external_id == external_taxon_id,
        )
    )
    if remaining == 0:
        database.execute(
            delete(OccurrenceDensityGrid).where(
                OccurrenceDensityGrid.provider == provider,
                OccurrenceDensityGrid.external_taxon_id == external_taxon_id,
            )
        )
        database.flush()
