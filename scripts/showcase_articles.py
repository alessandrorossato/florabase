#!/usr/bin/env python3
"""Frozen Wikipedia texts for the showcase collection (ENRICHMENT-009).

`fetch` asks Wikipedia once, slowly and through the application's own client, and writes
`fixtures/showcase/articles.json`. Filling a showcase reads only that file, so neither the public
demo nor its nightly reset ever asks Wikipedia for anything.
"""

from __future__ import annotations

import argparse
import json
import time
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from functools import partial
from typing import TYPE_CHECKING, Any
from uuid import UUID

import showcase_plan as plan

if TYPE_CHECKING:
    from sqlalchemy.orm import Session

    from florabase.species_articles.fetch import FetchedArticle
    from florabase.taxonomy.source import WfoTaxon

LANGUAGE = "en"
# The article under the species' name says little here, so the showcase picks the full one, as an
# owner would with "Use a different article".
PICKED = {"Olea europaea": "Olive"}
SECTION_CHARACTERS = 1_200
ARTICLE_CHARACTERS = 9_000
SECONDS_BETWEEN_REQUESTS = 2.0
# Wikidata sends every statement of an item, about 100 kB each, and the client accepts 1 MB.
TAXA_PER_REQUEST = 4
ATTEMPTS = 4


def shortened(text: str, limit: int) -> str:
    """Whole paragraphs up to the limit; a longer first paragraph ends at a sentence."""
    from florabase.enrichment_sources.online_client import trim_at_sentence_boundary

    kept: list[str] = []
    for paragraph in text.split("\n"):
        if sum(len(part) + 1 for part in kept) + len(paragraph) > limit:
            break
        kept.append(paragraph)
    return "\n".join(kept).strip() or trim_at_sentence_boundary(text, limit)


def frozen(name: str, item: str | None, article: FetchedArticle) -> plan.Record:
    left = ARTICLE_CHARACTERS
    sections = []
    for section in article.sections:
        text = shortened(section.text, min(SECTION_CHARACTERS, left)) if section.text else ""
        if section.text and left < 200:
            break
        left -= len(text)
        sections.append({"heading": section.heading, "level": section.level, "text": text})
    # A heading without text only introduces the smaller ones after it.
    while sections and not sections[-1]["text"]:
        sections.pop()
    return {
        "scientific_name": name,
        "wikidata_item": item,
        "language": article.language,
        "page_id": article.page_id,
        "title": article.title,
        "revision_id": article.revision_id,
        "revision_at": article.revision_at.isoformat(),
        "source_url": article.source_url,
        "lead": shortened(article.lead, SECTION_CHARACTERS * 2),
        "sections": sections,
    }


def _items(client: Any, names: list[str]) -> dict[str, str]:
    """The Wikidata item of each name's article, all in one request."""
    from florabase.enrichment_sources.online_client import run_async

    payload = run_async(
        client.get_json(
            f"https://{LANGUAGE}.wikipedia.org/w/api.php",
            params={
                "action": "query",
                "prop": "pageprops",
                "ppprop": "wikibase_item",
                "redirects": "1",
                "titles": "|".join(names),
                "format": "json",
                "formatversion": "2",
            },
        )
    )
    query: Mapping[str, Any] = (payload or {}).get("query") or {}
    moved = {
        row["from"]: row["to"]
        for key in ("normalized", "redirects")
        for row in query.get(key) or []
    }
    items = {
        page["title"]: page["pageprops"]["wikibase_item"]
        for page in query.get("pages") or []
        if "pageprops" in page
    }
    found = {}
    for name in names:
        title = name
        while title in moved:
            title = moved.pop(title)
        if title in items:
            found[name] = items[title]
    return found


def _taxa(names: list[str]) -> list[WfoTaxon]:
    """Order, family and genus of every species, from the local World Flora Online snapshot."""
    from florabase.core.config import get_settings
    from florabase.species_articles.lineage import LINEAGE_RANKS
    from florabase.taxonomy.source import WfoSource, path

    source = WfoSource.from_settings(get_settings())
    taxa: dict[str, WfoTaxon] = {}
    for name in names:
        exact = [
            candidate.taxon
            for candidate in source.search(name)
            if candidate.taxon.scientific_name == name
        ]
        for taxon in exact:
            identifier = taxon.accepted_source_taxon_id or taxon.source_taxon_id
            for parent in path(source.hierarchy([identifier]), identifier):
                if parent.rank.casefold() in LINEAGE_RANKS:
                    taxa[parent.source_taxon_id] = parent
    return sorted(taxa.values(), key=lambda taxon: taxon.source_taxon_id)


def patiently[T](ask: Callable[[], T]) -> T:
    """Ask again after a failure, no sooner than the service allows."""
    from florabase.enrichment_sources.online_client import (
        OnlineSourceUnavailableError,
        cooldown_seconds,
    )

    for attempt in range(1, ATTEMPTS):
        try:
            return ask()
        except OnlineSourceUnavailableError as error:
            wait = max(30.0 * attempt, cooldown_seconds())
            print(f"{error}; asking again in {wait:.0f} seconds")
            time.sleep(wait)
    return ask()


def fetch() -> plan.Record:
    from dataclasses import asdict

    from florabase.core.config import get_settings
    from florabase.enrichment_sources.online_client import OnlineHttpClient
    from florabase.species_articles.fetch import fetch_article
    from florabase.species_articles.lineage import fetch_openings

    names = sorted({row["scientific_name"] for row in plan.load_content()["identities"]})
    client = OnlineHttpClient(get_settings(), min_request_interval_seconds=SECONDS_BETWEEN_REQUESTS)
    items = patiently(lambda: _items(client, names))
    articles = []
    for name in names:
        if name not in items:
            print(f"{name}: no article")
            continue
        picked = PICKED.get(name)
        article = patiently(
            partial(
                fetch_article,
                client,
                LANGUAGE,
                picked or name,
                host_interval_seconds=SECONDS_BETWEEN_REQUESTS,
            )
        )
        articles.append(frozen(name, None if picked else items[name], article))
        print(f"{name}: {article.title}")
    taxa = _taxa(names)
    groups = [
        taxa[start : start + TAXA_PER_REQUEST] for start in range(0, len(taxa), TAXA_PER_REQUEST)
    ]
    openings = [
        asdict(opening)
        for group in groups
        for opening in patiently(partial(fetch_openings, client, group, [LANGUAGE]))
    ]
    return {
        "schema_version": 1,
        "retrieved_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "articles": articles,
        "taxa": openings,
    }


def import_articles(
    database: Session, identities_by_name: Mapping[str, UUID], pack: plan.Record
) -> int:
    """Save the frozen texts the way the application saves the ones it fetches."""
    from florabase.species_articles.fetch import FetchedArticle
    from florabase.species_articles.lineage import TaxonOpening, save_openings
    from florabase.species_articles.parser import ArticleSection
    from florabase.species_articles.service import ArticleReader, save_article

    retrieved_at = datetime.fromisoformat(pack["retrieved_at"])
    for row in pack["articles"]:
        name = row["scientific_name"]
        save_article(
            database,
            ArticleReader(identities_by_name[name], name, row["wikidata_item"]),
            FetchedArticle(
                language=row["language"],
                page_id=row["page_id"],
                title=row["title"],
                revision_id=row["revision_id"],
                revision_at=datetime.fromisoformat(row["revision_at"]),
                source_url=row["source_url"],
                lead=row["lead"],
                sections=tuple(ArticleSection(**section) for section in row["sections"]),
            ),
            retrieved_at=retrieved_at,
        )
    save_openings(
        database, [TaxonOpening(**row) for row in pack["taxa"]], retrieved_at=retrieved_at
    )
    return len(pack["articles"])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("action", choices=["fetch"])
    parser.parse_args()
    text = json.dumps(fetch(), ensure_ascii=False, indent=1) + "\n"
    (plan.FIXTURES / "articles.json").write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
