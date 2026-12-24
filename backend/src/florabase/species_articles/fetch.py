"""Read one full Wikipedia article as plain text through the shared online client."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import quote

from florabase.enrichment_sources.online_client import OnlineHttpClient, run_async
from florabase.species_articles.parser import ArticleSection, parse_extract

MAX_TITLE_LENGTH = 255


@dataclass(frozen=True, slots=True)
class FetchedArticle:
    language: str
    page_id: int
    title: str
    revision_id: int
    revision_at: datetime
    source_url: str
    lead: str
    sections: Sequence[ArticleSection]


class ArticleNotUsableError(Exception):
    """The page exists for nobody, or is not an article to read; ``code`` says which."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


def _invalid() -> ArticleNotUsableError:
    return ArticleNotUsableError(
        "invalid_response", "Wikipedia returned an article in an unexpected form."
    )


def _positive_int(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise _invalid()
    return value


def _timestamp(value: object) -> datetime:
    if not isinstance(value, str):
        raise _invalid()
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as error:
        raise _invalid() from error
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _first(value: object) -> dict[str, object]:
    if not isinstance(value, list) or not value or not isinstance(value[0], dict):
        raise _invalid()
    return value[0]


def parse_page_stamp(page: dict[str, object]) -> tuple[int, datetime]:
    """Revision id and time of a page."""
    revision = _first(page.get("revisions"))
    return _positive_int(revision.get("revid")), _timestamp(revision.get("timestamp"))


def article_url(language: str, title: str) -> str:
    """Built here rather than taken from the answer, so the link can only lead to Wikipedia."""
    return f"https://{language}.wikipedia.org/wiki/{quote(title.replace(' ', '_'), safe='/:(),')}"


def parse_article(language: str, payload: dict[str, object] | None) -> FetchedArticle:
    query = payload.get("query") if payload is not None else None
    if not isinstance(query, dict):
        raise _invalid()
    page = _first(query.get("pages"))
    if page.get("missing") or page.get("invalid"):
        raise ArticleNotUsableError(
            "article_not_found", "The linked Wikipedia article was not found."
        )
    properties = page.get("pageprops")
    if isinstance(properties, dict) and "disambiguation" in properties:
        raise ArticleNotUsableError(
            "disambiguation_page", "The linked Wikipedia page is a disambiguation page."
        )
    title = page.get("title")
    extract = page.get("extract")
    if not isinstance(title, str) or not title.strip() or not isinstance(extract, str):
        raise _invalid()
    lead, sections = parse_extract(extract)
    if not lead and not any(section.text for section in sections):
        raise ArticleNotUsableError("empty_summary", "The Wikipedia article has no plain text.")
    revision_id, revision_at = parse_page_stamp(page)
    clean_title = " ".join(title.split())[:MAX_TITLE_LENGTH]
    return FetchedArticle(
        language=language,
        page_id=_positive_int(page.get("pageid")),
        title=clean_title,
        revision_id=revision_id,
        revision_at=revision_at,
        source_url=article_url(language, clean_title),
        lead=lead,
        sections=sections,
    )


def fetch_article(
    client: OnlineHttpClient, language: str, title: str, *, host_interval_seconds: float
) -> FetchedArticle:
    """Fetch one article; full extracts are served one title per request."""
    payload = run_async(
        client.get_json(
            f"https://{language}.wikipedia.org/w/api.php",
            params={
                "action": "query",
                "prop": "extracts|revisions|pageprops",
                "explaintext": "1",
                "exsectionformat": "wiki",
                "redirects": "1",
                "rvprop": "ids|timestamp",
                "ppprop": "disambiguation",
                "titles": title,
                "format": "json",
                "formatversion": "2",
            },
            host_interval_seconds=host_interval_seconds,
        )
    )
    return parse_article(language, payload)
