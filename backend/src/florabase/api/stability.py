"""The declared stable subset of /api/v1 (API-001, ADR 0021).

"Stable" operations keep their meaning across 1.x (docs/reference/public-api.md) and are the only
ones a personal access token can call. Everything else is internal and may change in any release.
"Public" already means *unauthenticated* in backend/scripts/check_api_routes.py, so the code says
"stable"; the exported slice carries the OpenAPI tag ``public`` only for readers of that file.
"""

import copy
import json
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, FastAPI, Request, Response

STABILITY_EXTENSION = "x-florabase-stability"
PUBLIC_SLICE_TAG = "public"
PUBLIC_SLICE_PATH = "/api/v1/openapi-public.json"

STABLE_READ_OPERATIONS = frozenset(
    {
        "getHealth",
        "getReadiness",
        "getSystemInfo",
        "getPublicOpenApi",
        "searchCollection",
        "listBotanicalIdentities",
        "getBotanicalIdentity",
        "listPlants",
        "getPlant",
        "listPlantGroups",
        "getPlantGroup",
        "listSeedLots",
        "getSeedLot",
        "listSowings",
        "getSowing",
        "listVegetativeLots",
        "getVegetativeLot",
        "listHarvests",
        "getHarvest",
        "listLocations",
        "getLocation",
        "listSuppliers",
        "getSupplier",
        "listEvents",
        "getEvent",
        "exportFullDataZip",
        "exportCollectionCsv",
    }
)
STABLE_WRITE_OPERATIONS = frozenset(
    {
        "createPlant",
        "createSeedLot",
        "createPlantEvent",
        "createPlantGroupEvent",
        "previewMove",
        "createMove",
        "previewCsvImport",
        "applyCsvImport",
    }
)
STABLE_OPERATIONS = STABLE_READ_OPERATIONS | STABLE_WRITE_OPERATIONS


def is_stable_operation(operation_id: str | None) -> bool:
    return operation_id in STABLE_OPERATIONS


def _operations(document: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        operation
        for path_item in document.get("paths", {}).values()
        for method, operation in path_item.items()
        if method in {"get", "put", "post", "patch", "delete"}
    ]


def annotate_stability(document: dict[str, Any]) -> dict[str, Any]:
    for operation in _operations(document):
        stable = is_stable_operation(operation.get("operationId"))
        operation[STABILITY_EXTENSION] = "stable" if stable else "internal"
    return document


def _referenced_schemas(node: Any, schemas: dict[str, Any], found: set[str]) -> None:
    if isinstance(node, dict):
        reference = node.get("$ref")
        if isinstance(reference, str) and reference.startswith("#/components/schemas/"):
            name = reference.rsplit("/", 1)[1]
            if name not in found:
                found.add(name)
                _referenced_schemas(schemas.get(name), schemas, found)
        for value in node.values():
            _referenced_schemas(value, schemas, found)
    elif isinstance(node, list):
        for value in node:
            _referenced_schemas(value, schemas, found)


def public_slice(document: dict[str, Any]) -> dict[str, Any]:
    """Only the stable operations and the component schemas they reach."""
    paths: dict[str, Any] = {}
    for path, path_item in document.get("paths", {}).items():
        kept = {
            method: copy.deepcopy(operation)
            for method, operation in path_item.items()
            if isinstance(operation, dict) and is_stable_operation(operation.get("operationId"))
        }
        for operation in kept.values():
            operation["tags"] = [PUBLIC_SLICE_TAG]
            operation[STABILITY_EXTENSION] = "stable"
            parameters = operation.get("parameters")
            if isinstance(parameters, list):
                filtered = [
                    parameter
                    for parameter in parameters
                    if not (
                        isinstance(parameter, dict)
                        and parameter.get("in") == "header"
                        and parameter.get("name") == "X-CSRF-Token"
                    )
                ]
                if filtered:
                    operation["parameters"] = filtered
                else:
                    operation.pop("parameters", None)
        if kept:
            paths[path] = kept
    schemas = document.get("components", {}).get("schemas", {})
    found: set[str] = set()
    _referenced_schemas(paths, schemas, found)
    return {
        "openapi": document.get("openapi"),
        "info": {
            **document.get("info", {}),
            "title": "Florabase stable API",
            "description": (
                "The stable subset of /api/v1. Authenticate with a personal access token "
                "(Authorization: Bearer fbt_...). See docs/reference/public-api.md."
            ),
        },
        "tags": [{"name": PUBLIC_SLICE_TAG, "description": "Stable within 1.x"}],
        "paths": paths,
        "components": {
            "schemas": {name: copy.deepcopy(schemas[name]) for name in sorted(found)},
            "securitySchemes": {
                "personalAccessToken": {"type": "http", "scheme": "bearer"},
            },
        },
        "security": [{"personalAccessToken": []}],
    }


def install_stability_openapi(
    application: FastAPI,
    *,
    extra_schemas: dict[str, dict[str, Any]] | None = None,
) -> None:
    """Annotate every generated OpenAPI operation with x-florabase-stability."""
    generate: Callable[[], dict[str, Any]] = application.openapi

    def openapi() -> dict[str, Any]:
        if application.openapi_schema is None:
            document = annotate_stability(generate())
            if extra_schemas:
                schemas = document.setdefault("components", {}).setdefault("schemas", {})
                for name, schema in extra_schemas.items():
                    schemas.setdefault(name, copy.deepcopy(schema))
            application.openapi_schema = document
        return application.openapi_schema

    application.openapi = openapi  # type: ignore[method-assign]


def public_slice_json(application: FastAPI) -> bytes:
    return json.dumps(public_slice(application.openapi()), indent=2, sort_keys=True).encode()


router = APIRouter(tags=["system"])


@router.get(
    "/openapi-public.json",
    operation_id="getPublicOpenApi",
    response_class=Response,
    responses={200: {"content": {"application/json": {}}}},
)
def public_openapi(request: Request) -> Response:
    # Unauthenticated on purpose: the slice describes routes and schemas only, never data.
    return Response(
        public_slice_json(request.app),
        media_type="application/json",
        headers={"Cache-Control": "no-cache"},
    )
