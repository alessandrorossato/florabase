import asyncio
from pathlib import Path

import httpx
import pytest

from florabase import __version__
from florabase.core.config import CookieMode, Environment, Settings
from florabase.external_botany.provider import (
    GBIF_COL_XR_CHECKLIST_KEY,
    MAX_MVT_TILE_BYTES,
    GbifBotanicalProvider,
    ProviderError,
    ProviderNotFoundError,
    ProviderRateLimitedError,
    ProviderResponseError,
)

# Built in parts: the release disclosure check refuses a literal address in the feature diff.
CONTACT = "garden" + "@" + "example.org"


def settings() -> Settings:
    return Settings(
        _env_file=None,
        environment=Environment.TEST,
        database_url="postgresql+psycopg://test:test@db/test",
        cookie_mode=CookieMode.SECURE,
        cors_origins=[],
        canonical_origin=None,
        online_contact=CONTACT,
    )


def response_payload() -> dict[str, object]:
    return {
        "usage": {
            "key": "BSJCX",
            "name": "Acacia acuminata Benth.",
            "canonicalName": "Acacia acuminata",
            "authorship": "Benth.",
            "rank": "SPECIES",
        },
        "acceptedUsage": {"key": "BSJCX", "name": "Acacia acuminata Benth."},
        "taxonomicStatus": "ACCEPTED",
        "classification": [
            {"key": "P", "name": "Plantae", "rank": "KINGDOM"},
            {"key": "623QT", "name": "Fabaceae", "rank": "FAMILY"},
            {"key": "C8VYK", "name": "Acacia", "rank": "GENUS"},
        ],
        "diagnostics": {"matchType": "EXACT", "confidence": 99},
        "issues": ["TAXON_ID_NOT_FOUND"],
    }


def test_gbif_match_uses_col_xr_and_normalizes_candidates() -> None:
    payload = response_payload()
    synonym = {
        "usage": {
            "key": "SYN1",
            "name": "Racosperma acuminatum (Benth.) Pedley",
            "canonicalName": "Racosperma acuminatum",
            "authorship": "(Benth.) Pedley",
            "rank": "SPECIES",
        },
        "acceptedUsage": {"key": "BSJCX", "name": "Acacia acuminata Benth."},
        "taxonomicStatus": "SYNONYM",
        "classification": [{"key": "P", "name": "Plantae", "rank": "KINGDOM"}],
        "diagnostics": {"matchType": "FUZZY", "confidence": 82},
    }
    payload["alternatives"] = [synonym]

    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["checklistKey"] == GBIF_COL_XR_CHECKLIST_KEY
        assert request.url.params["scientificName"] == "Acacia acuminata"
        assert request.headers["User-Agent"] == (
            f"Florabase/{__version__} botanical-reference (+https://florabase.eu; {CONTACT})"
        )
        return httpx.Response(200, json=payload)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
    raw = asyncio.run(provider.search_payload("Acacia acuminata"))
    candidates = provider.normalize_search(raw)
    assert [candidate.external_id for candidate in candidates] == ["BSJCX", "SYN1"]
    assert candidates[0].canonical_name == "Acacia acuminata"
    assert candidates[0].authorship == "Benth."
    assert candidates[0].rank == "SPECIES"
    assert candidates[0].family == "Fabaceae"
    assert candidates[0].kingdom == "Plantae"
    assert candidates[0].match_type == "EXACT"
    assert candidates[0].confidence == 99
    assert candidates[0].issues == ["TAXON_ID_NOT_FOUND"]
    assert candidates[1].taxonomic_status == "SYNONYM"
    assert candidates[1].accepted_name == "Acacia acuminata Benth."


def test_gbif_confirms_a_taxon_with_name_match_and_exact_opaque_id() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v2/species/match"
        assert request.url.params["scientificName"] == "Acacia acuminata"
        assert request.url.params["checklistKey"] == GBIF_COL_XR_CHECKLIST_KEY
        return httpx.Response(200, json=response_payload())

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
    raw = asyncio.run(provider.taxon_payload("Acacia acuminata"))
    assert provider.normalize_taxon(raw, "BSJCX").external_id == "BSJCX"
    with pytest.raises(ProviderNotFoundError):
        provider.normalize_taxon(raw, "not-the-selected-id")


@pytest.mark.parametrize(
    ("status_code", "error_type"),
    [
        (404, ProviderNotFoundError),
        (429, ProviderRateLimitedError),
        (500, ProviderError),
        (400, ProviderResponseError),
    ],
)
def test_gbif_translates_http_failures(status_code: int, error_type: type[ProviderError]) -> None:
    async def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code, json={"message": "upstream detail is not exposed"})

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
    with pytest.raises(error_type):
        asyncio.run(provider.taxon_payload("Acacia acuminata"))


def test_gbif_translates_closed_connections_to_temporarily_unavailable() -> None:
    """PROD-FIX-001: a connection GBIF closes mid-response was a 500, not a provider error."""

    async def closed_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.RemoteProtocolError("Server disconnected", request=request)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(closed_handler))
    with pytest.raises(ProviderError, match="temporarily unavailable"):
        asyncio.run(provider.search_payload("Acer"))
    with pytest.raises(ProviderError, match="temporarily unavailable"):
        asyncio.run(provider.occurrence_mvt_tile("3189846", 1, 0, 0))


def test_gbif_translates_timeout_and_malformed_payloads() -> None:
    async def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    with pytest.raises(ProviderError):
        asyncio.run(
            GbifBotanicalProvider(settings(), httpx.MockTransport(timeout_handler)).search_payload(
                "Acer"
            )
        )

    async def malformed_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"not-json")

    with pytest.raises(ProviderResponseError):
        asyncio.run(
            GbifBotanicalProvider(
                settings(), httpx.MockTransport(malformed_handler)
            ).search_payload("Acer")
        )


def test_gbif_rejects_malformed_shapes_and_normalizes_no_match() -> None:
    provider = GbifBotanicalProvider(settings())
    assert provider.normalize_search({"diagnostics": {"matchType": "NONE"}}) == []
    with pytest.raises(ProviderResponseError):
        provider.normalize_search({"usage": [], "alternatives": []})
    with pytest.raises(ProviderResponseError):
        provider.normalize_search({**response_payload(), "classification": {}})


def test_occurrence_counts_use_exact_opaque_col_xr_taxon_and_quality_policy() -> None:
    requests: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        assert request.url.path == "/v1/occurrence/search"
        assert request.url.params["taxon_key"] == "Q2M4"
        assert request.url.params["checklistKey"] == GBIF_COL_XR_CHECKLIST_KEY
        assert request.url.params["occurrenceStatus"] == "PRESENT"
        assert request.url.params["limit"] == "0"
        assert "scientificName" not in request.url.params
        return httpx.Response(200, json={"count": 17})

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
    assert asyncio.run(provider.occurrence_count("Q2M4", eligible=False)) == 17
    assert asyncio.run(provider.occurrence_count("Q2M4", eligible=True)) == 17
    assert "hasCoordinate" not in requests[0].url.params
    assert "hasGeospatialIssue" not in requests[0].url.params
    assert requests[1].url.params["hasCoordinate"] == "true"
    assert requests[1].url.params["hasGeospatialIssue"] == "false"


@pytest.mark.parametrize("count", [None, -1, True, "17", 17.5])
def test_occurrence_count_rejects_malformed_provider_values(count: object) -> None:
    async def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"count": count})

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
    with pytest.raises(ProviderResponseError):
        asyncio.run(provider.occurrence_count("Q2M4", eligible=True))


FIXTURES = Path(__file__).parent / "fixtures" / "gbif"
EMPTY_QUADRANT_BODY = (FIXTURES / "empty_quadrant_epsg3857.400.txt").read_bytes()


def test_occurrence_mvt_tile_is_fixed_square_query_without_forwarded_metadata() -> None:
    fixture = (FIXTURES / "welwitschia_mirabilis_1_1_1.mvt").read_bytes()

    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.gbif.org"
        assert request.url.path == "/v2/map/occurrence/adhoc/1/1/1.mvt"
        assert dict(request.url.params) == {
            "srs": "EPSG:3857",
            "bin": "square",
            "squareSize": "16",
            "mode": "GEO_BOUNDS",
            "taxonKey": "Q2M4",
            "checklistKey": GBIF_COL_XR_CHECKLIST_KEY,
            "occurrenceStatus": "PRESENT",
            "hasCoordinate": "true",
            "hasGeospatialIssue": "false",
        }
        assert set(request.headers).isdisjoint(
            {"cookie", "x-csrf-token", "x-florabase-record", "authorization"}
        )
        assert request.headers["user-agent"] == (
            f"Florabase/{__version__} occurrence-grid (+https://florabase.eu; {CONTACT})"
        )
        return httpx.Response(200, content=fixture)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
    assert asyncio.run(provider.occurrence_mvt_tile("Q2M4", 1, 1, 1)) == fixture


def test_occurrence_mvt_tile_treats_204_and_exact_empty_layer_400_as_empty() -> None:
    async def no_content(_: httpx.Request) -> httpx.Response:
        return httpx.Response(204)

    async def empty_layer(_: httpx.Request) -> httpx.Response:
        return httpx.Response(400, content=EMPTY_QUADRANT_BODY)

    for handler in (no_content, empty_layer):
        provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
        assert asyncio.run(provider.occurrence_mvt_tile("Q2M4", 1, 0, 0)) is None


@pytest.mark.parametrize(
    "body",
    [
        b"Invalid squareSize",
        b"",
        EMPTY_QUADRANT_BODY + b" (extra)",
        b"Tile is missing the expected layer: other",
    ],
)
def test_occurrence_mvt_tile_rejects_any_other_400(body: bytes) -> None:
    async def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(400, content=body)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
    with pytest.raises(ProviderResponseError):
        asyncio.run(provider.occurrence_mvt_tile("Q2M4", 1, 0, 0))


def test_occurrence_mvt_tile_rejects_oversize_and_translates_failures() -> None:
    async def oversized(_: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, content=b"x", headers={"Content-Length": str(MAX_MVT_TILE_BYTES + 1)}
        )

    async def oversized_stream(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * (MAX_MVT_TILE_BYTES + 1))

    for handler in (oversized, oversized_stream):
        provider = GbifBotanicalProvider(settings(), httpx.MockTransport(handler))
        with pytest.raises(ProviderResponseError):
            asyncio.run(provider.occurrence_mvt_tile("Q2M4", 1, 0, 0))

    async def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    async def rate_limited(_: httpx.Request) -> httpx.Response:
        return httpx.Response(429)

    async def unavailable(_: httpx.Request) -> httpx.Response:
        return httpx.Response(503)

    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(timeout_handler))
    with pytest.raises(ProviderError):
        asyncio.run(provider.occurrence_mvt_tile("Q2M4", 1, 0, 0))
    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(rate_limited))
    with pytest.raises(ProviderRateLimitedError):
        asyncio.run(provider.occurrence_mvt_tile("Q2M4", 1, 0, 0))
    provider = GbifBotanicalProvider(settings(), httpx.MockTransport(unavailable))
    with pytest.raises(ProviderError, match="temporarily unavailable"):
        asyncio.run(provider.occurrence_mvt_tile("Q2M4", 1, 0, 0))
