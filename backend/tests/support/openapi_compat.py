"""Small breaking-change checker for the stable OpenAPI slice (API-001, ADR 0021).

It enforces docs/reference/public-api.md: within 1.x a stable operation may gain optional request
fields, response fields, operations and response enum values, but may not lose or rename fields,
change types, narrow what it accepts, or drop success status codes.
"""

from typing import Any

Schema = dict[str, Any]
METHODS = ("get", "put", "post", "patch", "delete")


class _Side:
    def __init__(self, document: Schema) -> None:
        self.schemas: Schema = document.get("components", {}).get("schemas", {})

    def resolve(self, schema: Any) -> Schema:
        seen: set[str] = set()
        while isinstance(schema, dict) and isinstance(schema.get("$ref"), str):
            name = schema["$ref"].rsplit("/", 1)[1]
            if name in seen:
                break
            seen.add(name)
            schema = self.schemas.get(name, {})
        return schema if isinstance(schema, dict) else {}


def _branches(side: _Side, schema: Any) -> list[Schema]:
    resolved = side.resolve(schema)
    for key in ("anyOf", "oneOf"):
        if isinstance(resolved.get(key), list):
            return [branch for item in resolved[key] for branch in _branches(side, item)]
    return [resolved]


def _kind(schema: Schema) -> str:
    if "const" in schema:
        return "const"
    kind = schema.get("type")
    if kind is None:
        return "object" if "properties" in schema else "any"
    return str(kind)


class _Checker:
    def __init__(self, old: Schema, new: Schema) -> None:
        self.old, self.new = _Side(old), _Side(new)
        self.problems: list[str] = []
        self._seen: set[tuple[int, int, str]] = set()

    def schema(self, where: str, old: Any, new: Any, direction: str) -> None:
        key = (id(self.old.resolve(old)), id(self.new.resolve(new)), direction)
        if key in self._seen:
            return
        self._seen.add(key)
        old_branches, new_branches = _branches(self.old, old), _branches(self.new, new)
        old_kinds = {_kind(item) for item in old_branches}
        new_kinds = {_kind(item) for item in new_branches}
        if "any" not in old_kinds | new_kinds:
            # A response may not start returning a new type (null included); a request may not
            # stop accepting one.
            extra = new_kinds - old_kinds if direction == "response" else old_kinds - new_kinds
            if extra:
                self.problems.append(
                    f"{where}: type changed ({sorted(old_kinds)} -> {sorted(new_kinds)})"
                )
        for old_item in old_branches:
            for new_item in new_branches:
                if _kind(old_item) == _kind(new_item):
                    self._same_kind(where, old_item, new_item, direction)

    def _same_kind(self, where: str, old: Schema, new: Schema, direction: str) -> None:
        if direction == "request" and isinstance(old.get("enum"), list):
            removed = set(map(str, old["enum"])) - set(map(str, new.get("enum") or old["enum"]))
            if removed:
                self.problems.append(f"{where}: enum values removed {sorted(removed)}")
        if "items" in old and "items" in new:
            self.schema(f"{where}[]", old["items"], new["items"], direction)
        old_props: Schema = old.get("properties", {})
        new_props: Schema = new.get("properties", {})
        for name in sorted(set(old_props) - set(new_props)):
            self.problems.append(f"{where}.{name}: removed")
        old_required, new_required = set(old.get("required", [])), set(new.get("required", []))
        if direction == "response":
            for name in sorted((old_required - new_required) & set(new_props)):
                self.problems.append(f"{where}.{name}: no longer always present")
        else:
            for name in sorted(new_required - old_required):
                self.problems.append(f"{where}.{name}: newly required")
        for name in sorted(set(old_props) & set(new_props)):
            self.schema(f"{where}.{name}", old_props[name], new_props[name], direction)

    def operation(self, where: str, old: Schema, new: Schema) -> None:
        if old.get("operationId") != new.get("operationId"):
            self.problems.append(f"{where}: operationId changed")
        old_params = {(p["in"], p["name"]): p for p in old.get("parameters", [])}
        new_params = {(p["in"], p["name"]): p for p in new.get("parameters", [])}
        for key in sorted(set(old_params) - set(new_params)):
            self.problems.append(f"{where}: parameter {key[1]} removed")
        for key, param in sorted(new_params.items()):
            label = f"{where}: parameter {key[1]}"
            if key not in old_params:
                if param.get("required"):
                    self.problems.append(f"{label} added as required")
                continue
            if param.get("required") and not old_params[key].get("required"):
                self.problems.append(f"{label} became required")
            self.schema(label, old_params[key].get("schema"), param.get("schema"), "request")
        old_body, new_body = old.get("requestBody"), new.get("requestBody")
        if old_body and new_body:
            if new_body.get("required") and not old_body.get("required"):
                self.problems.append(f"{where}: request body became required")
            for media, content in old_body.get("content", {}).items():
                if media not in new_body.get("content", {}):
                    self.problems.append(f"{where}: request {media} no longer accepted")
                    continue
                self.schema(
                    f"{where} request",
                    content.get("schema"),
                    new_body["content"][media].get("schema"),
                    "request",
                )
        elif new_body and new_body.get("required"):
            self.problems.append(f"{where}: request body added as required")
        old_responses, new_responses = old.get("responses", {}), new.get("responses", {})
        for code, response in old_responses.items():
            if not code.startswith("2"):
                continue
            if code not in new_responses:
                self.problems.append(f"{where}: response {code} removed")
                continue
            for media, content in response.get("content", {}).items():
                new_content = new_responses[code].get("content", {}).get(media)
                if new_content is None:
                    self.problems.append(f"{where}: response {code} {media} removed")
                    continue
                self.schema(
                    f"{where} {code}", content.get("schema"), new_content.get("schema"), "response"
                )


def breaking_changes(old: Schema, new: Schema) -> list[str]:
    checker = _Checker(old, new)
    for path, old_item in old.get("paths", {}).items():
        new_item = new.get("paths", {}).get(path, {})
        for method in METHODS:
            if method not in old_item:
                continue
            where = f"{method.upper()} {path}"
            if method not in new_item:
                checker.problems.append(f"{where}: removed")
                continue
            checker.operation(where, old_item[method], new_item[method])
    return checker.problems
