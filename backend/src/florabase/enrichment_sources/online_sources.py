"""Online automatic enrichment sources: GBIF, Wikidata, Wikipedia and Commons (ENRICHMENT-006)."""

from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any
from urllib.parse import quote
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity, BotanicalIdentityCommonName
from florabase.botanical_identities.service import add_missing_common_names
from florabase.botanical_profiles.enrichment import apply_wikipedia_description_if_empty
from florabase.botanical_profiles.model import MAX_PROFILE_SECTION_LENGTH, BotanicalProfile
from florabase.collection_photos.schemas import validate_external_cover_url
from florabase.collection_photos.service import get_identity_cover
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.online_client import (
    WIKIPEDIA_DELAY_FACTOR,
    OnlineHttpClient,
    OnlineSourceUnavailableError,
    run_async,
    strip_html_text,
    trim_at_sentence_boundary,
)
from florabase.enrichment_sources.schemas import Availability, FillKind, SourceKind, SourceStatus
from florabase.enrichment_sources.state import (
    WIKIDATA_ITEM_RE,
    SourceResult,
    current_wikidata_item,
    item_articles,
    online_enrichment_enabled,
    online_enrichment_languages,
)
from florabase.external_botany import service as external_botany_service
from florabase.external_botany.provider import (
    GbifBotanicalProvider,
    ProviderError,
    ProviderNotFoundError,
    ProviderRateLimitedError,
)
from florabase.species_articles import lineage
from florabase.species_articles import service as species_articles_service
from florabase.species_articles.fetch import ArticleNotUsableError, fetch_article
from florabase.species_articles.service import ArticleReader
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyEvidence
from florabase.taxonomy.staleness import species_changed

if TYPE_CHECKING:
    from florabase.enrichment_sources.registry import RunContext

WIKIDATA_API_URL = "https://www.wikidata.org/w/api.php"
COMMONS_API_URL = "https://commons.wikimedia.org/w/api.php"
WIKIPEDIA_LICENCE_LABEL = "CC BY-SA 4.0"
WIKIPEDIA_LICENCE_URL = "https://creativecommons.org/licenses/by-sa/4.0/"

# Full articles are heavier than the other calls, so they are spaced ten times wider.
ARTICLE_DELAY_FACTOR = WIKIPEDIA_DELAY_FACTOR

_WIKISITE_RE = re.compile(r"^([a-z]{2,3})wiki$")


def _online_availability(context: RunContext) -> Availability:
    return "ready" if online_enrichment_enabled(context.database) else "online_disabled"


def _normalize_single_line(value: object, *, max_length: int) -> str | None:
    if not isinstance(value, str):
        return None
    collapsed = " ".join(value.split())
    if not collapsed or any(ord(ch) < 32 or ord(ch) == 127 for ch in collapsed):
        return None
    if len(collapsed) > max_length:
        return None
    return collapsed


def _safe_https_url(value: object) -> str | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return validate_external_cover_url(value.strip())
    except ValueError:
        return None


def _rank_order(claim: Mapping[str, Any]) -> int:
    rank = claim.get("rank")
    if rank == "preferred":
        return 0
    if rank == "normal":
        return 1
    return 2


def _extract_p1843_names(entity: Mapping[str, Any], language: str) -> list[str]:
    claims = entity.get("claims")
    if not isinstance(claims, dict):
        return []
    raw_claims = claims.get("P1843")
    if not isinstance(raw_claims, list):
        return []
    ordered = sorted(
        (c for c in raw_claims if isinstance(c, dict) and c.get("rank") != "deprecated"),
        key=_rank_order,
    )
    names: list[str] = []
    seen: set[str] = set()
    for claim in ordered:
        mainsnak = claim.get("mainsnak")
        if not isinstance(mainsnak, dict) or mainsnak.get("snaktype") != "value":
            continue
        datavalue = mainsnak.get("datavalue")
        if not isinstance(datavalue, dict) or datavalue.get("type") != "monolingualtext":
            continue
        val = datavalue.get("value")
        if not isinstance(val, dict) or val.get("language") != language:
            continue
        cleaned = _normalize_single_line(val.get("text"), max_length=160)
        if cleaned and cleaned.casefold() not in seen:
            seen.add(cleaned.casefold())
            names.append(cleaned)
    return names


def _extract_label_fallback(
    entity: Mapping[str, Any], language: str, scientific_name: str
) -> str | None:
    labels = entity.get("labels")
    if not isinstance(labels, dict):
        return None
    entry = labels.get(language)
    if not isinstance(entry, dict):
        return None
    cleaned = _normalize_single_line(entry.get("value"), max_length=160)
    if not cleaned:
        return None
    if cleaned.casefold() == " ".join(scientific_name.split()).casefold():
        return None
    return cleaned


def _extract_sitelinks(entity: Mapping[str, Any]) -> dict[str, str]:
    raw = entity.get("sitelinks")
    if not isinstance(raw, dict):
        return {}
    result: dict[str, str] = {}
    for site, entry in raw.items():
        if not isinstance(site, str) or not isinstance(entry, dict):
            continue
        match = _WIKISITE_RE.match(site)
        if not match:
            continue
        title = _normalize_single_line(entry.get("title"), max_length=255)
        if title:
            result[match.group(1)] = title
    return result


def _extract_p18_image(entity: Mapping[str, Any]) -> str | None:
    claims = entity.get("claims")
    if not isinstance(claims, dict):
        return None
    raw_claims = claims.get("P18")
    if not isinstance(raw_claims, list):
        return None
    ordered = sorted(
        (c for c in raw_claims if isinstance(c, dict) and c.get("rank") != "deprecated"),
        key=_rank_order,
    )
    for claim in ordered:
        mainsnak = claim.get("mainsnak")
        if not isinstance(mainsnak, dict) or mainsnak.get("snaktype") != "value":
            continue
        datavalue = mainsnak.get("datavalue")
        if not isinstance(datavalue, dict):
            continue
        value = _normalize_single_line(datavalue.get("value"), max_length=255)
        if value:
            return value
    return None


async def _fetch_wikidata_entity(
    client: OnlineHttpClient, qid: str, props: str
) -> dict[str, Any] | None:
    payload = await client.get_json(
        WIKIDATA_API_URL,
        params={
            "action": "wbgetentities",
            "ids": qid,
            "props": props,
            "format": "json",
        },
    )
    if payload is None:
        return None
    entities = payload.get("entities")
    if not isinstance(entities, dict):
        return None
    entity = entities.get(qid)
    if not isinstance(entity, dict) or "missing" in entity:
        return None
    return entity


class GbifOnlineSource:
    """GBIF: single exact, accepted, kingdom-Plantae match for occurrence maps."""

    key = "gbif"
    kind: SourceKind = "online"
    fills: tuple[FillKind, ...] = ("occurrence",)

    def availability(self, context: RunContext) -> Availability:
        return _online_availability(context)

    def run(self, context: RunContext, identity_id: UUID) -> SourceResult:
        database = context.database
        identity = database.get(BotanicalIdentity, identity_id)
        if identity is None or identity.merged_into_id is not None:
            return SourceResult("not_found", "identity_not_found")
        link = external_botany_service.get_link(database, identity_id)
        # A link of another name is replaced, but only by a match as certain as a first one.
        if link is not None and not external_botany_service.link_outdated(link, identity):
            return SourceResult("linked")

        checked_name = identity.scientific_name
        query = (
            f"{identity.scientific_name} {identity.authorship}".strip()
            if identity.authorship
            else identity.scientific_name
        )
        settings = context.resolve_settings()
        provider = GbifBotanicalProvider(settings, transport=context.online_transport)
        try:
            search = run_async(
                external_botany_service.search_taxa(
                    database,
                    provider,
                    query,
                    settings.botanical_cache_ttl_seconds,
                )
            )
        except ProviderNotFoundError:
            return SourceResult("not_found", "no_match_found", "No matching taxon found in GBIF.")
        except ProviderRateLimitedError as error:
            return SourceResult("unavailable", "rate_limited", str(error)[:500])
        except ProviderError as error:
            return SourceResult("unavailable", error.code, str(error)[:500])

        candidates = search.candidates
        if not candidates:
            if search.provider_error:
                return SourceResult("unavailable", search.provider_error)
            return SourceResult("not_found", "no_match_found", "No matching taxon found in GBIF.")
        if len(candidates) > 1:
            return SourceResult(
                "needs_review",
                "multiple_candidates",
                "Multiple GBIF candidates matched this name.",
            )

        candidate = candidates[0]
        if (candidate.kingdom or "").casefold() != "plantae":
            return SourceResult(
                "needs_review",
                "non_plantae_match",
                "GBIF matched a taxon outside Plantae.",
            )
        if (candidate.match_type or "").upper() != "EXACT":
            return SourceResult(
                "needs_review",
                "fuzzy_match",
                "GBIF returned a non-exact match.",
            )
        candidate_name = " ".join((candidate.canonical_name or candidate.scientific_name).split())
        expected_name = " ".join(checked_name.split())
        if candidate_name.casefold() != expected_name.casefold():
            return SourceResult(
                "needs_review",
                "name_mismatch",
                "GBIF matched a different scientific name.",
            )
        if (candidate.taxonomic_status or "").upper() != "ACCEPTED":
            return SourceResult(
                "needs_review",
                "synonym_or_unaccepted",
                "GBIF matched a synonym or unaccepted name.",
            )

        try:
            saved = run_async(
                external_botany_service.confirm_match(
                    database,
                    provider,
                    identity_id,
                    candidate,
                    checked_name,
                    settings.botanical_cache_ttl_seconds,
                )
            )
        except ProviderRateLimitedError as error:
            return SourceResult("unavailable", "rate_limited", str(error)[:500])
        except ProviderError as error:
            return SourceResult("unavailable", error.code, str(error)[:500])

        if not saved:
            return SourceResult(
                "not_found", "identity_not_found", "The identity changed during the lookup."
            )
        return SourceResult("linked")


def _taxon_statement(database: Session, identity: BotanicalIdentity) -> tuple[str, str] | None:
    """The confirmed identifier Wikidata can match, if it still is the identity's own species.

    A rename leaves the WFO and GBIF links of the old name in place until somebody looks again.
    """
    wfo_link = database.get(WfoLink, identity.id)
    if wfo_link is not None and not species_changed(
        TaxonomyEvidence.model_validate(wfo_link.evidence), identity
    ):
        return "P7715", wfo_link.external_id
    gbif_link = external_botany_service.get_link(database, identity.id)
    if gbif_link is not None and not external_botany_service.link_outdated(gbif_link, identity):
        return wikidata_gbif_statement(gbif_link.external_id)
    return None


def wikidata_gbif_statement(external_id: str) -> tuple[str, str]:
    """GBIF's older numeric keys are P846; its newer ones are Catalogue of Life ids (P10585)."""
    return ("P846" if external_id.isdigit() else "P10585"), external_id


class WikidataOnlineSource:
    """Wikidata: deterministic item by WFO (P7715) or GBIF link id, filling empty common names."""

    key = "wikidata"
    kind: SourceKind = "online"
    fills: tuple[FillKind, ...] = ("common_names",)

    def availability(self, context: RunContext) -> Availability:
        return _online_availability(context)

    def run(self, context: RunContext, identity_id: UUID) -> SourceResult:
        database = context.database
        identity = database.get(BotanicalIdentity, identity_id)
        if identity is None or identity.merged_into_id is not None:
            return SourceResult("not_found", "identity_not_found")

        scientific_name = identity.scientific_name
        statement = _taxon_statement(database, identity)
        if statement is None:
            if (
                database.get(WfoLink, identity_id) is not None
                or external_botany_service.get_link(database, identity_id) is not None
            ):
                return SourceResult(
                    "not_found",
                    "taxon_id_other_name",
                    "The WFO or GBIF link is for another name. Link WFO to this name.",
                )
            return SourceResult(
                "not_found",
                "taxon_id_missing",
                "Link WFO or GBIF first so Wikidata can match by taxon identifier.",
            )
        prop, external_id = statement

        client = context.http_client()
        try:
            search_payload = run_async(
                client.get_json(
                    WIKIDATA_API_URL,
                    params={
                        "action": "query",
                        "list": "search",
                        "srsearch": f'haswbstatement:"{prop}={external_id}"',
                        "srnamespace": "0",
                        "srlimit": "2",
                        "format": "json",
                    },
                )
            )
        except OnlineSourceUnavailableError as error:
            return SourceResult("unavailable", error.code, error.message[:500])

        if search_payload is None:
            return SourceResult(
                "not_found", "no_match_found", "No Wikidata item matches this taxon identifier."
            )

        query_section = search_payload.get("query")
        raw_hits = query_section.get("search") if isinstance(query_section, dict) else []
        qids: list[str] = []
        if isinstance(raw_hits, list):
            for hit in raw_hits:
                if isinstance(hit, dict):
                    title = hit.get("title")
                    if (
                        isinstance(title, str)
                        and WIKIDATA_ITEM_RE.match(title)
                        and title not in qids
                    ):
                        qids.append(title)

        if not qids:
            return SourceResult(
                "not_found", "no_match_found", "No Wikidata item matches this taxon identifier."
            )
        if len(qids) > 1:
            return SourceResult(
                "needs_review",
                "multiple_wikidata_items",
                "Multiple Wikidata items match this taxon identifier.",
            )

        qid = qids[0]
        try:
            entity = run_async(_fetch_wikidata_entity(client, qid, "labels|claims|sitelinks"))
        except OnlineSourceUnavailableError as error:
            return SourceResult("unavailable", error.code, error.message[:500])

        if entity is None:
            return SourceResult(
                "not_found", "no_match_found", "The matched Wikidata item could not be loaded."
            )

        locked_identity = database.scalar(
            select(BotanicalIdentity)
            .where(BotanicalIdentity.id == identity_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if (
            locked_identity is None
            or locked_identity.merged_into_id is not None
            or locked_identity.scientific_name != scientific_name
        ):
            return SourceResult("not_found", "identity_not_found")
        species_articles_service.drop_articles_of_other_items(database, identity_id, qid)

        languages = online_enrichment_languages(database)
        existing_languages = set(
            database.scalars(
                select(BotanicalIdentityCommonName.language).where(
                    BotanicalIdentityCommonName.botanical_identity_id == identity_id,
                    BotanicalIdentityCommonName.language.is_not(None),
                )
            )
        )
        entries_to_add: list[tuple[str | None, str]] = []
        for lang in languages:
            if lang in existing_languages:
                continue
            p1843 = _extract_p1843_names(entity, lang)
            if p1843:
                for name in p1843:
                    entries_to_add.append((lang, name))
            else:
                fallback = _extract_label_fallback(entity, lang, locked_identity.scientific_name)
                if fallback:
                    entries_to_add.append((lang, fallback))

        if entries_to_add:
            add_missing_common_names(database, locked_identity, entries_to_add, source="wikidata")

        details: dict[str, object] = {
            "qid": qid,
            "scientific_name": scientific_name,
            "sitelinks": _extract_sitelinks(entity),
            "image": _extract_p18_image(entity),
        }
        return SourceResult("linked", details=details)


class WikipediaOnlineSource:
    """Wikipedia: an empty profile description, and the full article for the About tab."""

    key = "wikipedia"
    kind: SourceKind = "online"
    fills: tuple[FillKind, ...] = ("profile",)

    def availability(self, context: RunContext) -> Availability:
        return _online_availability(context)

    def run(self, context: RunContext, identity_id: UUID) -> SourceResult:
        database = context.database
        identity = database.get(BotanicalIdentity, identity_id)
        if identity is None or identity.merged_into_id is not None:
            return SourceResult("not_found", "identity_not_found")

        lineage_failure = self._save_lineage(context, identity)
        result = self._save_articles(context, identity)
        # The status is about the article. Missing taxa are asked again by the next refresh, except
        # that a service asking to wait has this source run once more.
        if (
            result.status != "unavailable"
            and lineage_failure is not None
            and lineage_failure.reason_code == "rate_limited"
        ):
            return lineage_failure
        return result

    def _save_lineage(
        self, context: RunContext, identity: BotanicalIdentity
    ) -> SourceResult | None:
        """Save what order, family and genus are, once per taxon; only a failure is returned."""
        database = context.database
        languages = online_enrichment_languages(database)
        max_age = context.articles_not_older_than()
        if max_age is not None:
            # "Check for a newer version" is about the article: recent taxa are not asked again.
            max_age = max(max_age, species_articles_service.RECENT)
        taxa = lineage.missing_taxa(
            database, lineage.identity_lineage(database, identity), languages, max_age=max_age
        )
        if not taxa:
            return None
        database.commit()
        try:
            openings = lineage.fetch_openings(context.http_client(), taxa, languages)
        except OnlineSourceUnavailableError as error:
            return SourceResult("unavailable", error.code, error.message[:500])
        lineage.save_openings(database, openings, retrieved_at=datetime.now(UTC))
        database.commit()
        return None

    def _save_articles(self, context: RunContext, identity: BotanicalIdentity) -> SourceResult:
        """The article of every configured language that has one, plus any picked by the owner."""
        database = context.database
        identity_id, scientific_name = identity.id, identity.scientific_name
        read = species_articles_service.articles_read(database, identity)
        item = current_wikidata_item(database, identity)
        qid = str(item["qid"]) if item is not None else None
        if item is not None and not isinstance(item.get("sitelinks"), dict):
            try:
                entity = run_async(
                    _fetch_wikidata_entity(context.http_client(), str(qid), "sitelinks")
                )
            except OnlineSourceUnavailableError as error:
                return SourceResult("unavailable", error.code, error.message[:500])
            item = {"sitelinks": _extract_sitelinks(entity) if entity is not None else {}}
        titles = item_articles(item)

        languages = online_enrichment_languages(database)
        first = next((language for language in languages if language in titles), None)
        if first is not None and qid is not None and not context.articles_only:
            described = self._describe(context, identity_id, first, titles[first], qid)
        else:
            described = SourceResult("linked")
        usable = described.reason_code not in {"article_not_found", "disambiguation_page"}
        targets: list[tuple[str, str, str | None]] = []
        for language in languages:
            link = read.get(language)
            if link is not None and link.chosen:
                targets.append((language, link.title, None))
            elif language in titles and (usable or language != first):
                targets.append((language, titles[language], qid))
        if not targets:
            if described.status != "linked":
                return described
            return (
                SourceResult(
                    "not_found",
                    "wikidata_item_missing",
                    "No Wikidata item is linked for this taxon.",
                )
                if item is None
                else SourceResult(
                    "not_found",
                    "no_sitelink",
                    "No Wikipedia article is available in the configured languages.",
                )
            )
        # The first language's article counts, unless the owner reads another one instead.
        picked = {language for language, _, target_item in targets if target_item is None}
        described_failed = described.status == "unavailable" or (not usable and first not in picked)
        failure = described if described_failed else None
        for language, title, target_item in targets:
            saved = self._save_article(
                context, ArticleReader(identity_id, scientific_name, target_item), language, title
            )
            if saved.reason_code == "identity_not_found":
                return saved
            # One article that cannot be read says nothing about the other languages.
            # A service that asks to wait comes first: then the job waits and tries again.
            # An extra language saved for the first time stays offered if it fails, without
            # hiding that the first article is linked.
            if saved.status != "linked":
                counts = language == first or target_item is None or language in read
                if saved.reason_code == "rate_limited" or (counts and failure is None):
                    failure = saved
        return failure or SourceResult("linked")

    def _save_article(
        self, context: RunContext, reader: ArticleReader, lang: str, title: str
    ) -> SourceResult:
        """Save the article; on any failure the version already saved stays as it is."""
        database = context.database
        changed = SourceResult(
            "not_found", "identity_not_found", "The identity changed during the lookup."
        )
        if not species_articles_service.still_reads(database, reader):
            return changed
        picked = title if reader.wikidata_item is None else None
        if species_articles_service.picked_title(database, reader, lang) != picked:
            # The owner chose meanwhile, and that choice is newer than this lookup.
            return SourceResult("linked")
        if species_articles_service.reuse_article(
            database, reader, lang, title, max_age=context.articles_not_older_than()
        ):
            return SourceResult("linked")
        # The request can take a while: hold no lock and no transaction meanwhile.
        database.commit()
        try:
            fetched = fetch_article(
                context.http_client(),
                lang,
                title,
                host_interval_seconds=context.request_delay_seconds * ARTICLE_DELAY_FACTOR,
            )
        except OnlineSourceUnavailableError as error:
            return SourceResult("unavailable", error.code, error.message[:500])
        except ArticleNotUsableError as error:
            status: SourceStatus = (
                "unavailable" if error.code == "invalid_response" else "not_found"
            )
            return SourceResult(status, error.code, error.message)
        if not species_articles_service.still_reads(database, reader):
            return changed
        if species_articles_service.picked_title(database, reader, lang) != picked:
            return SourceResult("linked")
        if picked is not None and not species_articles_service.reads_page(
            database, reader, lang, fetched.page_id
        ):
            # The picked page now redirects to another article: keep the text the owner chose.
            return SourceResult(
                "not_found", "article_not_found", "The article you picked now leads to another one."
            )
        species_articles_service.save_article(
            database, reader, fetched, retrieved_at=datetime.now(UTC)
        )
        return SourceResult("linked")

    def _describe(
        self, context: RunContext, identity_id: UUID, lang: str, sitelink_title: str, qid: str
    ) -> SourceResult:
        """Fill the profile description from the article summary, only when it is empty."""
        database = context.database
        profile = database.get(BotanicalProfile, identity_id)
        if profile is not None and profile.description is not None:
            return SourceResult("linked")

        encoded_title = quote(sitelink_title.replace(" ", "_"), safe="")
        summary_url = f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{encoded_title}"
        try:
            payload = run_async(
                context.http_client().get_json(summary_url, max_same_host_redirects=3)
            )
        except OnlineSourceUnavailableError as error:
            return SourceResult("unavailable", error.code, error.message[:500])

        if payload is None:
            return SourceResult(
                "not_found",
                "article_not_found",
                "The linked Wikipedia article was not found.",
            )
        if payload.get("type") == "disambiguation":
            return SourceResult(
                "not_found",
                "disambiguation_page",
                "The linked Wikipedia page is a disambiguation page.",
            )

        raw_extract = payload.get("extract")
        if not isinstance(raw_extract, str) or not raw_extract.strip():
            return SourceResult(
                "not_found",
                "empty_summary",
                "The Wikipedia article has no plain-text summary.",
            )
        description = trim_at_sentence_boundary(raw_extract, MAX_PROFILE_SECTION_LENGTH)
        if not description:
            return SourceResult(
                "not_found",
                "empty_summary",
                "The Wikipedia article has no plain-text summary.",
            )

        titles_obj = payload.get("titles")
        article_title = (
            _normalize_single_line(
                titles_obj.get("normalized") if isinstance(titles_obj, dict) else None,
                max_length=255,
            )
            or _normalize_single_line(payload.get("title"), max_length=255)
            or sitelink_title
        )
        revision_raw = payload.get("revision")
        revision = (
            _normalize_single_line(str(revision_raw), max_length=64)
            if revision_raw is not None
            else None
        ) or "unknown"
        pageid_raw = payload.get("pageid")
        source_record_id = (
            _normalize_single_line(f"{lang}:{pageid_raw}", max_length=255)
            if pageid_raw is not None
            else _normalize_single_line(f"{lang}:{article_title}", max_length=255)
        ) or f"{lang}:{qid}"

        content_urls = payload.get("content_urls")
        desktop = content_urls.get("desktop") if isinstance(content_urls, dict) else None
        source_url = _safe_https_url(desktop.get("page") if isinstance(desktop, dict) else None)
        if source_url is None:
            wiki_slug = quote(article_title.replace(" ", "_"), safe="/:()")
            source_url = f"https://{lang}.wikipedia.org/wiki/{wiki_slug}"

        attribution_text = f"From the Wikipedia article '{article_title}'"[:2000]
        outcome = apply_wikipedia_description_if_empty(
            database,
            identity_id,
            description=description,
            source_record_id=source_record_id,
            source_version=revision,
            licence_label=WIKIPEDIA_LICENCE_LABEL,
            licence_url=WIKIPEDIA_LICENCE_URL,
            attribution_text=attribution_text,
            source_url=source_url,
            language=lang,
            retrieved_at=datetime.now(UTC),
            actor_user_id=context.actor_user_id,
        )
        if outcome in {"applied", "skipped_non_empty"}:
            return SourceResult("linked")
        return SourceResult(
            "not_found", "empty_summary", "The Wikipedia summary could not be applied."
        )


def _normalize_commons_file_key(title: str) -> str:
    stripped = title.strip()
    if stripped.lower().startswith("file:"):
        stripped = stripped[5:].strip()
    return " ".join(stripped.replace("_", " ").split())


def _commons_special_filepath_url(file_title: str) -> str | None:
    filename = _normalize_commons_file_key(file_title)
    if not filename:
        return None
    return (
        "https://commons.wikimedia.org/wiki/Special:FilePath/"
        f"{quote(filename.replace(' ', '_'), safe='()')}"
    )


def _dismissed_commons_file_title(database: Session, identity_id: UUID) -> str | None:
    existing = database.get(EnrichmentSourceState, (identity_id, "commons"))
    if (
        existing is None
        or existing.status is not None
        or existing.reason_code != "photo_dismissed"
        or not isinstance(existing.details, dict)
    ):
        return None
    raw = existing.details.get("file_title")
    return raw.strip() if isinstance(raw, str) and raw.strip() else None


class CommonsOnlineSource:
    """Wikimedia Commons: fetch image metadata only and store a reviewable photo suggestion."""

    key = "commons"
    kind: SourceKind = "online"
    fills: tuple[FillKind, ...] = ("photo",)

    def availability(self, context: RunContext) -> Availability:
        return _online_availability(context)

    def run(self, context: RunContext, identity_id: UUID) -> SourceResult:
        database = context.database
        identity = database.get(BotanicalIdentity, identity_id)
        if identity is None or identity.merged_into_id is not None:
            return SourceResult("not_found", "identity_not_found")
        if get_identity_cover(database, identity_id) is not None:
            return SourceResult("linked")

        wd_details = current_wikidata_item(database, identity)
        if wd_details is None:
            return SourceResult(
                "not_found",
                "wikidata_item_missing",
                "No Wikidata item is linked for this taxon.",
            )

        qid = str(wd_details["qid"])
        if "image" in wd_details:
            raw_image = wd_details["image"]
            image_name = raw_image if isinstance(raw_image, str) and raw_image.strip() else None
        else:
            try:
                entity = run_async(_fetch_wikidata_entity(context.http_client(), qid, "claims"))
            except OnlineSourceUnavailableError as error:
                return SourceResult("unavailable", error.code, error.message[:500])
            image_name = _extract_p18_image(entity) if entity is not None else None

        if image_name is None:
            return SourceResult(
                "not_found",
                "no_commons_image",
                "No Wikimedia Commons image is listed on the Wikidata item.",
            )

        file_title = image_name if image_name.startswith("File:") else f"File:{image_name}"
        dismissed_title = _dismissed_commons_file_title(database, identity_id)
        if dismissed_title is not None and _normalize_commons_file_key(
            dismissed_title
        ) == _normalize_commons_file_key(file_title):
            return SourceResult(
                None,
                "photo_dismissed",
                details={"file_title": dismissed_title},
            )

        try:
            payload = run_async(
                context.http_client().get_json(
                    COMMONS_API_URL,
                    params={
                        "action": "query",
                        "titles": file_title,
                        "prop": "imageinfo",
                        "iiprop": "url|extmetadata",
                        "iiurlwidth": "320",
                        "format": "json",
                    },
                )
            )
        except OnlineSourceUnavailableError as error:
            return SourceResult("unavailable", error.code, error.message[:500])

        if payload is None:
            return SourceResult(
                "not_found",
                "commons_file_missing",
                "The Wikimedia Commons file could not be found.",
            )

        query_section = payload.get("query")
        pages = query_section.get("pages") if isinstance(query_section, dict) else None
        if not isinstance(pages, dict) or not pages:
            return SourceResult(
                "not_found",
                "commons_file_missing",
                "The Wikimedia Commons file could not be found.",
            )

        page = next(iter(pages.values()))
        if not isinstance(page, dict) or "missing" in page:
            return SourceResult(
                "not_found",
                "commons_file_missing",
                "The Wikimedia Commons file could not be found.",
            )
        imageinfo = page.get("imageinfo")
        if not isinstance(imageinfo, list) or not imageinfo or not isinstance(imageinfo[0], dict):
            return SourceResult(
                "not_found",
                "commons_file_missing",
                "No file metadata was returned by Wikimedia Commons.",
            )

        info = imageinfo[0]
        ext = info.get("extmetadata")
        ext_map = ext if isinstance(ext, dict) else {}

        def _ext_val(field: str) -> object:
            entry = ext_map.get(field)
            return entry.get("value") if isinstance(entry, dict) else None

        normalized_title = _normalize_single_line(page.get("title"), max_length=255) or file_title
        if dismissed_title is not None and _normalize_commons_file_key(
            dismissed_title
        ) == _normalize_commons_file_key(normalized_title):
            return SourceResult(
                None,
                "photo_dismissed",
                details={"file_title": dismissed_title},
            )
        file_page_url = _safe_https_url(info.get("descriptionurl")) or (
            "https://commons.wikimedia.org/wiki/"
            f"{quote(normalized_title.replace(' ', '_'), safe='/:()')}"
        )
        image_url = _safe_https_url(info.get("url")) or _commons_special_filepath_url(
            normalized_title
        )
        if image_url is None:
            return SourceResult(
                "not_found",
                "commons_file_missing",
                "No direct image URL was returned by Wikimedia Commons.",
            )
        thumbnail_url = _safe_https_url(info.get("thumburl"))
        author = strip_html_text(_ext_val("Artist"), max_length=200)
        licence_label = strip_html_text(
            _ext_val("LicenseShortName") or _ext_val("License"), max_length=120
        )
        licence_url = _safe_https_url(_ext_val("LicenseUrl"))
        credit_parts = [part for part in (author, licence_label, "Wikimedia Commons") if part]
        attribution = " · ".join(credit_parts)[:2000]

        suggestion: dict[str, object] = {
            "file_title": normalized_title,
            "image_url": image_url,
            "file_page_url": file_page_url,
            "thumbnail_url": thumbnail_url,
            "author": author,
            "licence_label": licence_label,
            "licence_url": licence_url,
            "attribution": attribution,
        }
        return SourceResult(
            "needs_review",
            "photo_suggestion",
            "A photo suggestion from Wikimedia Commons is ready to review.",
            details=suggestion,
        )
