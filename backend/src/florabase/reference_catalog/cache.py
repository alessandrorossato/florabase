"""Lazy process-memory cache of accepted WFO families, genera, and homonym genus names."""

import sqlite3
import threading
from collections import Counter
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType
from typing import Final

from florabase.taxonomy.source import (
    SourceUnavailableError,
    WfoMetadata,
    WfoSource,
)

_CACHE_RANKS: Final[tuple[str, ...]] = (
    "kingdom",
    "subkingdom",
    "phylum",
    "class",
    "subclass",
    "superorder",
    "order",
    "suborder",
    "family",
    "subfamily",
    "tribe",
    "supertribe",
    "subtribe",
    "genus",
    "unranked",
)
_CACHE_RANKS_SQL: Final = ",".join("?" for _ in _CACHE_RANKS)

CacheKey = tuple[Path, int, int, int, str]


@dataclass(frozen=True, slots=True)
class FamilyEntry:
    source_taxon_id: str
    scientific_name: str
    authorship: str
    search_name: str


@dataclass(frozen=True, slots=True)
class GenusEntry:
    source_taxon_id: str
    scientific_name: str
    authorship: str
    search_name: str
    family_id: str | None
    family_name: str | None


@dataclass(frozen=True, slots=True)
class FamilyGeneraCache:
    key: CacheKey
    metadata: WfoMetadata
    families: tuple[FamilyEntry, ...]
    family_by_id: MappingProxyType[str, FamilyEntry]
    genera_by_family: MappingProxyType[str, tuple[GenusEntry, ...]]
    homonym_genus_search_names: frozenset[str]


_CACHE_LOCK = threading.Lock()
_ACTIVE_CACHE: FamilyGeneraCache | None = None


def clear_family_genera_cache() -> None:
    """Clear the process-memory cache (for tests)."""
    global _ACTIVE_CACHE
    with _CACHE_LOCK:
        _ACTIVE_CACHE = None


def _source_cache_key(source: WfoSource, metadata: WfoMetadata) -> CacheKey:
    assert source.path is not None
    resolved = source.path.resolve()
    stat = source.path.stat()
    seal_stat = source.path.with_suffix(".sha256").stat()
    return (resolved, stat.st_mtime_ns, stat.st_size, seal_stat.st_mtime_ns, metadata.checksum)


def _build_cache(db: sqlite3.Connection, key: CacheKey, metadata: WfoMetadata) -> FamilyGeneraCache:
    rows = db.execute(
        f"SELECT source_taxon_id, parent_source_taxon_id, scientific_name, authorship, "
        f"rank, search_name "
        f"FROM taxa "
        f"WHERE taxonomic_status = 'accepted' AND rank IN ({_CACHE_RANKS_SQL})",
        _CACHE_RANKS,
    ).fetchall()

    # Map every loaded higher-rank node for fast parent walking.
    nodes: dict[str, tuple[str | None, str, str]] = {}
    families_list: list[FamilyEntry] = []
    raw_genera: list[tuple[str, str | None, str, str, str]] = []
    genus_name_counts: Counter[str] = Counter()

    for row in rows:
        tid = str(row["source_taxon_id"])
        parent_id = str(row["parent_source_taxon_id"]) if row["parent_source_taxon_id"] else None
        sci_name = str(row["scientific_name"])
        authorship = str(row["authorship"])
        rank = str(row["rank"])
        search_name = str(row["search_name"])

        nodes[tid] = (parent_id, rank, sci_name)
        if rank == "family":
            families_list.append(
                FamilyEntry(
                    source_taxon_id=tid,
                    scientific_name=sci_name,
                    authorship=authorship,
                    search_name=search_name,
                )
            )
        elif rank == "genus":
            raw_genera.append((tid, parent_id, sci_name, authorship, search_name))
            genus_name_counts[search_name] += 1

    def resolve_family(start_parent: str | None) -> tuple[str | None, str | None]:
        current = start_parent
        seen: set[str] = set()
        while current and current not in seen and len(seen) < 64:
            seen.add(current)
            node = nodes.get(current)
            if node is None:
                # Rare fallback if an accepted genus has an unexpected intermediate rank parent.
                fetched = db.execute(
                    "SELECT parent_source_taxon_id, rank, scientific_name FROM taxa "
                    "WHERE source_taxon_id = ? AND taxonomic_status = 'accepted'",
                    (current,),
                ).fetchone()
                if fetched is None:
                    return None, None
                node = (
                    str(fetched["parent_source_taxon_id"])
                    if fetched["parent_source_taxon_id"]
                    else None,
                    str(fetched["rank"]),
                    str(fetched["scientific_name"]),
                )
                nodes[current] = node
            parent_id, rank, sci_name = node
            if rank == "family":
                return current, sci_name
            current = parent_id
        return None, None

    families_list.sort(key=lambda item: (item.search_name, item.authorship, item.source_taxon_id))
    family_by_id = {item.source_taxon_id: item for item in families_list}

    genera_buckets: dict[str, list[GenusEntry]] = {fid: [] for fid in family_by_id}
    for tid, parent_id, sci_name, authorship, search_name in raw_genera:
        fam_id, fam_name = resolve_family(parent_id)
        entry = GenusEntry(
            source_taxon_id=tid,
            scientific_name=sci_name,
            authorship=authorship,
            search_name=search_name,
            family_id=fam_id,
            family_name=fam_name,
        )
        if fam_id is not None and fam_id in genera_buckets:
            genera_buckets[fam_id].append(entry)

    frozen_genera: dict[str, tuple[GenusEntry, ...]] = {}
    for fid, bucket in genera_buckets.items():
        bucket.sort(key=lambda item: (item.search_name, item.authorship, item.source_taxon_id))
        frozen_genera[fid] = tuple(bucket)

    homonyms = frozenset(name for name, count in genus_name_counts.items() if count > 1)

    return FamilyGeneraCache(
        key=key,
        metadata=metadata,
        families=tuple(families_list),
        family_by_id=MappingProxyType(family_by_id),
        genera_by_family=MappingProxyType(frozen_genera),
        homonym_genus_search_names=homonyms,
    )


def get_family_genera_cache(
    source: WfoSource,
    *,
    db: sqlite3.Connection | None = None,
    metadata: WfoMetadata | None = None,
) -> FamilyGeneraCache:
    """Return the validated process-memory Family->Genera cache, building lazily under a lock."""
    global _ACTIVE_CACHE

    def _resolve_with_conn(conn: sqlite3.Connection, meta: WfoMetadata) -> FamilyGeneraCache:
        global _ACTIVE_CACHE
        key = _source_cache_key(source, meta)
        cached = _ACTIVE_CACHE
        if cached is not None and cached.key == key:
            return cached
        with _CACHE_LOCK:
            cached = _ACTIVE_CACHE
            if cached is not None and cached.key == key:
                return cached
            built = _build_cache(conn, key, meta)
            _ACTIVE_CACHE = built
            return built

    try:
        if db is not None and metadata is not None:
            return _resolve_with_conn(db, metadata)
        with closing(source.connect()) as conn:
            meta = source._read_metadata(conn)
            return _resolve_with_conn(conn, meta)
    except SourceUnavailableError:
        raise
    except (OSError, ValueError, sqlite3.Error) as error:
        raise SourceUnavailableError(
            "The WFO taxonomy source is unavailable or invalid."
        ) from error
