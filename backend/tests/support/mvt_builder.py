"""Tiny MVT v2.1 encoder for tests: square polygons with an integer ``total`` property."""


def varint(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def field(number: int, wire_type: int, payload: bytes | int) -> bytes:
    key = varint((number << 3) | wire_type)
    if wire_type == 0:
        assert isinstance(payload, int)
        return key + varint(payload)
    assert isinstance(payload, bytes)
    return key + varint(len(payload)) + payload


def zigzag(value: int) -> int:
    return (value << 1) ^ (value >> 63)


def square_geometry(x: int, y: int, size: int) -> bytes:
    points = [(x, y), (x + size, y), (x + size, y + size), (x, y + size)]
    ints = [(1 << 3) | 1, zigzag(points[0][0]), zigzag(points[0][1]), (3 << 3) | 2]
    cursor = points[0]
    for px, py in points[1:]:
        ints += [zigzag(px - cursor[0]), zigzag(py - cursor[1])]
        cursor = (px, py)
    ints.append((1 << 3) | 7)
    return b"".join(varint(value) for value in ints)


def tile(
    squares: list[tuple[int, int, int]],
    *,
    size: int = 16,
    extent: int = 4096,
    layer_name: str = "occurrence",
    count_key: str = "total",
) -> bytes:
    """Encode ``(x, y, count)`` squares (tile-extent coordinates) as one MVT layer."""
    layer = field(15, 0, 2) + field(1, 2, layer_name.encode())
    for index, (x, y, _) in enumerate(squares):
        feature = (
            field(2, 2, varint(0) + varint(index))
            + field(3, 0, 3)
            + field(4, 2, square_geometry(x, y, size))
        )
        layer += field(2, 2, feature)
    layer += field(3, 2, count_key.encode())
    for _, _, count in squares:
        layer += field(4, 2, field(5, 0, count))
    layer += field(5, 0, extent)
    return field(3, 2, layer)
