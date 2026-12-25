import json
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from contextvars import ContextVar
from typing import Any

import httpx

from florabase.core.config import Settings
from florabase.core.outbound import online_user_agent
from florabase.external_botany.schemas import TaxonCandidate

GBIF_PROVIDER_ID = "gbif"
GBIF_COL_XR_CHECKLIST_KEY = "7ddf754f-d193-4cc9-b351-99906754a03b"
GBIF_API_BASE_URL = "https://api.gbif.org"
MAX_PROVIDER_RESPONSE_BYTES = 1_000_000
MAX_MVT_TILE_BYTES = 2_000_000
EMPTY_MVT_LAYER_ERROR = "Tile is missing the expected layer: occurrence"


class ProviderError(Exception):
    code = "provider_unavailable"


class ProviderNotFoundError(ProviderError):
    code = "provider_taxon_not_found"


class ProviderRateLimitedError(ProviderError):
    code = "provider_rate_limited"


class ProviderResponseError(ProviderError):
    code = "provider_invalid_response"


class GbifBotanicalProvider:
    """Narrow GBIF taxon and occurrence adapter with fixed CoL XR semantics.

    See https://techdocs.gbif.org/en/data-processing/taxonomy-interpretation:
    checklistKey selects Catalogue of Life eXtended Release, while an omitted key
    defaults to the discontinued legacy backbone.
    """

    provider_id = GBIF_PROVIDER_ID

    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self._timeout = httpx.Timeout(
            connect=settings.botanical_provider_connect_timeout_seconds,
            read=settings.botanical_provider_read_timeout_seconds,
            write=settings.botanical_provider_read_timeout_seconds,
            pool=settings.botanical_provider_connect_timeout_seconds,
        )
        self._transport = transport
        self._lookup_user_agent = online_user_agent("botanical-reference", settings.online_contact)
        self._grid_user_agent = online_user_agent("occurrence-grid", settings.online_contact)
        self._active_client: ContextVar[httpx.AsyncClient | None] = ContextVar(
            f"gbif_active_client_{id(self)}", default=None
        )

    @asynccontextmanager
    async def client_session(self) -> AsyncIterator[None]:
        """Reuse one HTTP client (and its connection pool) across a multi-request refresh."""
        async with httpx.AsyncClient(
            base_url=GBIF_API_BASE_URL,
            timeout=self._timeout,
            transport=self._transport,
            follow_redirects=False,
        ) as client:
            token = self._active_client.set(client)
            try:
                yield
            finally:
                self._active_client.reset(token)

    @asynccontextmanager
    async def _http_client(self) -> AsyncIterator[httpx.AsyncClient]:
        active = self._active_client.get()
        if active is not None:
            yield active
            return
        async with httpx.AsyncClient(
            base_url=GBIF_API_BASE_URL,
            timeout=self._timeout,
            transport=self._transport,
            follow_redirects=False,
        ) as client:
            yield client

    async def search_payload(self, query: str) -> dict[str, object]:
        return await self._get(
            "/v2/species/match",
            {"scientificName": query, "checklistKey": GBIF_COL_XR_CHECKLIST_KEY},
        )

    async def taxon_payload(self, scientific_name: str) -> dict[str, object]:
        return await self._get(
            "/v2/species/match",
            {"scientificName": scientific_name, "checklistKey": GBIF_COL_XR_CHECKLIST_KEY},
        )

    async def occurrence_count(self, external_id: str, *, eligible: bool) -> int:
        params = {
            "taxon_key": external_id,
            "checklistKey": GBIF_COL_XR_CHECKLIST_KEY,
            "occurrenceStatus": "PRESENT",
            "limit": "0",
        }
        if eligible:
            params.update(hasCoordinate="true", hasGeospatialIssue="false")
        payload = await self._get("/v1/occurrence/search", params)
        count = payload.get("count")
        if not isinstance(count, int) or isinstance(count, bool) or count < 0:
            raise ProviderResponseError("GBIF occurrence count was malformed")
        return count

    async def occurrence_mvt_tile(
        self, external_id: str, z: int, x: int, y: int, *, square_size: int = 16
    ) -> bytes | None:
        """Fetch one binned MVT tile from GBIF adhoc Maps API; returns None for empty tiles."""
        params = {
            "srs": "EPSG:3857",
            "bin": "square",
            "squareSize": str(square_size),
            "mode": "GEO_BOUNDS",
            "taxonKey": external_id,
            "checklistKey": GBIF_COL_XR_CHECKLIST_KEY,
            "occurrenceStatus": "PRESENT",
            "hasCoordinate": "true",
            "hasGeospatialIssue": "false",
        }
        return await self._get_mvt(f"/v2/map/occurrence/adhoc/{z}/{x}/{y}.mvt", params)

    async def _get(self, path: str, params: Mapping[str, str]) -> dict[str, object]:
        headers = {"Accept": "application/json", "User-Agent": self._lookup_user_agent}
        try:
            async with (
                self._http_client() as client,
                client.stream("GET", path, params=params, headers=headers) as response,
            ):
                if response.status_code == 404:
                    raise ProviderNotFoundError("GBIF taxon was not found")
                if response.status_code == 429:
                    raise ProviderRateLimitedError("GBIF rate limit reached")
                if response.status_code >= 500:
                    raise ProviderError("GBIF is temporarily unavailable")
                if response.status_code >= 400:
                    raise ProviderResponseError("GBIF rejected the botanical lookup")
                content_length = response.headers.get("Content-Length")
                if content_length is not None:
                    try:
                        if int(content_length) > MAX_PROVIDER_RESPONSE_BYTES:
                            raise ProviderResponseError(
                                "GBIF response exceeded the safe size limit"
                            )
                    except ValueError as error:
                        raise ProviderResponseError(
                            "GBIF returned an invalid content length"
                        ) from error
                content = bytearray()
                async for chunk in response.aiter_bytes():
                    content.extend(chunk)
                    if len(content) > MAX_PROVIDER_RESPONSE_BYTES:
                        raise ProviderResponseError("GBIF response exceeded the safe size limit")
        except httpx.TransportError as error:
            raise ProviderError("GBIF is temporarily unavailable") from error
        try:
            payload = json.loads(content)
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise ProviderResponseError("GBIF returned malformed JSON") from error
        if not isinstance(payload, dict):
            raise ProviderResponseError("GBIF returned an unexpected response")
        return payload

    async def _get_mvt(self, path: str, params: Mapping[str, str]) -> bytes | None:
        headers = {
            "Accept": "application/x-protobuf, application/vnd.mapbox-vector-tile",
            "User-Agent": self._grid_user_agent,
        }
        try:
            async with (
                self._http_client() as client,
                client.stream("GET", path, params=params, headers=headers) as response,
            ):
                if response.status_code == 204:
                    return None
                if response.status_code == 429:
                    raise ProviderRateLimitedError("GBIF rate limit reached")
                if response.status_code >= 500:
                    raise ProviderError("GBIF is temporarily unavailable")
                if response.status_code == 400:
                    body = bytearray()
                    async for chunk in response.aiter_bytes():
                        body.extend(chunk)
                        if len(body) > 4096:
                            break
                    text = body.decode("utf-8", errors="replace").strip()
                    if text == EMPTY_MVT_LAYER_ERROR:
                        return None
                    raise ProviderResponseError("GBIF rejected the occurrence grid tile request")
                if response.status_code >= 400:
                    raise ProviderResponseError("GBIF rejected the occurrence grid tile request")
                content_length = response.headers.get("Content-Length")
                if content_length is not None:
                    try:
                        parsed_length = int(content_length)
                        if parsed_length < 0 or parsed_length > MAX_MVT_TILE_BYTES:
                            raise ProviderResponseError(
                                "GBIF occurrence grid tile exceeded the safe size limit"
                            )
                    except ValueError as error:
                        raise ProviderResponseError(
                            "GBIF returned an invalid tile content length"
                        ) from error
                content = bytearray()
                async for chunk in response.aiter_bytes():
                    content.extend(chunk)
                    if len(content) > MAX_MVT_TILE_BYTES:
                        raise ProviderResponseError(
                            "GBIF occurrence grid tile exceeded the safe size limit"
                        )
        except httpx.TransportError as error:
            raise ProviderError("GBIF is temporarily unavailable") from error
        return bytes(content) if content else None

    def normalize_search(self, payload: Mapping[str, object]) -> list[TaxonCandidate]:
        candidates: list[TaxonCandidate] = []
        primary = self._normalize_match(payload)
        if primary is not None:
            candidates.append(primary)
        alternatives = payload.get("alternatives", [])
        if alternatives is not None and not isinstance(alternatives, list):
            raise ProviderResponseError("GBIF alternatives were malformed")
        for alternative in alternatives or []:
            if not isinstance(alternative, dict):
                raise ProviderResponseError("GBIF alternative was malformed")
            normalized = self._normalize_match(alternative)
            if normalized is not None and all(
                item.external_id != normalized.external_id for item in candidates
            ):
                candidates.append(normalized)
        return candidates

    def normalize_taxon(
        self, payload: Mapping[str, object], expected_external_id: str
    ) -> TaxonCandidate:
        candidate = self._normalize_match(payload)
        if candidate is None:
            raise ProviderNotFoundError("GBIF taxon was not found")
        if candidate.external_id != expected_external_id:
            raise ProviderNotFoundError("GBIF taxon was not found")
        return candidate

    def _normalize_match(self, value: Mapping[str, object]) -> TaxonCandidate | None:
        usage_value = value.get("usage", value)
        if not isinstance(usage_value, dict):
            raise ProviderResponseError("GBIF usage was malformed")
        key = usage_value.get("key")
        name = usage_value.get("name") or usage_value.get("scientificName")
        if key is None or not isinstance(name, str) or not name.strip():
            if value.get("diagnostics") or value.get("matchType") == "NONE":
                return None
            raise ProviderResponseError("GBIF taxon fields were missing")
        accepted_value = value.get("acceptedUsage")
        if accepted_value is not None and not isinstance(accepted_value, dict):
            raise ProviderResponseError("GBIF accepted usage was malformed")
        classification_value = value.get("classification", [])
        if classification_value is not None and not isinstance(classification_value, list):
            raise ProviderResponseError("GBIF classification was malformed")
        classification: dict[str, str] = {}
        for item in classification_value or []:
            if (
                isinstance(item, dict)
                and isinstance(item.get("rank"), str)
                and isinstance(item.get("name"), str)
            ):
                classification[item["rank"].upper()] = item["name"]
        diagnostics = value.get("diagnostics", {})
        if diagnostics is not None and not isinstance(diagnostics, dict):
            raise ProviderResponseError("GBIF diagnostics were malformed")
        issues = value.get("issues", [])
        if issues is not None and not isinstance(issues, list):
            raise ProviderResponseError("GBIF issues were malformed")
        accepted = accepted_value or {}
        confidence = (diagnostics or {}).get("confidence")
        return TaxonCandidate(
            external_id=str(key),
            scientific_name=name.strip(),
            canonical_name=_optional_string(usage_value.get("canonicalName")),
            authorship=_optional_string(usage_value.get("authorship")),
            rank=_optional_string(usage_value.get("rank")),
            taxonomic_status=_optional_string(
                value.get("taxonomicStatus") or usage_value.get("status")
            ),
            accepted_external_id=str(accepted["key"]) if accepted.get("key") is not None else None,
            accepted_name=_optional_string(accepted.get("name")),
            kingdom=classification.get("KINGDOM"),
            phylum=classification.get("PHYLUM"),
            class_name=classification.get("CLASS"),
            order_name=classification.get("ORDER"),
            family=classification.get("FAMILY"),
            genus=classification.get("GENUS"),
            match_type=_optional_string(
                (diagnostics or {}).get("matchType") or value.get("matchType")
            ),
            confidence=confidence if isinstance(confidence, int) else None,
            issues=[issue for issue in issues or [] if isinstance(issue, str)],
        )


def _optional_string(value: Any) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None
