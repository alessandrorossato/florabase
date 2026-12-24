"""The owner picks which Wikipedia article an identity reads (ENRICHMENT-009)."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from urllib.parse import unquote, urlsplit
from uuid import UUID

from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.online_client import OnlineHttpClient
from florabase.enrichment_sources.state import (
    current_wikidata_item,
    disabled_keys,
    item_articles,
    online_enrichment_enabled,
    online_enrichment_languages,
)
from florabase.species_articles.fetch import MAX_TITLE_LENGTH, fetch_article
from florabase.species_articles.schemas import IdentityAboutResponse
from florabase.species_articles.service import (
    ArticleReader,
    IdentityNotFoundError,
    get_identity_about,
    remove_chosen_article,
    reuse_article,
    save_article,
    still_reads,
)

_HOST_RE = re.compile(r"^([a-z]{2,3})(?:\.m)?\.wikipedia\.org$")
_BARE_ADDRESS_RE = re.compile(r"^[a-z]{2,3}(?:\.m)?\.wikipedia\.org/", re.IGNORECASE)
# Characters no title can have; "|" would ask for several pages at once.
_NOT_A_TITLE_RE = re.compile(r"[#<>\[\]{}|\x00-\x1f\x7f]")


class ArticleChoiceError(Exception):
    """The choice cannot be saved; ``code`` tells the page why."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


def parse_reference(text: str, language: str) -> tuple[str, str]:
    """Language and title of what the owner typed: a title, or the address of an article."""
    value = text.strip()
    if _BARE_ADDRESS_RE.match(value):
        value = f"https://{value}"
    if value.casefold().startswith(("https://", "http://")):
        try:
            address = urlsplit(value)
        except ValueError:
            address = urlsplit("")
        host = _HOST_RE.match((address.hostname or "").casefold())
        if host is None or not address.path.startswith("/wiki/"):
            raise ArticleChoiceError(
                "article_address_invalid", "This is not the address of a Wikipedia article."
            )
        language = host.group(1)
        value = unquote(address.path.removeprefix("/wiki/"))
    title = " ".join(value.replace("_", " ").split())
    if not title or len(title) > MAX_TITLE_LENGTH or _NOT_A_TITLE_RE.search(title):
        raise ArticleChoiceError(
            "article_title_invalid", "A Wikipedia title cannot be written like this."
        )
    return language, title


def choose_article(
    database: Session,
    client: OnlineHttpClient,
    identity_id: UUID,
    language: str,
    reference: str | None,
    *,
    host_interval_seconds: float,
) -> IdentityAboutResponse:
    """Read another article, or without ``reference`` the one Wikidata names in ``language``.

    Raises the errors of ``fetch_article``; whatever was saved before then stays.
    """
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None or identity.merged_into_id is not None:
        raise IdentityNotFoundError
    if (
        reference is None
        and language not in online_enrichment_languages(database)
        and remove_chosen_article(database, identity_id, language)
    ):
        # A choice in a language taken out of the settings: nothing to ask, it just goes.
        database.commit()
        return get_identity_about(database, identity_id)
    state = database.get(EnrichmentSourceState, (identity_id, "wikipedia"))
    if (
        not online_enrichment_enabled(database)
        or "wikipedia" in disabled_keys(database)
        or (state is not None and state.excluded)
    ):
        raise ArticleChoiceError(
            "online_disabled",
            "Wikipedia is turned off for this identity or in Settings, Data sources.",
        )
    if reference is not None:
        language, title = parse_reference(reference, language)
        item = None
    else:
        details = current_wikidata_item(database, identity)
        title = item_articles(details).get(language, "")
        item = str(details["qid"]) if details is not None else None
    if language not in online_enrichment_languages(database):
        raise ArticleChoiceError(
            "article_language_not_configured",
            "This language is not among the languages of online enrichment.",
        )
    if not title:
        # Nothing to go back to: then the picked article just goes.
        if not remove_chosen_article(database, identity_id, language):
            raise ArticleChoiceError(
                "article_not_found", "Wikidata names no article in this language."
            )
        database.commit()
        return get_identity_about(database, identity_id)

    reader = ArticleReader(identity_id, identity.scientific_name, item)
    if still_reads(database, reader) and reuse_article(
        database, reader, language, title, max_age=None
    ):
        database.commit()
        return get_identity_about(database, identity_id)
    # The request can take a while: hold no lock and no transaction meanwhile.
    database.commit()
    fetched = fetch_article(client, language, title, host_interval_seconds=host_interval_seconds)
    if not still_reads(database, reader):
        database.rollback()
        raise ArticleChoiceError(
            "identity_changed", "The identity changed meanwhile. Reload the page and try again."
        )
    save_article(database, reader, fetched, retrieved_at=datetime.now(UTC))
    database.commit()
    return get_identity_about(database, identity_id)
