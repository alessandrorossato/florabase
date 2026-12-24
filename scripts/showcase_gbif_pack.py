#!/usr/bin/env python3
"""Offline-reusable static GBIF distribution pack for the public showcase demo (DEMO-003).

Fetch once politely from an operator workstation (`fetch --out gbif-grids.json`), then reuse
offline during every nightly demo reset (`showcase_dataset.py generate --demo-target --gbif-pack`).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import sys
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any
from uuid import UUID

import showcase_plan as plan

if TYPE_CHECKING:
    import httpx
    from sqlalchemy.orm import Session

    from florabase.external_botany.provider import GbifBotanicalProvider

SCHEMA_VERSION = 1
PROVIDER = "gbif"
SOURCE_NAME = "GBIF"
REPO_URL = "https://github.com/alessandrorossato/florabase"
USER_AGENT = f"Florabase-Showcase-GBIF-Pack/1.0 (+{REPO_URL})"
ATTRIBUTION = (
    "Species occurrence density grids derived from GBIF (https://www.gbif.org) "
    "using the Catalogue of Life eXtended Release backbone."
)
POLITE_DELAY_SECONDS = 0.25
VALID_RESOLUTIONS = frozenset({256, 512, 1024})
MAX_GRID_CELLS = 30_000
BUCKET_KEYS = ("1", "2", "3", "4", "5")

PackRecord = dict[str, Any]


class GbifPackError(ValueError):
    """Raised when a static GBIF pack file is missing, unreadable, or malformed."""


def _require_non_empty_str(obj: dict[str, Any], key: str, ctx: str) -> str:
    value = obj.get(key)
    if not isinstance(value, str) or not value.strip():
        raise GbifPackError(f"{ctx}: '{key}' must be a non-empty string")
    return value.strip()


def _require_optional_str(obj: dict[str, Any], key: str, ctx: str) -> str | None:
    value = obj.get(key)
    if value is None:
        return None
    if not isinstance(value, str):
        raise GbifPackError(f"{ctx}: '{key}' must be a string or null")
    stripped = value.strip()
    return stripped or None


def _require_non_negative_int(obj: dict[str, Any], key: str, ctx: str) -> int:
    value = obj.get(key)
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise GbifPackError(f"{ctx}: '{key}' must be a non-negative integer")
    return value


def _parse_iso_datetime(value: str, ctx: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as error:
        raise GbifPackError(f"{ctx}: invalid ISO timestamp {value!r}") from error
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def validate_gbif_pack(data: Any) -> PackRecord:
    """Strictly validate a loaded static GBIF pack before touching the database."""
    if not isinstance(data, dict):
        raise GbifPackError("GBIF pack root must be a JSON object")
    if data.get("schema_version") != SCHEMA_VERSION:
        raise GbifPackError(
            f"Unsupported GBIF pack schema_version: {data.get('schema_version')!r} "
            f"(expected {SCHEMA_VERSION})"
        )
    if data.get("source") != SOURCE_NAME:
        raise GbifPackError(f"GBIF pack source must be {SOURCE_NAME!r}")
    _require_non_empty_str(data, "attribution", "pack")
    fetched_raw = _require_non_empty_str(data, "fetched_at", "pack")
    _parse_iso_datetime(fetched_raw, "pack.fetched_at")
    checklist_key = _require_non_empty_str(data, "checklist_key", "pack")

    raw_items = data.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        raise GbifPackError("GBIF pack 'items' must be a non-empty list")

    seen_names: set[str] = set()
    validated_items: list[PackRecord] = []
    for index, item in enumerate(raw_items):
        ctx = f"items[{index}]"
        if not isinstance(item, dict):
            raise GbifPackError(f"{ctx}: must be an object")
        sci = _require_non_empty_str(item, "scientific_name", ctx)
        if sci in seen_names:
            raise GbifPackError(f"{ctx}: duplicate scientific_name {sci!r}")
        seen_names.add(sci)
        ext_id = _require_non_empty_str(item, "external_id", ctx)
        canonical = _require_optional_str(item, "canonical_name", ctx) or sci
        rank = _require_optional_str(item, "rank", ctx)
        tax_status = _require_optional_str(item, "taxonomic_status", ctx)
        total_records = _require_non_negative_int(item, "total_matching_records", ctx)
        eligible_records = _require_non_negative_int(item, "eligible_mapped_records", ctx)
        resolution = _require_non_negative_int(item, "resolution", ctx)
        if resolution not in VALID_RESOLUTIONS:
            raise GbifPackError(
                f"{ctx}: resolution {resolution} not in {sorted(VALID_RESOLUTIONS)}"
            )
        cell_count = _require_non_negative_int(item, "cell_count", ctx)
        if cell_count > MAX_GRID_CELLS:
            raise GbifPackError(f"{ctx}: cell_count {cell_count} exceeds {MAX_GRID_CELLS}")
        if eligible_records > 0 and cell_count == 0:
            raise GbifPackError(
                f"{ctx}: eligible_mapped_records={eligible_records} but cell_count=0"
            )

        bounds = item.get("bounds")
        if bounds is not None:
            if (
                not isinstance(bounds, list)
                or len(bounds) != 4
                or not all(
                    isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
                    for v in bounds
                )
            ):
                raise GbifPackError(f"{ctx}: 'bounds' must be null or 4 finite numbers")
            bounds = [float(v) for v in bounds]

        cells = item.get("cells")
        if not isinstance(cells, dict) or set(cells.keys()) != set(BUCKET_KEYS):
            raise GbifPackError(f"{ctx}: 'cells' must have exact keys {list(BUCKET_KEYS)}")
        counted = 0
        clean_cells: dict[str, list[int]] = {}
        max_flat = resolution * resolution
        for key in BUCKET_KEYS:
            bucket = cells[key]
            if not isinstance(bucket, list) or not all(
                isinstance(idx, int) and not isinstance(idx, bool) and 0 <= idx < max_flat
                for idx in bucket
            ):
                raise GbifPackError(f"{ctx}.cells[{key!r}]: must be list of valid cell indices")
            counted += len(bucket)
            clean_cells[key] = bucket
        if counted != cell_count:
            raise GbifPackError(f"{ctx}: cell_count ({cell_count}) != len(cells) ({counted})")

        validated_items.append(
            {
                "scientific_name": sci,
                "external_id": ext_id,
                "canonical_name": canonical,
                "rank": rank,
                "taxonomic_status": tax_status,
                "total_matching_records": total_records,
                "eligible_mapped_records": eligible_records,
                "resolution": resolution,
                "cell_count": cell_count,
                "bounds": bounds,
                "cells": clean_cells,
            }
        )

    if all(item["cell_count"] == 0 for item in validated_items):
        raise GbifPackError("GBIF pack is invalid: every species grid is empty (0 cells)")

    return {
        "schema_version": SCHEMA_VERSION,
        "source": SOURCE_NAME,
        "attribution": data["attribution"].strip(),
        "fetched_at": fetched_raw,
        "checklist_key": checklist_key,
        "items": validated_items,
    }


def load_gbif_pack(path: Path) -> PackRecord:
    """Read and validate a static GBIF pack JSON file from disk."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise GbifPackError(f"Could not read GBIF pack at {path}: {error}") from error
    return validate_gbif_pack(raw)


def import_gbif_pack(
    database: Session,
    identities_by_scientific_name: dict[str, UUID],
    pack: PackRecord,
    *,
    require_complete: bool = False,
) -> int:
    """Insert validated ExternalTaxonLink and OccurrenceDensityGrid rows inside caller transaction."""
    from uuid import uuid7

    from sqlalchemy.dialects.postgresql import insert

    from florabase.external_botany.model import ExternalTaxonLink, OccurrenceDensityGrid
    from florabase.external_botany.occurrence_grid import BUCKET_THRESHOLDS, PROJECTION

    if require_complete:
        expected_names = set(identities_by_scientific_name.keys())
        pack_names = {str(item["scientific_name"]) for item in pack["items"]}
        if pack_names != expected_names:
            missing = sorted(expected_names - pack_names)
            extra = sorted(pack_names - expected_names)
            raise GbifPackError(
                f"Incomplete or mismatched GBIF pack for demo target: "
                f"missing={missing}, unexpected={extra}"
            )

    fetched_at = _parse_iso_datetime(pack["fetched_at"], "pack.fetched_at")
    checklist_key = str(pack["checklist_key"])
    imported = 0
    for item in pack["items"]:
        identity_id = identities_by_scientific_name.get(item["scientific_name"])
        if identity_id is None:
            continue
        link_stmt = (
            insert(ExternalTaxonLink)
            .values(
                id=uuid7(),
                botanical_identity_id=identity_id,
                identity_scientific_name=item["scientific_name"],
                provider=PROVIDER,
                external_id=item["external_id"],
                scientific_name=item["scientific_name"],
                canonical_name=item["canonical_name"],
                rank=item["rank"],
                taxonomic_status=item["taxonomic_status"],
                linked_at=fetched_at,
                last_refreshed_at=fetched_at,
                last_refresh_attempt_at=fetched_at,
                refresh_error=None,
            )
            .on_conflict_do_nothing(
                index_elements=[
                    ExternalTaxonLink.botanical_identity_id,
                    ExternalTaxonLink.provider,
                ]
            )
        )
        database.execute(link_stmt)

        grid_stmt = (
            insert(OccurrenceDensityGrid)
            .values(
                id=uuid7(),
                provider=PROVIDER,
                external_taxon_id=item["external_id"],
                checklist_key=checklist_key,
                taxon_scientific_name=item["scientific_name"],
                total_matching_records=item["total_matching_records"],
                eligible_mapped_records=item["eligible_mapped_records"],
                projection=PROJECTION,
                grid_resolution=item["resolution"],
                cell_count=item["cell_count"],
                bucket_thresholds=list(BUCKET_THRESHOLDS),
                bounds=item["bounds"],
                cells=item["cells"],
                fetched_at=fetched_at,
                last_refresh_attempt_at=fetched_at,
                refresh_error=None,
            )
            .on_conflict_do_nothing(
                index_elements=[
                    OccurrenceDensityGrid.provider,
                    OccurrenceDensityGrid.external_taxon_id,
                ]
            )
        )
        database.execute(grid_stmt)
        imported += 1
    if require_complete and imported != len(identities_by_scientific_name):
        raise GbifPackError(
            f"Demo GBIF pack import count mismatch: imported {imported}, "
            f"expected {len(identities_by_scientific_name)}"
        )
    database.flush()
    return imported


async def _fetch_species_item(
    provider: GbifBotanicalProvider,
    scientific_name: str,
    *,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> PackRecord:
    """Resolve one species via GbifBotanicalProvider (v2 CoL XR) and fetch its density grid."""
    from florabase.external_botany.occurrence_grid import (
        FETCH_SQUARE_SIZE,
        FETCH_TILES,
        FETCH_ZOOM,
        build_density_grid,
    )

    payload = await provider.search_payload(scientific_name)
    candidates = provider.normalize_search(payload)
    if not candidates:
        raise GbifPackError(f"{scientific_name}: no GBIF CoL XR match")
    primary = candidates[0]
    if (primary.match_type or "").upper() != "EXACT":
        raise GbifPackError(
            f"{scientific_name}: expected EXACT match, got {primary.match_type!r} "
            f"(external_id={primary.external_id!r})"
        )
    taxon_key = primary.accepted_external_id or primary.external_id
    await sleep(POLITE_DELAY_SECONDS)

    total_matching = await provider.occurrence_count(taxon_key, eligible=False)
    await sleep(POLITE_DELAY_SECONDS)

    eligible_mapped = await provider.occurrence_count(taxon_key, eligible=True)
    if eligible_mapped <= 0:
        raise GbifPackError(
            f"{scientific_name}: zero eligible mapped records (external_id={taxon_key!r})"
        )

    tiles: dict[tuple[int, int], bytes | None] = {}
    for tx, ty in FETCH_TILES:
        await sleep(POLITE_DELAY_SECONDS)
        tiles[(tx, ty)] = await provider.occurrence_mvt_tile(
            taxon_key, FETCH_ZOOM, tx, ty, square_size=FETCH_SQUARE_SIZE
        )

    built = build_density_grid(tiles)
    if built.cell_count <= 0:
        raise GbifPackError(
            f"{scientific_name}: density grid has 0 cells (external_id={taxon_key!r})"
        )

    return {
        "scientific_name": scientific_name,
        "external_id": taxon_key,
        "canonical_name": primary.canonical_name or scientific_name,
        "rank": primary.rank,
        "taxonomic_status": primary.taxonomic_status,
        "total_matching_records": total_matching,
        "eligible_mapped_records": eligible_mapped,
        "resolution": built.resolution,
        "cell_count": built.cell_count,
        "bounds": built.bounds,
        "cells": built.cells,
    }


async def fetch_pack(
    output_path: Path,
    *,
    names: list[str] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> PackRecord:
    """Fetch a complete static GBIF distribution pack for all showcase species via CoL XR v2."""
    from florabase.core.config import Settings
    from florabase.external_botany.provider import (
        GBIF_COL_XR_CHECKLIST_KEY,
        GbifBotanicalProvider,
    )

    if names is None:
        content = plan.load_content()
        names = [row["scientific_name"] for row in content["identities"]]

    settings = Settings(online_contact=REPO_URL)
    provider = GbifBotanicalProvider(settings, transport=transport)
    items: list[PackRecord] = []
    failures: list[str] = []

    for idx, name in enumerate(names, 1):
        try:
            item = await _fetch_species_item(provider, name, sleep=sleep)
            items.append(item)
            print(
                f"[{idx}/{len(names)}] {name} -> GBIF {item['external_id']} "
                f"({item['eligible_mapped_records']} eligible, {item['cell_count']} cells)",
                file=sys.stderr,
            )
        except Exception as error:
            reason = f"{name} ({type(error).__name__}: {error})"
            failures.append(reason)
            print(f"[{idx}/{len(names)}] FAILED: {reason}", file=sys.stderr)
        await sleep(POLITE_DELAY_SECONDS)

    if failures:
        failed_list = "; ".join(failures)
        raise GbifPackError(
            f"GBIF pack fetch failed for {len(failures)}/{len(names)} species; "
            f"no output file written: {failed_list}"
        )

    pack: PackRecord = {
        "schema_version": SCHEMA_VERSION,
        "source": SOURCE_NAME,
        "attribution": ATTRIBUTION,
        "fetched_at": datetime.now(UTC).isoformat(),
        "checklist_key": GBIF_COL_XR_CHECKLIST_KEY,
        "items": items,
    }
    validated = validate_gbif_pack(pack)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = output_path.with_suffix(output_path.suffix + ".tmp")
    tmp.write_text(json.dumps(validated, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(output_path)
    return validated


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="action", required=True)
    fetch_cmd = sub.add_parser("fetch", help="Politely fetch GBIF grids for showcase species")
    fetch_cmd.add_argument("--out", type=Path, required=True, help="Output JSON pack path")
    val_cmd = sub.add_parser("validate", help="Validate an existing GBIF pack JSON file")
    val_cmd.add_argument("path", type=Path, help="GBIF pack JSON path to validate")
    args = parser.parse_args()
    try:
        if args.action == "fetch":
            pack = asyncio.run(fetch_pack(args.out))
            print(json.dumps({"items": len(pack["items"]), "fetched_at": pack["fetched_at"]}))
        else:
            pack = load_gbif_pack(args.path)
            print(json.dumps({"valid": True, "items": len(pack["items"])}))
        return 0
    except Exception as error:
        print(f"GBIF pack failed: {type(error).__name__}: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
