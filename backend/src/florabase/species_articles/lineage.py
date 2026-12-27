"""Order, family and genus of an identity, with the opening of their Wikipedia articles."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal, cast
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.enrichment_sources.online_client import OnlineHttpClient, run_async
from florabase.species_articles.fetch import ArticleNotUsableError, article_url, parse_page_stamp
from florabase.species_articles.model import TaxonSummary
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyEvidence
from florabase.taxonomy.source import WfoTaxon
from florabase.taxonomy.staleness import species_changed

LineageRank = Literal["order", "family", "genus"]
LINEAGE_RANKS: tuple[LineageRank, ...] = ("order", "family", "genus")
MAX_SUMMARY_LENGTH = 420
WIKIDATA_API_URL = "https://www.wikidata.org/w/api.php"
# Always taken after the article lock, or alone.
_SUMMARY_LOCK = (1179406162, 10)

_WFO_ID_RE = re.compile(r"^wfo-[0-9]{10}$")
WFO_ID_RE = _WFO_ID_RE
_ITEM_RE = re.compile(r"^Q[1-9][0-9]*$")
# What is left of a pronunciation once Wikipedia has dropped its sounds: "( or )", "()".
_EMPTY_BRACKETS_RE = re.compile(r"\s*\((?:\s|or|o|,|;)*\)")
# "(, from Latin …": the extract lost a pronunciation there.
_BRACKET_START_RE = re.compile(r"\([\s,;]+")
_SENTENCE_END_RE = re.compile(r"(\S+)[.!?](?=\s+[^\s\W\d_]|\s*$)")


@dataclass(frozen=True, slots=True)
class TaxonOpening:
    """The opening of one taxon's article in one language; without a title there is none."""

    wfo_id: str
    language: str
    scientific_name: str
    title: str | None = None
    text: str | None = None
    revision_id: int | None = None
    source_url: str | None = None


def identity_lineage(database: Session, identity: BotanicalIdentity) -> list[WfoTaxon]:
    """Order, family and genus of the confirmed WFO link, unless it is for an earlier name."""
    return _confirmed_lineage(database.get(WfoLink, identity.id), identity)


def _confirmed_lineage(link: WfoLink | None, identity: BotanicalIdentity) -> list[WfoTaxon]:
    if link is None:
        return []
    evidence = TaxonomyEvidence.model_validate(link.evidence)
    if species_changed(evidence, identity):
        return []
    by_rank = {taxon.rank.casefold(): taxon for taxon in evidence.classification}
    return [by_rank[rank] for rank in LINEAGE_RANKS if rank in by_rank]


def opening_sentences(text: str) -> str:
    """The first two sentences of an introduction, or the first one when that is long.

    Botanical text is full of dots that end nothing: "Tourn. ex L.", "F. carica".
    """
    clean = " ".join(_EMPTY_BRACKETS_RE.sub("", text).split())
    clean = _BRACKET_START_RE.sub("(", clean)
    ends: list[int] = []
    for match in _SENTENCE_END_RE.finditer(clean):
        before = clean[: match.end()]
        following = clean[match.end() :].lstrip()
        if before.count("(") > before.count(")"):
            continue
        if following and (not following[0].isupper() or len(match.group(1).lstrip("(")) < 3):
            continue
        ends.append(match.end())
        if len(ends) == 2:
            break
    fitting = [end for end in ends if end <= MAX_SUMMARY_LENGTH]
    if fitting:
        return clean[: fitting[-1]]
    if len(clean) <= MAX_SUMMARY_LENGTH:
        return clean
    return clean[: MAX_SUMMARY_LENGTH - 1].rsplit(" ", 1)[0].rstrip(",;:") + "…"


def _claimed_wfo_ids(entity: Mapping[str, object]) -> set[str]:
    claims = entity.get("claims")
    statements = claims.get("P7715") if isinstance(claims, dict) else None
    found: set[str] = set()
    for statement in statements if isinstance(statements, list) else []:
        snak = statement.get("mainsnak") if isinstance(statement, dict) else None
        value = snak.get("datavalue") if isinstance(snak, dict) else None
        if isinstance(value, dict) and isinstance(value.get("value"), str):
            found.add(str(value["value"]))
    return found


def _titles_by_taxon(
    client: OnlineHttpClient, wfo_ids: Sequence[str], languages: Sequence[str]
) -> dict[str, dict[str, str]]:
    """Wikipedia titles per WFO id and language; a taxon with two items has none."""
    # The search joins alternatives of one keyword, so all taxa take a single request.
    statement = "|".join(f"P7715={wfo_id}" for wfo_id in wfo_ids)
    payload = run_async(
        client.get_json(
            WIKIDATA_API_URL,
            params={
                "action": "query",
                "list": "search",
                "srsearch": f"haswbstatement:{statement}",
                "srnamespace": "0",
                "srlimit": "20",
                "format": "json",
            },
        )
    )
    query = payload.get("query") if payload is not None else None
    hits = query.get("search") if isinstance(query, dict) else None
    items = [
        str(hit["title"])
        for hit in (hits if isinstance(hits, list) else [])
        if isinstance(hit, dict) and _ITEM_RE.match(str(hit.get("title")))
    ]
    if not items:
        return {}
    payload = run_async(
        client.get_json(
            WIKIDATA_API_URL,
            params={
                "action": "wbgetentities",
                "ids": "|".join(items),
                "props": "claims|sitelinks",
                "sitefilter": "|".join(f"{language}wiki" for language in languages),
                "format": "json",
            },
        )
    )
    entities = payload.get("entities") if payload is not None else None
    titles: dict[str, dict[str, str]] = {}
    seen: set[str] = set()
    for entity in entities.values() if isinstance(entities, dict) else []:
        if not isinstance(entity, dict):
            continue
        sitelinks = entity.get("sitelinks")
        for wfo_id in _claimed_wfo_ids(entity) & set(wfo_ids):
            if wfo_id in seen:
                titles.pop(wfo_id, None)
                continue
            seen.add(wfo_id)
            titles[wfo_id] = {
                site.removesuffix("wiki"): str(link["title"])
                for site, link in (sitelinks if isinstance(sitelinks, dict) else {}).items()
                if isinstance(link, dict) and isinstance(link.get("title"), str)
            }
    return titles


titles_by_taxon = _titles_by_taxon


def _openings(
    client: OnlineHttpClient, language: str, titles: Sequence[str]
) -> dict[str, tuple[str, str, int]]:
    """Title asked for -> (the article's own title, opening, revision)."""
    payload = run_async(
        client.get_json(
            f"https://{language}.wikipedia.org/w/api.php",
            params={
                "action": "query",
                "prop": "extracts|revisions|pageprops",
                "exintro": "1",
                "explaintext": "1",
                "exlimit": "max",
                "redirects": "1",
                "rvprop": "ids|timestamp",
                "ppprop": "disambiguation",
                "titles": "|".join(titles),
                "format": "json",
                "formatversion": "2",
            },
        )
    )
    query = payload.get("query") if payload is not None else None
    if not isinstance(query, dict):
        return {}
    pages = query.get("pages")
    found: dict[str, tuple[str, str, int]] = {}
    for page in pages if isinstance(pages, list) else []:
        properties = page.get("pageprops") if isinstance(page, dict) else None
        if not isinstance(page, dict) or (
            isinstance(properties, dict) and "disambiguation" in properties
        ):
            continue
        title, extract = page.get("title"), page.get("extract")
        if not isinstance(title, str) or not isinstance(extract, str) or not extract.strip():
            continue
        try:
            revision_id, _ = parse_page_stamp(page)
        except ArticleNotUsableError:
            continue
        found[title] = (title, opening_sentences(extract), revision_id)
    moved: dict[str, str] = {}
    for step in ("normalized", "redirects"):
        entries = query.get(step)
        for entry in entries if isinstance(entries, list) else []:
            if isinstance(entry, dict):
                moved[str(entry.get("from"))] = str(entry.get("to"))
    result: dict[str, tuple[str, str, int]] = {}
    for title in titles:
        target = title
        for _ in range(2):
            target = moved.get(target, target)
        if target in found:
            result[title] = found[target]
    return result


def fetch_openings(
    client: OnlineHttpClient, taxa: Sequence[WfoTaxon], languages: Sequence[str]
) -> list[TaxonOpening]:
    """Ask once for all taxa: two requests to Wikidata, then one per language."""
    names = {
        taxon.source_taxon_id: taxon.scientific_name
        for taxon in taxa
        if _WFO_ID_RE.match(taxon.source_taxon_id)
    }
    if not names:
        return []
    titles = _titles_by_taxon(client, list(names), languages)
    result: list[TaxonOpening] = []
    for language in languages:
        wanted = {
            wfo_id: titles[wfo_id][language]
            for wfo_id in names
            if titles.get(wfo_id, {}).get(language)
        }
        openings = _openings(client, language, list(wanted.values())) if wanted else {}
        for wfo_id, name in names.items():
            opening = openings.get(wanted.get(wfo_id, ""))
            if opening is None:
                result.append(TaxonOpening(wfo_id, language, name))
                continue
            title, text, revision_id = opening
            result.append(
                TaxonOpening(
                    wfo_id,
                    language,
                    name,
                    title=title,
                    text=text,
                    revision_id=revision_id,
                    source_url=article_url(language, title),
                )
            )
    return result


def missing_taxa(
    database: Session,
    taxa: Sequence[WfoTaxon],
    languages: Sequence[str],
    *,
    max_age: timedelta | None,
) -> list[WfoTaxon]:
    """Taxa nobody asked about yet in one of the languages, or too long ago for ``max_age``."""
    query = select(TaxonSummary.wfo_id, func.count()).where(
        TaxonSummary.wfo_id.in_([taxon.source_taxon_id for taxon in taxa]),
        TaxonSummary.language.in_(languages),
    )
    if max_age is not None:
        query = query.where(TaxonSummary.retrieved_at > datetime.now(UTC) - max_age)
    known: dict[str, int] = {}
    for wfo_id, count in database.execute(query.group_by(TaxonSummary.wfo_id)):
        known[wfo_id] = count
    return [taxon for taxon in taxa if known.get(taxon.source_taxon_id, 0) < len(set(languages))]


def save_openings(
    database: Session, openings: Iterable[TaxonOpening], *, retrieved_at: datetime
) -> None:
    """Store the openings once per taxon; "no article" is stored too, so it is not asked again."""
    database.execute(select(func.pg_advisory_xact_lock(*_SUMMARY_LOCK)))
    for opening in openings:
        values = {
            "scientific_name": opening.scientific_name,
            "title": opening.title,
            "text": opening.text,
            "revision_id": opening.revision_id,
            "source_url": opening.source_url,
            "retrieved_at": retrieved_at,
        }
        database.execute(
            insert(TaxonSummary)
            .values(wfo_id=opening.wfo_id, language=opening.language, **values)
            .on_conflict_do_update(
                index_elements=[TaxonSummary.wfo_id, TaxonSummary.language], set_=values
            )
        )


type LineageSummary = tuple[str, LineageRank, str, bool, list[TaxonSummary]]


def lineages_with_summaries(
    database: Session, identities: Sequence[BotanicalIdentity], languages: Sequence[str]
) -> dict[UUID, list[LineageSummary]]:
    """WFO id, rank, name, whether every language was asked, and the summaries in order.

    Per identity; empty when none of its taxa has a summary.
    """
    links = {
        link.identity_id: link
        for link in database.scalars(
            select(WfoLink).where(WfoLink.identity_id.in_([item.id for item in identities]))
        )
    }
    taxa = {item.id: _confirmed_lineage(links.get(item.id), item) for item in identities}
    wfo_ids = {taxon.source_taxon_id for found in taxa.values() for taxon in found}
    asked: dict[str, set[str]] = {}
    saved: dict[str, list[TaxonSummary]] = {}
    if wfo_ids:
        for row in database.scalars(
            select(TaxonSummary)
            .where(TaxonSummary.wfo_id.in_(wfo_ids))
            .order_by(TaxonSummary.language)
        ):
            asked.setdefault(row.wfo_id, set()).add(row.language)
            if row.text is not None:
                saved.setdefault(row.wfo_id, []).append(row)
    order = {language: index for index, language in enumerate(languages)}
    return {
        identity_id: [
            (
                taxon.source_taxon_id,
                cast(LineageRank, taxon.rank.casefold()),
                taxon.scientific_name,
                asked.get(taxon.source_taxon_id, set()).issuperset(languages),
                sorted(
                    saved.get(taxon.source_taxon_id, []),
                    key=lambda row: order.get(row.language, len(order)),
                ),
            )
            for taxon in found
        ]
        if any(taxon.source_taxon_id in saved for taxon in found)
        else []
        for identity_id, found in taxa.items()
    }
