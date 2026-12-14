"""Minimal, bounded pure-Python Mapbox Vector Tile (MVT v2.1) decoder for GBIF square bins.

Implements only the subset of vector_tile.proto needed to read GBIF occurrence square tiles
(Tile -> Layer -> Feature -> Value, polygon MoveTo/LineTo/ClosePath commands, and integer
``total`` tags). Avoids native C/GEOS dependencies while enforcing strict memory and loop bounds.
"""

from __future__ import annotations

import gzip
import io
import struct
from dataclasses import dataclass

MAX_UNCOMPRESSED_BYTES = 8 * 1024 * 1024
MAX_LAYERS = 16
MAX_FEATURES_PER_LAYER = 100_000
MAX_GEOM_INTEGERS = 1_000_000
MAX_VARINT_BYTES = 10

_GEOM_TYPE_POLYGON = 3
_CMD_MOVE_TO = 1
_CMD_LINE_TO = 2
_CMD_CLOSE_PATH = 7


class MvtDecodeError(ValueError):
    """Raised when an MVT payload is malformed or exceeds safety bounds."""


@dataclass(frozen=True, slots=True)
class MvtCell:
    """Decoded polygon bounding box in tile-extent coordinates plus its occurrence count."""

    min_x: int
    min_y: int
    max_x: int
    max_y: int
    count: int


@dataclass(frozen=True, slots=True)
class MvtLayer:
    name: str
    extent: int
    cells: tuple[MvtCell, ...]


def _maybe_gunzip(data: bytes) -> bytes:
    if len(data) >= 2 and data[0] == 0x1F and data[1] == 0x8B:
        try:
            with gzip.GzipFile(fileobj=io.BytesIO(data), mode="rb") as stream:
                out = bytearray()
                while True:
                    chunk = stream.read(65_536)
                    if not chunk:
                        break
                    out.extend(chunk)
                    if len(out) > MAX_UNCOMPRESSED_BYTES:
                        raise MvtDecodeError("Decompressed MVT tile exceeded size limit")
                return bytes(out)
        except (OSError, EOFError) as error:
            raise MvtDecodeError("Malformed gzip-compressed MVT tile") from error
    if len(data) > MAX_UNCOMPRESSED_BYTES:
        raise MvtDecodeError("MVT tile exceeded size limit")
    return data


def _read_varint(buf: memoryview, pos: int, end: int) -> tuple[int, int]:
    value = 0
    shift = 0
    for _ in range(MAX_VARINT_BYTES):
        if pos >= end:
            raise MvtDecodeError("Unexpected end of protobuf varint")
        byte = buf[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return value, pos
        shift += 7
    raise MvtDecodeError("Protobuf varint exceeded 10 bytes")


def _skip_field(buf: memoryview, pos: int, end: int, wire_type: int) -> int:
    if wire_type == 0:
        _, pos = _read_varint(buf, pos, end)
        return pos
    if wire_type == 1:
        if pos + 8 > end:
            raise MvtDecodeError("Truncated 64-bit protobuf field")
        return pos + 8
    if wire_type == 2:
        length, pos = _read_varint(buf, pos, end)
        if pos + length > end:
            raise MvtDecodeError("Truncated length-delimited protobuf field")
        return pos + length
    if wire_type == 5:
        if pos + 4 > end:
            raise MvtDecodeError("Truncated 32-bit protobuf field")
        return pos + 4
    raise MvtDecodeError(f"Unsupported protobuf wire type: {wire_type}")


def _decode_zigzag(value: int) -> int:
    return (value >> 1) ^ -(value & 1)


def _decode_packed_uints(buf: memoryview, start: int, end: int, *, limit: int) -> list[int]:
    values: list[int] = []
    pos = start
    while pos < end:
        value, pos = _read_varint(buf, pos, end)
        values.append(value)
        if len(values) > limit:
            raise MvtDecodeError("Packed integer sequence exceeded safety bound")
    return values


def _decode_value(buf: memoryview, start: int, end: int) -> str | int | float | bool | None:
    pos = start
    result: str | int | float | bool | None = None
    while pos < end:
        tag, pos = _read_varint(buf, pos, end)
        field_num, wire_type = tag >> 3, tag & 0x7
        if field_num == 1 and wire_type == 2:
            length, pos = _read_varint(buf, pos, end)
            if pos + length > end:
                raise MvtDecodeError("Truncated MVT string value")
            try:
                result = bytes(buf[pos : pos + length]).decode("utf-8")
            except UnicodeDecodeError as error:
                raise MvtDecodeError("Invalid UTF-8 in MVT string value") from error
            pos += length
        elif field_num == 2 and wire_type == 5:
            if pos + 4 > end:
                raise MvtDecodeError("Truncated MVT float value")
            result = float(struct.unpack("<f", buf[pos : pos + 4])[0])
            pos += 4
        elif field_num == 3 and wire_type == 1:
            if pos + 8 > end:
                raise MvtDecodeError("Truncated MVT double value")
            result = float(struct.unpack("<d", buf[pos : pos + 8])[0])
            pos += 8
        elif field_num in (4, 5) and wire_type == 0:
            raw, pos = _read_varint(buf, pos, end)
            if field_num == 4 and raw >= (1 << 63):
                raw -= 1 << 64
            result = raw
        elif field_num == 6 and wire_type == 0:
            raw, pos = _read_varint(buf, pos, end)
            result = _decode_zigzag(raw)
        elif field_num == 7 and wire_type == 0:
            raw, pos = _read_varint(buf, pos, end)
            result = bool(raw)
        else:
            pos = _skip_field(buf, pos, end, wire_type)
    return result


def _decode_polygon_bounds(geom_ints: list[int]) -> tuple[int, int, int, int] | None:
    index = 0
    total = len(geom_ints)
    cursor_x = 0
    cursor_y = 0
    min_x: int | None = None
    min_y: int | None = None
    max_x: int | None = None
    max_y: int | None = None

    while index < total:
        cmd = geom_ints[index]
        cmd_id = cmd & 0x7
        cmd_count = cmd >> 3
        index += 1
        if cmd_id in (_CMD_MOVE_TO, _CMD_LINE_TO):
            needed = cmd_count * 2
            if index + needed > total:
                raise MvtDecodeError("Truncated MVT geometry coordinates")
            for _ in range(cmd_count):
                cursor_x += _decode_zigzag(geom_ints[index])
                cursor_y += _decode_zigzag(geom_ints[index + 1])
                index += 2
                if min_x is None or cursor_x < min_x:
                    min_x = cursor_x
                if max_x is None or cursor_x > max_x:
                    max_x = cursor_x
                if min_y is None or cursor_y < min_y:
                    min_y = cursor_y
                if max_y is None or cursor_y > max_y:
                    max_y = cursor_y
        elif cmd_id == _CMD_CLOSE_PATH:
            continue
        else:
            raise MvtDecodeError(f"Unknown MVT geometry command: {cmd_id}")

    if min_x is None or min_y is None or max_x is None or max_y is None:
        return None
    return min_x, min_y, max_x, max_y


def _decode_feature(
    buf: memoryview,
    start: int,
    end: int,
    keys: list[str],
    values: list[str | int | float | bool | None],
    *,
    count_key: str,
) -> MvtCell | None:
    pos = start
    geom_type = 0
    raw_tags: list[int] = []
    geom_ints: list[int] = []

    while pos < end:
        tag, pos = _read_varint(buf, pos, end)
        field_num, wire_type = tag >> 3, tag & 0x7
        if field_num == 2 and wire_type == 2:
            length, pos = _read_varint(buf, pos, end)
            if pos + length > end:
                raise MvtDecodeError("Truncated MVT feature tags")
            raw_tags = _decode_packed_uints(buf, pos, pos + length, limit=1024)
            pos += length
        elif field_num == 3 and wire_type == 0:
            geom_type, pos = _read_varint(buf, pos, end)
        elif field_num == 4 and wire_type == 2:
            length, pos = _read_varint(buf, pos, end)
            if pos + length > end:
                raise MvtDecodeError("Truncated MVT feature geometry")
            geom_ints = _decode_packed_uints(buf, pos, pos + length, limit=MAX_GEOM_INTEGERS)
            pos += length
        else:
            pos = _skip_field(buf, pos, end, wire_type)

    if len(raw_tags) % 2 != 0:
        raise MvtDecodeError("MVT feature tags must appear in key/value pairs")

    count_value: int | None = None
    for idx in range(0, len(raw_tags), 2):
        key_idx = raw_tags[idx]
        val_idx = raw_tags[idx + 1]
        if key_idx >= len(keys) or val_idx >= len(values):
            raise MvtDecodeError("MVT feature tag index out of range")
        if keys[key_idx] == count_key:
            raw_val = values[val_idx]
            if isinstance(raw_val, bool) or not isinstance(raw_val, int):
                raise MvtDecodeError(f"MVT property {count_key!r} is not an integer")
            count_value = raw_val

    if geom_type != _GEOM_TYPE_POLYGON or count_value is None or count_value <= 0:
        return None
    bounds = _decode_polygon_bounds(geom_ints)
    if bounds is None:
        return None
    min_x, min_y, max_x, max_y = bounds
    return MvtCell(min_x=min_x, min_y=min_y, max_x=max_x, max_y=max_y, count=count_value)


def _decode_layer(buf: memoryview, start: int, end: int, *, count_key: str) -> MvtLayer:
    pos = start
    name = ""
    extent = 4096
    keys: list[str] = []
    values: list[str | int | float | bool | None] = []
    feature_spans: list[tuple[int, int]] = []

    while pos < end:
        tag, pos = _read_varint(buf, pos, end)
        field_num, wire_type = tag >> 3, tag & 0x7
        if field_num == 1 and wire_type == 2:
            length, pos = _read_varint(buf, pos, end)
            if pos + length > end:
                raise MvtDecodeError("Truncated MVT layer name")
            try:
                name = bytes(buf[pos : pos + length]).decode("utf-8")
            except UnicodeDecodeError as error:
                raise MvtDecodeError("Invalid UTF-8 in MVT layer name") from error
            pos += length
        elif field_num == 2 and wire_type == 2:
            length, pos = _read_varint(buf, pos, end)
            if pos + length > end:
                raise MvtDecodeError("Truncated MVT feature message")
            if len(feature_spans) >= MAX_FEATURES_PER_LAYER:
                raise MvtDecodeError("MVT layer exceeded maximum feature count")
            feature_spans.append((pos, pos + length))
            pos += length
        elif field_num == 3 and wire_type == 2:
            length, pos = _read_varint(buf, pos, end)
            if pos + length > end:
                raise MvtDecodeError("Truncated MVT layer key")
            try:
                keys.append(bytes(buf[pos : pos + length]).decode("utf-8"))
            except UnicodeDecodeError as error:
                raise MvtDecodeError("Invalid UTF-8 in MVT layer key") from error
            pos += length
        elif field_num == 4 and wire_type == 2:
            length, pos = _read_varint(buf, pos, end)
            if pos + length > end:
                raise MvtDecodeError("Truncated MVT layer value")
            values.append(_decode_value(buf, pos, pos + length))
            pos += length
        elif field_num == 5 and wire_type == 0:
            extent, pos = _read_varint(buf, pos, end)
        else:
            pos = _skip_field(buf, pos, end, wire_type)

    if extent <= 0:
        raise MvtDecodeError("MVT layer extent must be positive")

    cells: list[MvtCell] = []
    for f_start, f_end in feature_spans:
        cell = _decode_feature(buf, f_start, f_end, keys, values, count_key=count_key)
        if cell is not None:
            cells.append(cell)
    return MvtLayer(name=name, extent=extent, cells=tuple(cells))


def decode_occurrence_mvt(
    payload: bytes, *, layer_name: str = "occurrence", count_key: str = "total"
) -> MvtLayer | None:
    """Decode an MVT v2.1 tile and return the requested layer, or None if absent."""
    raw = _maybe_gunzip(payload)
    if not raw:
        return None
    buf = memoryview(raw)
    pos = 0
    end = len(buf)
    layer_count = 0
    matched: MvtLayer | None = None

    while pos < end:
        tag, pos = _read_varint(buf, pos, end)
        field_num, wire_type = tag >> 3, tag & 0x7
        if field_num == 3 and wire_type == 2:
            length, pos = _read_varint(buf, pos, end)
            if pos + length > end:
                raise MvtDecodeError("Truncated MVT layer message")
            layer_count += 1
            if layer_count > MAX_LAYERS:
                raise MvtDecodeError("MVT tile exceeded maximum layer count")
            layer = _decode_layer(buf, pos, pos + length, count_key=count_key)
            if layer.name == layer_name:
                matched = layer
            pos += length
        else:
            pos = _skip_field(buf, pos, end, wire_type)
    return matched
