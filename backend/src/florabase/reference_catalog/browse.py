"""Read-only browse and search queries against the local sealed WFO index."""

import sqlite3
from collections.abc import Sequence
from contextlib import closing
from dataclasses import dataclass
from typing import Final, cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.native_range_enrichment.source import (
    SourcePreparingError as WcvpSourcePreparingError,
)
from florabase.native_range_enrichment.source import (
    SourceUnavailableError as WcvpSourceUnavailableError,
)
from florabase.native_range_enrichment.source import WcvpSource
from florabase.reference_catalog.cache import get_family_genera_cache
from florabase.reference_catalog.cursors import (
    InvalidCursorError,
    decode_index_cursor,
    decode_keyset_cursor,
    encode_index_cursor,
    encode_keyset_cursor,
)
from florabase.reference_catalog.schemas import (
    CatalogPageResponse,
    CatalogTaxonRow,
    CatalogTaxonStatus,
    CatalogUnselectableReason,
)
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.source import (
    SourceUnavailableError,
    WfoSource,
    safe_path,
)

SCAN_CAP: Final = 5000


class CatalogNotFoundError(Exception):
    """Raised when a requested WFO family or genus does not exist or is not accepted."""


@dataclass(frozen=True, slots=True)
class _RawTaxonRow:
    source_taxon_id: str
    parent_source_taxon_id: str | None
    scientific_name: str
    authorship: str
    rank: str
    taxonomic_status: CatalogTaxonStatus
    accepted_source_taxon_id: str | None
    search_name: str


def probe_wcvp_status(wcvp_source: WcvpSource) -> tuple[bool, bool]:
    """Return (available, preparing) without performing any network calls."""
    try:
        wcvp_source.metadata()
        return True, False
    except WcvpSourcePreparingError:
        return False, True
    except WcvpSourceUnavailableError:
        return False, False


def _collection_membership(database: Session, wfo_ids: Sequence[str]) -> dict[str, UUID]:
    unique_ids = list(dict.fromkeys(wfo_ids))
    if not unique_ids:
        return {}
    rows = database.execute(
        select(WfoLink.external_id, WfoLink.identity_id)
        .join(BotanicalIdentity, BotanicalIdentity.id == WfoLink.identity_id)
        .where(
            BotanicalIdentity.merged_into_id.is_(None),
            WfoLink.external_id.in_(unique_ids),
        )
        .order_by(BotanicalIdentity.created_at.asc(), BotanicalIdentity.id.asc())
    ).all()
    membership: dict[str, UUID] = {}
    for external_id, identity_id in rows:
        membership.setdefault(str(external_id), identity_id)
    return membership


def _row_from_sqlite(row: sqlite3.Row) -> _RawTaxonRow:
    return _RawTaxonRow(
        source_taxon_id=str(row["source_taxon_id"]),
        parent_source_taxon_id=(
            str(row["parent_source_taxon_id"]) if row["parent_source_taxon_id"] else None
        ),
        scientific_name=str(row["scientific_name"]),
        authorship=str(row["authorship"]),
        rank=str(row["rank"]),
        taxonomic_status=cast(CatalogTaxonStatus, str(row["taxonomic_status"])),
        accepted_source_taxon_id=(
            str(row["accepted_source_taxon_id"]) if row["accepted_source_taxon_id"] else None
        ),
        search_name=str(row["search_name"]),
    )


def _enrich_page(
    database: Session,
    db: sqlite3.Connection,
    wfo_source: WfoSource,
    raw_rows: Sequence[_RawTaxonRow],
) -> list[CatalogTaxonRow]:
    if not raw_rows:
        return []
    nodes = wfo_source._hierarchy_on(db, [row.source_taxon_id for row in raw_rows])
    drafts: list[CatalogTaxonRow] = []
    resolved_ids: list[str] = []

    for row in raw_rows:
        classification, path_err = safe_path(nodes, row.source_taxon_id)
        family = next(
            (node.scientific_name for node in classification if node.rank == "family"),
            None,
        )
        if row.taxonomic_status == "unplaced" or path_err is not None or not classification:
            selectable = False
            unselectable_reason: CatalogUnselectableReason | None = "unplaced_no_accepted_target"
            accepted_id: str | None = None
            accepted_name: str | None = None
        else:
            selectable = True
            unselectable_reason = None
            accepted = classification[-1]
            accepted_id = accepted.source_taxon_id
            accepted_name = accepted.scientific_name
            resolved_ids.append(accepted_id)

        drafts.append(
            CatalogTaxonRow(
                id=row.source_taxon_id,
                scientific_name=row.scientific_name,
                authorship=row.authorship,
                rank=row.rank,
                status=row.taxonomic_status,
                accepted_id=accepted_id,
                accepted_name=accepted_name,
                family=family,
                selectable=selectable,
                unselectable_reason=unselectable_reason,
                in_collection_identity_id=None,
            )
        )

    membership = _collection_membership(database, resolved_ids)
    if not membership:
        return drafts
    return [
        item.model_copy(
            update={
                "in_collection_identity_id": (
                    membership.get(item.accepted_id) if item.accepted_id else None
                )
            }
        )
        for item in drafts
    ]


def _belongs_to_genus(
    db: sqlite3.Connection,
    row: _RawTaxonRow,
    genus_id: str,
    parent_cache: dict[str, tuple[str | None, str | None, str] | None],
) -> bool:
    """Walk accepted ancestors via cached PK lookups for homonym genera only."""
    if row.taxonomic_status == "unplaced":
        return False
    current: str | None = (
        row.accepted_source_taxon_id
        if row.taxonomic_status == "synonym"
        else row.parent_source_taxon_id
    )
    seen: set[str] = set()
    while current and current not in seen and len(seen) < 64:
        if current == genus_id:
            return True
        seen.add(current)
        if current not in parent_cache:
            fetched = db.execute(
                "SELECT parent_source_taxon_id, accepted_source_taxon_id, taxonomic_status "
                "FROM taxa WHERE source_taxon_id = ?",
                (current,),
            ).fetchone()
            if fetched is None:
                parent_cache[current] = None
            else:
                parent_cache[current] = (
                    str(fetched["parent_source_taxon_id"])
                    if fetched["parent_source_taxon_id"]
                    else None,
                    str(fetched["accepted_source_taxon_id"])
                    if fetched["accepted_source_taxon_id"]
                    else None,
                    str(fetched["taxonomic_status"]),
                )
        cached = parent_cache[current]
        if cached is None:
            return False
        parent_id, accepted_id, status = cached
        if status == "synonym":
            current = accepted_id
        elif status == "accepted":
            current = parent_id
        else:
            return False
    return False


def _run_bounded_range_scan(
    db: sqlite3.Connection,
    *,
    lo: str,
    hi: str,
    cursor_key: tuple[str, str, str] | None,
    limit: int,
    rank: str | None,
    include_synonyms: bool,
    homonym_genus_id: str | None,
    scan_cap: int,
) -> tuple[list[_RawTaxonRow], str | None, bool]:
    filtered = (rank is not None) or (not include_synonyms) or (homonym_genus_id is not None)
    sql_limit = (scan_cap + 1) if filtered else (limit + 1)

    if cursor_key is None:
        statement = (
            "SELECT source_taxon_id, parent_source_taxon_id, scientific_name, authorship, "
            "rank, taxonomic_status, accepted_source_taxon_id, search_name "
            "FROM taxa "
            "WHERE search_name >= ? AND search_name < ? "
            "ORDER BY search_name, authorship, source_taxon_id "
            "LIMIT ?"
        )
        params: tuple[object, ...] = (lo, hi, sql_limit)
    else:
        statement = (
            "SELECT source_taxon_id, parent_source_taxon_id, scientific_name, authorship, "
            "rank, taxonomic_status, accepted_source_taxon_id, search_name "
            "FROM taxa "
            "WHERE (search_name, authorship, source_taxon_id) > (?, ?, ?) AND search_name < ? "
            "ORDER BY search_name, authorship, source_taxon_id "
            "LIMIT ?"
        )
        params = (cursor_key[0], cursor_key[1], cursor_key[2], hi, sql_limit)

    raw_rows = [_row_from_sqlite(row) for row in db.execute(statement, params).fetchall()]

    if not filtered:
        if len(raw_rows) > limit:
            selected = raw_rows[:limit]
            last = selected[-1]
            return (
                selected,
                encode_keyset_cursor(last.search_name, last.authorship, last.source_taxon_id),
                False,
            )
        return raw_rows, None, False

    matches: list[_RawTaxonRow] = []
    examined = 0
    last_examined: _RawTaxonRow | None = None
    has_more_in_range = False
    parent_cache: dict[str, tuple[str | None, str | None, str] | None] = {}

    for row in raw_rows:
        if examined >= scan_cap:
            has_more_in_range = True
            break
        examined += 1
        last_examined = row

        if rank is not None and row.rank != rank:
            continue
        if not include_synonyms and row.taxonomic_status != "accepted":
            continue
        if homonym_genus_id is not None and not _belongs_to_genus(
            db, row, homonym_genus_id, parent_cache
        ):
            continue

        if len(matches) == limit:
            last_match = matches[-1]
            return (
                matches,
                encode_keyset_cursor(
                    last_match.search_name, last_match.authorship, last_match.source_taxon_id
                ),
                False,
            )
        matches.append(row)

    if has_more_in_range and last_examined is not None:
        return (
            matches,
            encode_keyset_cursor(
                last_examined.search_name,
                last_examined.authorship,
                last_examined.source_taxon_id,
            ),
            True,
        )
    return matches, None, False


def search_wfo(
    database: Session,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource,
    *,
    q: str,
    rank: str | None = None,
    include_synonyms: bool = True,
    cursor: str | None = None,
    limit: int = 50,
    scan_cap: int = SCAN_CAP,
) -> CatalogPageResponse:
    prefix = q.strip().casefold()
    upper = prefix + "\U0010ffff"
    cursor_key = decode_keyset_cursor(cursor) if cursor is not None else None
    if cursor_key is not None and cursor_key[0] < prefix:
        raise InvalidCursorError("Cursor does not match this search prefix.")

    wcvp_available, wcvp_preparing = probe_wcvp_status(wcvp_source)

    try:
        with closing(wfo_source.connect()) as db:
            metadata = wfo_source._read_metadata(db)

            # Fast path: accepted families are already cached in sorted order.
            if rank == "family" and not include_synonyms:
                cache = get_family_genera_cache(wfo_source, db=db, metadata=metadata)
                matching = [
                    fam
                    for fam in cache.families
                    if fam.search_name.startswith(prefix)
                    and (
                        cursor_key is None
                        or (fam.search_name, fam.authorship, fam.source_taxon_id) > cursor_key
                    )
                ]
                has_more = len(matching) > limit
                page_families = matching[:limit]
                next_cursor = (
                    encode_keyset_cursor(
                        page_families[-1].search_name,
                        page_families[-1].authorship,
                        page_families[-1].source_taxon_id,
                    )
                    if has_more and page_families
                    else None
                )
                membership = _collection_membership(
                    database, [fam.source_taxon_id for fam in page_families]
                )
                items = [
                    CatalogTaxonRow(
                        id=fam.source_taxon_id,
                        scientific_name=fam.scientific_name,
                        authorship=fam.authorship,
                        rank="family",
                        status="accepted",
                        accepted_id=fam.source_taxon_id,
                        accepted_name=fam.scientific_name,
                        family=fam.scientific_name,
                        selectable=True,
                        unselectable_reason=None,
                        in_collection_identity_id=membership.get(fam.source_taxon_id),
                    )
                    for fam in page_families
                ]
                return CatalogPageResponse(
                    items=items,
                    next_cursor=next_cursor,
                    partial=False,
                    source=metadata,
                    wcvp_available=wcvp_available,
                    wcvp_preparing=wcvp_preparing,
                )

            selected, next_cursor, partial = _run_bounded_range_scan(
                db,
                lo=prefix,
                hi=upper,
                cursor_key=cursor_key,
                limit=limit,
                rank=rank,
                include_synonyms=include_synonyms,
                homonym_genus_id=None,
                scan_cap=scan_cap,
            )
            items = _enrich_page(database, db, wfo_source, selected)
            return CatalogPageResponse(
                items=items,
                next_cursor=next_cursor,
                partial=partial,
                source=metadata,
                wcvp_available=wcvp_available,
                wcvp_preparing=wcvp_preparing,
            )
    except SourceUnavailableError:
        raise
    except (OSError, ValueError, sqlite3.Error) as error:
        raise SourceUnavailableError("The WFO catalogue cannot be searched.") from error


def list_families(
    database: Session,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource,
    *,
    cursor: str | None = None,
    limit: int = 50,
) -> CatalogPageResponse:
    offset = decode_index_cursor(cursor) if cursor is not None else 0
    wcvp_available, wcvp_preparing = probe_wcvp_status(wcvp_source)
    cache = get_family_genera_cache(wfo_source)

    page = cache.families[offset : offset + limit]
    next_offset = offset + len(page)
    next_cursor = encode_index_cursor(next_offset) if next_offset < len(cache.families) else None
    membership = _collection_membership(database, [fam.source_taxon_id for fam in page])

    items = [
        CatalogTaxonRow(
            id=fam.source_taxon_id,
            scientific_name=fam.scientific_name,
            authorship=fam.authorship,
            rank="family",
            status="accepted",
            accepted_id=fam.source_taxon_id,
            accepted_name=fam.scientific_name,
            family=fam.scientific_name,
            selectable=True,
            unselectable_reason=None,
            in_collection_identity_id=membership.get(fam.source_taxon_id),
        )
        for fam in page
    ]
    return CatalogPageResponse(
        items=items,
        next_cursor=next_cursor,
        partial=False,
        source=cache.metadata,
        wcvp_available=wcvp_available,
        wcvp_preparing=wcvp_preparing,
    )


def list_family_genera(
    database: Session,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource,
    *,
    family_id: str,
    cursor: str | None = None,
    limit: int = 50,
) -> CatalogPageResponse:
    offset = decode_index_cursor(cursor) if cursor is not None else 0
    wcvp_available, wcvp_preparing = probe_wcvp_status(wcvp_source)
    cache = get_family_genera_cache(wfo_source)

    family = cache.family_by_id.get(family_id)
    if family is None:
        raise CatalogNotFoundError("Accepted WFO family not found.")

    genera = cache.genera_by_family.get(family_id, ())
    page = genera[offset : offset + limit]
    next_offset = offset + len(page)
    next_cursor = encode_index_cursor(next_offset) if next_offset < len(genera) else None
    membership = _collection_membership(database, [genus.source_taxon_id for genus in page])

    items = [
        CatalogTaxonRow(
            id=genus.source_taxon_id,
            scientific_name=genus.scientific_name,
            authorship=genus.authorship,
            rank="genus",
            status="accepted",
            accepted_id=genus.source_taxon_id,
            accepted_name=genus.scientific_name,
            family=family.scientific_name,
            selectable=True,
            unselectable_reason=None,
            in_collection_identity_id=membership.get(genus.source_taxon_id),
        )
        for genus in page
    ]
    return CatalogPageResponse(
        items=items,
        next_cursor=next_cursor,
        partial=False,
        source=cache.metadata,
        wcvp_available=wcvp_available,
        wcvp_preparing=wcvp_preparing,
    )


def list_genus_taxa(
    database: Session,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource,
    *,
    genus_id: str,
    rank: str | None = None,
    include_synonyms: bool = True,
    cursor: str | None = None,
    limit: int = 50,
    scan_cap: int = SCAN_CAP,
) -> CatalogPageResponse:
    cursor_key = decode_keyset_cursor(cursor) if cursor is not None else None
    wcvp_available, wcvp_preparing = probe_wcvp_status(wcvp_source)

    try:
        with closing(wfo_source.connect()) as db:
            metadata = wfo_source._read_metadata(db)
            genus_row = db.execute(
                "SELECT source_taxon_id, rank, taxonomic_status, search_name "
                "FROM taxa WHERE source_taxon_id = ?",
                (genus_id,),
            ).fetchone()
            if (
                genus_row is None
                or str(genus_row["rank"]) != "genus"
                or str(genus_row["taxonomic_status"]) != "accepted"
            ):
                raise CatalogNotFoundError("Accepted WFO genus not found.")

            genus_search_name = str(genus_row["search_name"])
            lo = genus_search_name + " "
            hi = genus_search_name + "!"
            if cursor_key is not None and cursor_key[0] < lo:
                raise InvalidCursorError("Cursor does not match this genus.")

            cache = get_family_genera_cache(wfo_source, db=db, metadata=metadata)
            homonym_genus_id = (
                genus_id if genus_search_name in cache.homonym_genus_search_names else None
            )

            selected, next_cursor, partial = _run_bounded_range_scan(
                db,
                lo=lo,
                hi=hi,
                cursor_key=cursor_key,
                limit=limit,
                rank=rank,
                include_synonyms=include_synonyms,
                homonym_genus_id=homonym_genus_id,
                scan_cap=scan_cap,
            )
            items = _enrich_page(database, db, wfo_source, selected)
            return CatalogPageResponse(
                items=items,
                next_cursor=next_cursor,
                partial=partial,
                source=metadata,
                wcvp_available=wcvp_available,
                wcvp_preparing=wcvp_preparing,
            )
    except CatalogNotFoundError, InvalidCursorError, SourceUnavailableError:
        raise
    except (OSError, ValueError, sqlite3.Error) as error:
        raise SourceUnavailableError("The WFO genus taxa cannot be read.") from error
