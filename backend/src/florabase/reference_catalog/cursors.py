"""Opaque URL-safe keyset and offset cursors for catalogue pagination."""

import base64
import json


class InvalidCursorError(Exception):
    """Raised when a pagination cursor cannot be decoded or has an invalid shape."""


def _encode_payload(payload: dict[str, object]) -> str:
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _decode_payload(cursor: str) -> dict[str, object]:
    if not cursor or len(cursor) > 1024:
        raise InvalidCursorError("Invalid pagination cursor.")
    padded = cursor + "=" * (-len(cursor) % 4)
    try:
        decoded = base64.urlsafe_b64decode(padded.encode("ascii"))
        parsed = json.loads(decoded.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        raise InvalidCursorError("Invalid pagination cursor.") from error
    if not isinstance(parsed, dict):
        raise InvalidCursorError("Invalid pagination cursor.")
    return parsed


def encode_keyset_cursor(search_name: str, authorship: str, source_taxon_id: str) -> str:
    return _encode_payload({"s": search_name, "a": authorship, "i": source_taxon_id})


def decode_keyset_cursor(cursor: str) -> tuple[str, str, str]:
    parsed = _decode_payload(cursor)
    if set(parsed.keys()) != {"s", "a", "i"}:
        raise InvalidCursorError("Invalid keyset cursor.")
    search_name = parsed["s"]
    authorship = parsed["a"]
    source_taxon_id = parsed["i"]
    if not (
        isinstance(search_name, str)
        and isinstance(authorship, str)
        and isinstance(source_taxon_id, str)
    ):
        raise InvalidCursorError("Invalid keyset cursor.")
    return search_name, authorship, source_taxon_id


def encode_index_cursor(offset: int) -> str:
    return _encode_payload({"o": offset})


def decode_index_cursor(cursor: str) -> int:
    parsed = _decode_payload(cursor)
    if set(parsed.keys()) != {"o"}:
        raise InvalidCursorError("Invalid list cursor.")
    offset = parsed["o"]
    if isinstance(offset, bool) or not isinstance(offset, int) or offset < 0:
        raise InvalidCursorError("Invalid list cursor.")
    return offset
