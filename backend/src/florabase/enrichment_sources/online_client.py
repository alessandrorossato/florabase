"""Polite, bounded HTTP client and text helpers for online enrichment (ENRICHMENT-006)."""

from __future__ import annotations

import asyncio
import html
import json
import re
import time
from collections.abc import Coroutine, Mapping
from concurrent.futures import ThreadPoolExecutor

import httpx

from florabase import __version__
from florabase.core.config import Settings

ENRICHMENT_USER_AGENT = (
    f"Florabase/{__version__} enrichment (+https://github.com/alessandrorossato/florabase)"
)
MAX_RESPONSE_BYTES = 1_000_000
DEFAULT_REQUEST_DELAY_SECONDS = 0.2

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_SENTENCE_END_RE = re.compile(r"[.!?](?:\s|$)")


class OnlineSourceUnavailableError(Exception):
    """Expected transient/upstream failure mapped to status='unavailable'."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


class OnlineRateLimitedError(OnlineSourceUnavailableError):
    """HTTP 429; honours Retry-After by stopping immediately with no tight retry loop."""

    def __init__(self, retry_after: str | None = None) -> None:
        self.retry_after = retry_after
        detail = (
            f"Service rate limit reached (Retry-After: {retry_after}). Try again later."
            if retry_after
            else "Service rate limit reached. Try again later."
        )
        super().__init__("rate_limited", detail)


def run_async[T](coro: Coroutine[object, object, T]) -> T:
    """Run an async provider call from synchronous enrichment orchestration."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro).result()


def strip_html_text(value: object, *, max_length: int = 300) -> str | None:
    """Strip MediaWiki HTML snippets to plain, single-line text."""
    if not isinstance(value, str):
        return None
    without_tags = _HTML_TAG_RE.sub(" ", value)
    unescaped = html.unescape(without_tags)
    collapsed = " ".join(unescaped.split())
    cleaned = "".join(ch for ch in collapsed if ord(ch) >= 32 and ord(ch) != 127).strip()
    if not cleaned:
        return None
    return cleaned[:max_length].rstrip()


def trim_at_sentence_boundary(text: str, max_length: int) -> str:
    """Trim plain text to at most max_length characters, preferring a sentence boundary."""
    stripped = text.strip()
    if len(stripped) <= max_length:
        return stripped
    window = stripped[:max_length]
    last_end = 0
    for match in _SENTENCE_END_RE.finditer(window):
        last_end = match.start() + 1
    if last_end > 0:
        return window[:last_end].rstrip()
    if stripped[max_length].isspace():
        return window.rstrip()
    last_space = window.rfind(" ")
    if last_space > 0:
        return window[:last_space].rstrip()
    return window.rstrip()


class OnlineHttpClient:
    """Serialised JSON HTTP client with Wikimedia etiquette and no cookies/credentials."""

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        min_request_interval_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
    ) -> None:
        self._timeout = httpx.Timeout(
            connect=settings.botanical_provider_connect_timeout_seconds,
            read=settings.botanical_provider_read_timeout_seconds,
            write=settings.botanical_provider_read_timeout_seconds,
            pool=settings.botanical_provider_connect_timeout_seconds,
        )
        self._transport = transport
        self._min_interval = max(0.0, min_request_interval_seconds)
        self._last_request_at: float | None = None

    async def get_json(
        self,
        url: str,
        *,
        params: Mapping[str, str] | None = None,
        max_same_host_redirects: int = 0,
    ) -> dict[str, object] | None:
        """Fetch JSON over HTTPS; returns None on 404 or disallowed redirect."""
        headers = {
            "Accept": "application/json",
            "User-Agent": ENRICHMENT_USER_AGENT,
        }
        initial_url = httpx.URL(url)
        current_url = url
        current_params: Mapping[str, str] | None = params
        hops = 0

        try:
            async with httpx.AsyncClient(
                timeout=self._timeout,
                transport=self._transport,
                follow_redirects=False,
                cookies=httpx.Cookies(),
            ) as client:
                while True:
                    if self._last_request_at is not None and self._min_interval > 0:
                        elapsed = time.monotonic() - self._last_request_at
                        remaining = self._min_interval - elapsed
                        if remaining > 0:
                            await asyncio.sleep(remaining)
                    self._last_request_at = time.monotonic()

                    async with client.stream(
                        "GET", current_url, params=current_params, headers=headers
                    ) as response:
                        if response.status_code in {301, 302, 303, 307, 308}:
                            location = response.headers.get("Location")
                            if (
                                location is None
                                or max_same_host_redirects <= 0
                                or hops >= max_same_host_redirects
                            ):
                                return None
                            target = httpx.URL(current_url).join(location.strip())
                            if target.scheme != "https" or target.host != initial_url.host:
                                return None
                            current_url = str(target)
                            current_params = None
                            hops += 1
                            continue
                        if 300 <= response.status_code < 400 or response.status_code == 404:
                            return None
                        if response.status_code == 429:
                            retry_after = response.headers.get("Retry-After")
                            cleaned_retry = retry_after.strip()[:64] if retry_after else None
                            raise OnlineRateLimitedError(cleaned_retry)
                        if response.status_code >= 500:
                            raise OnlineSourceUnavailableError(
                                "upstream_unavailable",
                                f"Upstream service returned HTTP {response.status_code}.",
                            )
                        if response.status_code >= 400:
                            code = response.status_code
                            raise OnlineSourceUnavailableError(
                                "upstream_rejected",
                                f"Upstream service rejected the request (HTTP {code}).",
                            )
                        content_length = response.headers.get("Content-Length")
                        if content_length is not None:
                            try:
                                if int(content_length) > MAX_RESPONSE_BYTES:
                                    raise OnlineSourceUnavailableError(
                                        "response_too_large",
                                        "Upstream response exceeded the safe size limit.",
                                    )
                            except ValueError as error:
                                raise OnlineSourceUnavailableError(
                                    "invalid_response",
                                    "Upstream service returned an invalid content length.",
                                ) from error
                        content = bytearray()
                        async for chunk in response.aiter_bytes():
                            content.extend(chunk)
                            if len(content) > MAX_RESPONSE_BYTES:
                                raise OnlineSourceUnavailableError(
                                    "response_too_large",
                                    "Upstream response exceeded the safe size limit.",
                                )
                        break
        except httpx.TimeoutException as error:
            raise OnlineSourceUnavailableError(
                "request_timeout", "Online lookup timed out. Try again later."
            ) from error
        except httpx.TransportError as error:
            raise OnlineSourceUnavailableError(
                "connection_error", "Could not reach the online service."
            ) from error

        try:
            payload = json.loads(content)
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise OnlineSourceUnavailableError(
                "invalid_response", "Online service returned malformed JSON."
            ) from error
        if not isinstance(payload, dict):
            raise OnlineSourceUnavailableError(
                "invalid_response", "Online service returned an unexpected payload."
            )
        return payload
