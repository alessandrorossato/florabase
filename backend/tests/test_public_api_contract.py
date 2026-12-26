import copy
import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from support.openapi_compat import breaking_changes

from florabase.api.stability import (
    STABILITY_EXTENSION,
    STABLE_OPERATIONS,
    STABLE_READ_OPERATIONS,
    public_slice,
)
from florabase.main import create_app

SNAPSHOT = Path(__file__).parent / "fixtures" / "openapi-public-v1.json"
REFRESH = "python scripts/export_openapi.py --public-snapshot"


def current_slice() -> dict[str, Any]:
    return public_slice(create_app().openapi())


def test_stable_slice_has_no_breaking_change_against_the_committed_snapshot() -> None:
    snapshot = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    current = current_slice()
    assert breaking_changes(snapshot, current) == []
    # Additive changes are allowed but recorded on purpose, so a later removal is still caught.
    assert current == snapshot, f"stable API changed compatibly; refresh with: {REFRESH}"


def test_every_operation_is_classified_and_every_stable_id_exists() -> None:
    document = create_app().openapi()
    operations = {
        operation["operationId"]: operation[STABILITY_EXTENSION]
        for item in document["paths"].values()
        for operation in item.values()
    }
    assert set(operations) >= STABLE_OPERATIONS
    assert {name for name, value in operations.items() if value == "stable"} == STABLE_OPERATIONS
    assert set(operations.values()) == {"stable", "internal"}


def test_write_operations_are_never_classified_as_reads() -> None:
    document = create_app().openapi()
    for item in document["paths"].values():
        for method, operation in item.items():
            if operation["operationId"] in STABLE_READ_OPERATIONS:
                assert method == "get", operation["operationId"]


def test_public_slice_is_served_without_authentication() -> None:
    response = TestClient(create_app()).get("/api/v1/openapi-public.json")
    assert response.status_code == 200
    body = response.json()
    assert body == current_slice()
    operation_ids = {
        operation["operationId"] for item in body["paths"].values() for operation in item.values()
    }
    assert operation_ids == STABLE_OPERATIONS
    assert "createApiToken" not in json.dumps(body)


def test_public_slice_omits_csrf_header_while_full_openapi_keeps_it() -> None:
    full = create_app().openapi()
    sliced = public_slice(full)

    full_csrf_operations = {
        operation["operationId"]
        for item in full["paths"].values()
        for operation in item.values()
        if any(
            parameter.get("in") == "header" and parameter.get("name") == "X-CSRF-Token"
            for parameter in operation.get("parameters", [])
        )
    }
    assert len(full_csrf_operations & STABLE_OPERATIONS) == 7

    for item in sliced["paths"].values():
        for operation in item.values():
            parameters = operation.get("parameters", [])
            assert all(
                not (parameter.get("in") == "header" and parameter.get("name") == "X-CSRF-Token")
                for parameter in parameters
            )
            if "parameters" in operation:
                assert parameters != []


def test_apply_csv_import_declares_named_envelope_schema_and_text_csv() -> None:
    sliced = current_slice()
    operation = sliced["paths"]["/api/v1/imports/{kind}/apply"]["post"]
    content = operation["requestBody"]["content"]
    assert content["application/json"]["schema"] == {
        "$ref": "#/components/schemas/ImportApplyEnvelope"
    }
    assert content["text/csv"]["schema"] == {"type": "string", "format": "binary"}
    assert "ImportApplyEnvelope" in sliced["components"]["schemas"]


def _document(response_props: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {
        "paths": {
            "/api/v1/plants": {
                "get": {
                    "operationId": "listPlants",
                    "parameters": [
                        {
                            "in": "query",
                            "name": "limit",
                            "required": False,
                            "schema": {"type": "integer"},
                        }
                    ],
                    "responses": {
                        "200": {
                            "content": {
                                "application/json": {
                                    "schema": {"$ref": "#/components/schemas/Plant"}
                                }
                            }
                        }
                    },
                },
                "post": {
                    "operationId": "createPlant",
                    "requestBody": {
                        "required": True,
                        "content": {
                            "application/json": {
                                "schema": {
                                    "type": "object",
                                    "properties": {
                                        "label": {"type": "string"},
                                        "kind": {"type": "string", "enum": ["a", "b"]},
                                    },
                                    "required": ["label"],
                                }
                            }
                        },
                    },
                    "responses": {"201": {"content": {"application/json": {"schema": {}}}}},
                },
            }
        },
        "components": {
            "schemas": {
                "Plant": {"type": "object", "properties": response_props, "required": required}
            }
        },
    }


BASE = {"id": {"type": "string"}, "label": {"anyOf": [{"type": "string"}, {"type": "null"}]}}


def test_checker_allows_additive_changes() -> None:
    old = _document(BASE, ["id", "label"])
    new = _document({**BASE, "extra": {"type": "integer"}}, ["id", "label", "extra"])
    body = new["paths"]["/api/v1/plants"]["post"]["requestBody"]["content"]["application/json"]
    body["schema"]["properties"]["notes"] = {"type": "string"}
    body["schema"]["properties"]["kind"]["enum"].append("c")
    assert breaking_changes(old, new) == []


def test_checker_catches_a_removed_response_field() -> None:
    old = _document(BASE, ["id", "label"])
    new = _document({"id": {"type": "string"}}, ["id"])
    assert breaking_changes(old, new) == ["GET /api/v1/plants 200.label: removed"]


def test_checker_catches_type_nullability_requirement_and_removal_breaks() -> None:
    old = _document(BASE, ["id", "label"])
    new = copy.deepcopy(old)
    new["components"]["schemas"]["Plant"]["properties"]["id"] = {"type": "integer"}
    new["components"]["schemas"]["Plant"]["required"] = ["id"]
    post = new["paths"]["/api/v1/plants"]["post"]
    schema = post["requestBody"]["content"]["application/json"]["schema"]
    schema["required"].append("kind")
    schema["properties"]["kind"]["enum"] = ["a"]
    new["paths"]["/api/v1/plants"]["get"]["parameters"][0]["required"] = True
    problems = breaking_changes(old, new)
    assert "GET /api/v1/plants 200.id: type changed (['string'] -> ['integer'])" in problems
    assert "GET /api/v1/plants 200.label: no longer always present" in problems
    assert "POST /api/v1/plants request.kind: newly required" in problems
    assert "POST /api/v1/plants request.kind: enum values removed ['b']" in problems
    assert "GET /api/v1/plants: parameter limit became required" in problems
    del new["paths"]["/api/v1/plants"]["post"]
    assert "POST /api/v1/plants: removed" in breaking_changes(old, new)


def test_checker_catches_a_response_becoming_nullable() -> None:
    old = _document(BASE, ["id", "label"])
    new = _document(
        {**BASE, "id": {"anyOf": [{"type": "string"}, {"type": "null"}]}}, ["id", "label"]
    )
    assert breaking_changes(old, new) == [
        "GET /api/v1/plants 200.id: type changed (['string'] -> ['null', 'string'])"
    ]
