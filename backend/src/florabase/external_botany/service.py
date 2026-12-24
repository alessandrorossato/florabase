from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Any, cast
from uuid import UUID, uuid7

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.external_botany.model import ExternalProviderCache, ExternalTaxonLink
from florabase.external_botany.occurrence_grid import prune_if_unreferenced
from florabase.external_botany.provider import (
    GbifBotanicalProvider,
    ProviderError,
)
from florabase.external_botany.schemas import (
    ExternalTaxonLinkResponse,
    TaxonCandidate,
    TaxonSearchResponse,
)
from florabase.taxonomy.staleness import name_key


def utc_now() -> datetime:
    return datetime.now(UTC)


def _search_key(query: str) -> str:
    digest = sha256(" ".join(query.casefold().split()).encode()).hexdigest()
    return f"match-v2-colxr:{digest}"


def _taxon_key(external_id: str, scientific_name: str) -> str:
    request = f"{external_id}\x00{' '.join(scientific_name.casefold().split())}"
    return f"taxon-v2-colxr:{sha256(request.encode()).hexdigest()}"


class DemoCacheMissError(Exception):
    """Raised in read-only demo mode when an external provider lookup misses local cache."""


async def _payload(
    database: Session,
    provider: GbifBotanicalProvider,
    resource_key: str,
    fetch: Callable[[], Awaitable[dict[str, object]]],
    ttl_seconds: int,
    *,
    force: bool = False,
    allow_stale_on_error: bool = False,
    cache_only: bool = False,
) -> tuple[dict[str, object], datetime, bool, bool, str | None]:
    cached = database.get(ExternalProviderCache, (provider.provider_id, resource_key))
    now = utc_now()
    if cache_only:
        if cached is None:
            raise DemoCacheMissError()
        stale = cached.fetched_at < now - timedelta(seconds=ttl_seconds)
        return cached.payload, cached.fetched_at, True, stale, None
    if (
        cached is not None
        and not force
        and cached.fetched_at >= now - timedelta(seconds=ttl_seconds)
    ):
        return cached.payload, cached.fetched_at, True, False, None
    try:
        payload = await fetch()
    except ProviderError as error:
        if cached is not None and allow_stale_on_error:
            return cached.payload, cached.fetched_at, True, True, error.code
        raise
    statement = insert(ExternalProviderCache).values(
        provider=provider.provider_id,
        resource_key=resource_key,
        fetched_at=now,
        payload=payload,
    )
    statement = statement.on_conflict_do_update(
        index_elements=[ExternalProviderCache.provider, ExternalProviderCache.resource_key],
        set_={"fetched_at": now, "payload": payload},
    )
    database.execute(statement)
    database.flush()
    return payload, now, False, False, None


async def search_taxa(
    database: Session,
    provider: GbifBotanicalProvider,
    query: str,
    ttl_seconds: int,
    *,
    cache_only: bool = False,
) -> TaxonSearchResponse:
    payload, fetched_at, from_cache, stale, provider_error = await _payload(
        database,
        provider,
        _search_key(query),
        lambda: provider.search_payload(query),
        ttl_seconds,
        allow_stale_on_error=True,
        cache_only=cache_only,
    )
    candidates = provider.normalize_search(payload)
    return TaxonSearchResponse(
        provider=provider.provider_id,
        query=query,
        fetched_at=fetched_at,
        from_cache=from_cache,
        stale=stale,
        provider_error=provider_error,
        candidates=candidates,
    )


async def _fetch_taxon(
    database: Session,
    provider: GbifBotanicalProvider,
    external_id: str,
    scientific_name: str,
    ttl_seconds: int,
    *,
    force: bool = False,
    allow_stale_on_error: bool = False,
) -> tuple[TaxonCandidate, datetime, bool, str | None]:
    payload, fetched_at, _, stale, provider_error = await _payload(
        database,
        provider,
        _taxon_key(external_id, scientific_name),
        lambda: provider.taxon_payload(scientific_name),
        ttl_seconds,
        force=force,
        allow_stale_on_error=allow_stale_on_error,
    )
    return provider.normalize_taxon(payload, external_id), fetched_at, stale, provider_error


def get_link(database: Session, identity_id: UUID) -> ExternalTaxonLink | None:
    return database.scalar(
        select(ExternalTaxonLink).where(
            ExternalTaxonLink.botanical_identity_id == identity_id,
            ExternalTaxonLink.provider == "gbif",
        )
    )


def link_outdated(link: ExternalTaxonLink, identity: BotanicalIdentity) -> bool:
    """The identity has another name than the one this link was confirmed for."""
    return name_key(link.identity_scientific_name) != name_key(identity.scientific_name)


def keep_link_after_correction(
    database: Session, identity_id: UUID, previous_name: str, name: str
) -> None:
    """An accepted-name correction renames the same species, so its GBIF link stays confirmed.

    A link that came with a name before that still needs another look.
    """
    database.execute(
        update(ExternalTaxonLink)
        .where(
            ExternalTaxonLink.botanical_identity_id == identity_id,
            func.lower(ExternalTaxonLink.identity_scientific_name) == previous_name.lower(),
        )
        .values(identity_scientific_name=name)
        .execution_options(synchronize_session=False)
    )


def _candidate_values(candidate: TaxonCandidate) -> dict[str, Any]:
    return candidate.model_dump(exclude={"match_type", "confidence", "issues"})


async def confirm_link(
    database: Session,
    provider: GbifBotanicalProvider,
    identity_id: UUID,
    external_id: str,
    scientific_name: str,
    ttl_seconds: int,
) -> ExternalTaxonLink:
    # Read before asking GBIF: a rename meanwhile leaves the link with the name it was chosen for.
    identity_name = database.scalar(
        select(BotanicalIdentity.scientific_name).where(BotanicalIdentity.id == identity_id)
    )
    previous_link = get_link(database, identity_id)
    previous_external_id = previous_link.external_id if previous_link is not None else None
    candidate, fetched_at, _, _ = await _fetch_taxon(
        database, provider, external_id, scientific_name, ttl_seconds
    )
    now = utc_now()
    values = _candidate_values(candidate)
    values.update(
        id=uuid7(),
        botanical_identity_id=identity_id,
        identity_scientific_name=identity_name,
        provider=provider.provider_id,
        linked_at=now,
        last_refreshed_at=fetched_at,
        last_refresh_attempt_at=now,
        refresh_error=None,
    )
    base_statement = insert(ExternalTaxonLink).values(**values)
    excluded = base_statement.excluded
    upsert_statement = base_statement.on_conflict_do_update(
        constraint="uq_external_taxon_links_identity_provider",
        set_={
            column: getattr(excluded, column)
            for column in values
            if column not in {"id", "botanical_identity_id", "provider"}
        },
    ).returning(ExternalTaxonLink)
    # The previous link may already sit in the identity map; refresh it from RETURNING.
    link = database.scalar(upsert_statement.execution_options(populate_existing=True))
    assert link is not None
    database.flush()
    if previous_external_id is not None and previous_external_id != link.external_id:
        prune_if_unreferenced(database, provider.provider_id, previous_external_id)
    return link


async def refresh_link(
    database: Session,
    provider: GbifBotanicalProvider,
    link: ExternalTaxonLink,
    ttl_seconds: int,
) -> ExternalTaxonLink:
    now = utc_now()
    link.last_refresh_attempt_at = now
    try:
        candidate, fetched_at, stale, provider_error = await _fetch_taxon(
            database,
            provider,
            link.external_id,
            link.scientific_name,
            ttl_seconds,
            force=True,
            allow_stale_on_error=True,
        )
    except ProviderError as error:
        link.refresh_error = error.code
        database.flush()
        return link
    if stale:
        link.refresh_error = provider_error
        database.flush()
        return link
    previous_external_id = link.external_id
    for field, value in _candidate_values(candidate).items():
        setattr(link, field, value)
    link.last_refreshed_at = fetched_at
    link.refresh_error = None
    database.flush()
    if link.external_id != previous_external_id:
        prune_if_unreferenced(database, link.provider, previous_external_id)
    return link


def unlink(database: Session, identity_id: UUID) -> bool:
    existing = get_link(database, identity_id)
    previous = (existing.provider, existing.external_id) if existing is not None else None
    result = cast(
        CursorResult[Any],
        database.execute(
            delete(ExternalTaxonLink).where(
                ExternalTaxonLink.botanical_identity_id == identity_id,
                ExternalTaxonLink.provider == "gbif",
            )
        ),
    )
    if result.rowcount and previous is not None:
        prune_if_unreferenced(database, *previous)
    return bool(result.rowcount)


def link_response(
    link: ExternalTaxonLink, identity: BotanicalIdentity, ttl_seconds: int
) -> ExternalTaxonLinkResponse:
    stale = link.last_refreshed_at < utc_now() - timedelta(seconds=ttl_seconds)
    return ExternalTaxonLinkResponse.from_model(
        link, stale=stale, needs_review=link_outdated(link, identity)
    )
