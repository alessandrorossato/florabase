import json
import sqlite3
from pathlib import Path
from typing import Any
from uuid import UUID, uuid7

import pytest
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.state import SourceResult, record_state
from florabase.main import app
from florabase.native_range_enrichment.api import source_dependency
from florabase.native_range_enrichment.model import NativeRangeApplication
from florabase.native_range_enrichment.source import DEFAULT_VERSION, RELEASES, WcvpSource

from .test_botanical_profile_api import authenticated_browser as authenticated_browser
from .test_botanical_profile_api import identity_id as identity_id
from .test_botanical_profile_api import request
from .test_native_range_enrichment import source as source
from .test_taxonomy import request as http_request

pytestmark = pytest.mark.integration


def test_authenticated_proposal_flow_and_security(
    authenticated_browser: tuple[str, str],
    identity_id: object,
    source: WcvpSource,
    database_connection: Connection,
) -> None:
    path = f"/api/v1/botanical-identities/{identity_id}/native-range-enrichment"
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": "https://florabase.example", "x-csrf-token": csrf}
    app.dependency_overrides[source_dependency] = lambda: source
    assert request("GET", path + "/source")[0] == 401
    assert request("GET", path + "/source", headers={"cookie": cookie})[2]["available"]
    for missing in (
        {},
        {"cookie": cookie},
        {"cookie": cookie, "origin": "https://evil.example", "x-csrf-token": csrf},
    ):
        assert request(
            "PUT",
            path + "/link",
            headers=missing,
            body={"external_id": "100", "checksum": RELEASES[DEFAULT_VERSION].checksum},
        )[0] in {401, 403}
    assert (
        request(
            "PUT",
            path + "/link",
            headers=headers,
            body={"external_id": "100", "checksum": "0" * 64},
        )[0]
        == 409
    )
    assert (
        request(
            "PUT",
            path + "/link",
            headers=headers,
            body={"external_id": "100", "checksum": RELEASES[DEFAULT_VERSION].checksum},
        )[0]
        == 200
    )
    code, _, proposal = request("POST", path + "/proposals", headers=headers)
    assert code == 201
    assert len(request("GET", path + "/proposals", headers={"cookie": cookie})[2]) == 1
    selected = next(c["place_id"] for c in proposal["choices"] if c["code"] == "BO")
    apply_path = path + f"/proposals/{proposal['id']}/apply"
    assert (
        request(
            "POST", apply_path, headers=headers, body={"selected_place_ids": [selected, selected]}
        )[0]
        == 422
    )
    assert request("POST", apply_path, headers=headers, body={"selected_place_ids": []})[0] == 422
    assert (
        request(
            "POST",
            apply_path,
            headers=headers,
            body={"selected_place_ids": [selected], "remove": [selected]},
        )[0]
        == 422
    )
    assert (
        request("POST", apply_path, headers=headers, body={"selected_place_ids": [selected]})[0]
        == 200
    )
    assert (
        request("POST", apply_path, headers=headers, body={"selected_place_ids": [selected]})[0]
        == 409
    )
    assert request("GET", path + "/proposals/" + str(uuid7()), headers={"cookie": cookie})[0] == 404
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        assert len(list(database.scalars(select(NativeRangeApplication)))) == 1


def test_missing_snapshot_status_is_retryable(
    authenticated_browser: tuple[str, str], identity_id: object, tmp_path: Path
) -> None:
    path = f"/api/v1/botanical-identities/{identity_id}/native-range-enrichment"
    app.dependency_overrides[source_dependency] = lambda: WcvpSource(tmp_path / "missing")
    cookie, csrf = authenticated_browser
    assert request("GET", path + "/source", headers={"cookie": cookie})[2]["available"] is False
    assert (
        request(
            "POST",
            path + "/proposals",
            headers={"cookie": cookie, "origin": "https://florabase.example", "x-csrf-token": csrf},
        )[0]
        == 503
    )


def test_reprovisioned_source_marks_confirmed_link_stale(
    authenticated_browser: tuple[str, str], identity_id: object, source: WcvpSource
) -> None:
    path = f"/api/v1/botanical-identities/{identity_id}/native-range-enrichment"
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": "https://florabase.example", "x-csrf-token": csrf}
    app.dependency_overrides[source_dependency] = lambda: source
    assert (
        request(
            "PUT",
            path + "/link",
            headers=headers,
            body={"external_id": "100", "checksum": RELEASES[DEFAULT_VERSION].checksum},
        )[0]
        == 200
    )
    assert source.path is not None
    metadata = source.metadata().model_dump()
    metadata["retrieved_at"] = "2026-10-10T00:00:00Z"
    with sqlite3.connect(source.path) as connection:
        connection.execute("UPDATE metadata SET payload=?", (json.dumps(metadata),))
    status = request("GET", path + "/source", headers={"cookie": cookie})[2]
    assert status["available"] is True
    assert status["link"]["stale"] is True
    assert request("POST", path + "/proposals", headers=headers)[0] == 409


@pytest.mark.parametrize("source", ["15"], indirect=True)
@pytest.mark.parametrize("installed", [(), ("15",), ("16",), ("15", "16")])
def test_explicit_release_http_configuration(
    authenticated_browser: tuple[str, str],
    identity_id: object,
    source: WcvpSource,
    tmp_path: Path,
    installed: tuple[str, ...],
) -> None:
    import asyncio

    import httpx

    from florabase.core.config import get_settings
    from florabase.native_range_enrichment.snapshot import (
        DISTRIBUTION_FIELDS,
        NAMES_FIELDS,
        build_index,
    )
    from florabase.native_range_enrichment.source import RELEASES, SourceMetadata

    from .test_botanical_profile_api import settings

    def release_request(
        method: str, url: str, *, headers: dict[str, str], body: dict[str, str] | None = None
    ) -> tuple[int, httpx.Headers, Any]:
        async def send() -> tuple[int, httpx.Headers, Any]:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="https://florabase.example"
            ) as client:
                response = await client.request(method, url, headers=headers, json=body)
                return response.status_code, response.headers, response.json()

        return asyncio.run(send())

    path16 = tmp_path / "v16.sqlite"
    names = [
        dict.fromkeys(NAMES_FIELDS, "")
        | {
            "plant_name_id": "100",
            "taxon_name": "Fixture species",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "accepted_plant_name_id": "100",
        }
    ]
    rows = [
        dict.fromkeys(DISTRIBUTION_FIELDS, "")
        | {
            "plant_locality_id": "1",
            "plant_name_id": "100",
            "area_code_l3": "BOL",
            "introduced": "0",
            "extinct": "0",
            "location_doubtful": "0",
        }
    ]
    build_index(path16, names, rows, SourceMetadata.for_release("16", "2026-10-28T00:00:00Z"))
    chosen = settings().model_copy(
        update={
            "wcvp_snapshot_path": source.path if "15" in installed else None,
            "wcvp_v16_snapshot_path": path16 if "16" in installed else None,
        }
    )
    app.dependency_overrides[get_settings] = lambda: chosen
    path = f"/api/v1/botanical-identities/{identity_id}/native-range-enrichment"
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": "https://florabase.example", "x-csrf-token": csrf}
    default_status = release_request("GET", path + "/source", headers=headers)[2]
    assert default_status["available"] == ("16" in installed)
    assert release_request("GET", path + "/taxa?q=Fixture", headers=headers)[0] == (
        200 if "16" in installed else 503
    )
    assert release_request("GET", path + "/source?version=17", headers=headers)[0] == 422
    for version in ("15", "16"):
        query = f"?version={version}"
        status = release_request("GET", path + "/source" + query, headers=headers)[2]
        assert status["available"] == (version in installed)
        code, _, candidates = release_request(
            "GET", path + f"/taxa?q=Fixture&version={version}", headers=headers
        )
        assert code == (200 if version in installed else 503)
        if version not in installed:
            continue
        assert candidates[0]["external_id"] == "100"
        assert (
            release_request(
                "PUT",
                path + "/link" + query,
                headers=headers,
                body={
                    "external_id": "100",
                    "checksum": RELEASES[version].checksum,
                },
            )[2]["source"]["version"]
            == version
        )
        code, _, proposal = release_request("POST", path + "/proposals" + query, headers=headers)
        assert code == 201
        assert proposal["source"]["version"] == version
        assert proposal["crosswalk_version"] == f"wcvp{version}-wgsrpd2-cldr48.2.1-v3"
    if installed == ("15",):
        after_link = release_request("GET", path + "/source", headers=headers)[2]
        assert after_link["available"] is False
        assert after_link["link"]["source"]["version"] == "15"
        assert release_request("GET", path + "/taxa?q=Fixture", headers=headers)[0] == 503
        assert release_request("POST", path + "/proposals", headers=headers)[0] == 503


def test_areas_follow_changes_by_hand_in_the_enrichment_list(
    authenticated_browser: tuple[str, str],
    identity_id: Any,
    source: WcvpSource,
    database_connection: Connection,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    base = f"/api/v1/botanical-identities/{identity_id}"
    path = base + "/native-range-enrichment"
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": "https://florabase.example", "x-csrf-token": csrf}
    app.dependency_overrides[source_dependency] = lambda: source
    monkeypatch.setattr(WcvpSource, "from_settings", lambda *_args: source)
    assert request("GET", path + "/areas")[0] == 401
    assert request("GET", path + "/areas", headers={"cookie": cookie})[2] == []
    link = {"external_id": "100", "checksum": RELEASES[DEFAULT_VERSION].checksum}
    assert request("PUT", path + "/link", headers=headers, body=link)[0] == 200
    with Session(database_connection, join_transaction_mode="create_savepoint") as session:
        record_state(
            session,
            identity_id,
            "wcvp",
            SourceResult("linked", "native_range_unplaced", "CZE, UNKNOWN"),
        )
        session.commit()

    def reason() -> str | None:
        rows = request("GET", "/api/v1/enrichment/identities", headers={"cookie": cookie})[2]
        row = next(row for row in rows if row["id"] == str(identity_id))
        found = row["sources"]["wcvp"]["reason"]
        return None if found is None else str(found)

    areas = request("GET", path + "/areas", headers={"cookie": cookie})[2]
    assert [area["key"] for area in areas] == ["CZE", "UNKNOWN"]
    body = {"key": "UNKNOWN", "accepted": True}
    assert request("PUT", path + "/areas", headers={"cookie": cookie}, body=body)[0] == 403
    assert request("PUT", path + "/areas", headers=headers, body=body)[0] == 200
    assert reason() == "CZE"
    czechia = areas[0]["countries"][0]["place_id"]
    ranges = base + "/profile/native-ranges"
    place = {"geographic_place_id": czechia}
    assert request("POST", ranges, headers=headers, body=place)[0] == 201
    assert reason() is None
    assert request("DELETE", f"{ranges}/{czechia}", headers=headers)[0] == 204
    assert reason() == "CZE"
    unknown = {"key": "XXX", "accepted": True}
    assert request("PUT", path + "/areas", headers=headers, body=unknown)[0] == 404


def test_confirming_a_name_and_applying_its_places_closes_the_review(
    authenticated_browser: tuple[str, str],
    identity_id: object,
    source: WcvpSource,
    database_connection: Connection,
) -> None:
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": "https://florabase.example", "x-csrf-token": csrf}
    app.dependency_overrides[source_dependency] = lambda: source
    path = f"/api/v1/botanical-identities/{identity_id}/native-range-enrichment"
    key = (UUID(str(identity_id)), "wcvp")
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        record_state(
            session, key[0], "wcvp", SourceResult("needs_review", "wcvp_homonym_ambiguity", "2")
        )
        session.commit()
    code, _, taxa = http_request("GET", path + "/taxa?q=Fixture", headers={"cookie": cookie})
    assert code == 200
    assert {item["external_id"]: item["link_target"]["external_id"] for item in taxa}["100"] == (
        "100"
    )
    body = {"external_id": "100", "checksum": RELEASES[DEFAULT_VERSION].checksum}
    code, _, link = request("PUT", path + "/link", headers=headers, body=body)
    assert code == 200
    assert "link_target" not in link["taxon"]

    def stored() -> tuple[str | None, str | None]:
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
            state = session.get(EnrichmentSourceState, key)
            assert state is not None
            return state.status, state.reason_code

    # Closing the editor here must not lose the plant: its range is still empty.
    assert stored() == ("needs_review", "native_range_review")
    code, _, proposal = request("POST", path + "/proposals", headers=headers)
    assert code == 201
    places = [item["place_id"] for item in proposal["choices"] if item["change"] == "ADD"]
    apply = f"{path}/proposals/{proposal['id']}/apply"
    assert request("POST", apply, headers=headers, body={"selected_place_ids": places})[0] == 200
    assert stored()[0] == "linked"
    assert stored()[1] != "native_range_review"
