"""Offline derivation of the map background: Natural Earth 1:50m lines and shaded relief.

Reads the reviewed archives from a directory; never downloads. Usage:

    python scripts/generate_map_basemap.py <directory with the archives>

The archives come from https://naturalearth.s3.amazonaws.com/ (public domain); see
``frontend/src/maps/data/NATURAL-EARTH-NOTICE.md``. Needs Pillow, a backend dependency.
"""

import hashlib
import io
import json
import math
import struct
import sys
import zipfile
from collections.abc import Iterator
from itertools import pairwise
from pathlib import Path
from typing import Any

from PIL import Image

SOURCES = {
    "50m_physical/ne_50m_land.zip": (
        "0b8e670cf80dce9cbebe2a193bc44ba5602758c22e1fa603980553646d7ff162"
    ),
    "50m_physical/ne_50m_lakes.zip": (
        "f28d42c286d96b57a17aac2cbeb432f8c65532c20063495711fbc64e24666df3"
    ),
    "50m_physical/ne_50m_rivers_lake_centerlines.zip": (
        "c607d9d7e7702827a7996fff6dc17b87a338c5ed3b52d12c402e0c9669cc7b56"
    ),
    "50m_cultural/ne_50m_admin_0_boundary_lines_land.zip": (
        "02f369ae10578c4ce33fc4a08f8cdd69ea11eb39b44d7923e88eb7199aaff8ea"
    ),
    "50m_cultural/ne_50m_admin_0_countries.zip": (
        "5fed433373581fa648920435f937d95f2d3c0200e067409c6478dcdf1b853139"
    ),
    "50m_raster/NE1_50M_SR_W.zip": (
        "9e85417223414bbed425aea5dca0f0b4c5661fc94d4f14494140a21a08dfa450"
    ),
}
OUTPUT = Path(__file__).resolve().parent.parent / "frontend/src/maps/data"
# Coordinates are whole hundredths of a degree (about 1 km), as 1:50m data warrants.
SCALE = 100
TOLERANCE = 0.01
RELIEF_SIZE = 4096
RELIEF_QUALITY = 60
Point = tuple[float, float]


def archive(directory: Path, name: str) -> zipfile.ZipFile:
    raw = (directory / Path(name).name).read_bytes()
    if hashlib.sha256(raw).hexdigest() != SOURCES[name]:
        raise ValueError(f"Unreviewed source: expected the pinned {name}")
    return zipfile.ZipFile(io.BytesIO(raw))


def member(source: zipfile.ZipFile, suffix: str) -> bytes:
    return source.read(next(name for name in source.namelist() if name.endswith(suffix)))


def shapes(source: zipfile.ZipFile) -> Iterator[list[list[Point]]]:
    """The parts of each polyline or polygon record of an ESRI shapefile."""
    data = member(source, ".shp")
    offset = 100
    while offset < len(data):
        length = struct.unpack(">i", data[offset + 4 : offset + 8])[0] * 2
        body = data[offset + 8 : offset + 8 + length]
        offset += 8 + length
        kind = struct.unpack("<i", body[:4])[0]
        if kind == 0:
            yield []
            continue
        if kind not in (3, 5):
            raise ValueError(f"Unexpected shape type {kind}")
        part_count, point_count = struct.unpack("<2i", body[36:44])
        starts = [*struct.unpack(f"<{part_count}i", body[44 : 44 + 4 * part_count]), point_count]
        base = 44 + 4 * part_count
        flat = struct.unpack(f"<{point_count * 2}d", body[base : base + 16 * point_count])
        points = list(zip(flat[::2], flat[1::2], strict=True))
        yield [points[a:b] for a, b in pairwise(starts)]


def attributes(source: zipfile.ZipFile) -> Iterator[dict[str, str]]:
    """The dBASE rows of a shapefile, as text."""
    data = member(source, ".dbf")
    rows, header, size = struct.unpack("<IHH", data[4:12])
    fields = []
    for start in range(32, header - 1, 32):
        name = data[start : start + 11].split(b"\0")[0].decode()
        fields.append((name, data[start + 16]))
    for index in range(rows):
        cursor = header + index * size + 1
        row = {}
        for name, width in fields:
            row[name] = data[cursor : cursor + width].decode("utf-8").strip("\0 ")
            cursor += width
        yield row


def simplify(points: list[Point], tolerance: float) -> list[Point]:
    """Douglas-Peucker without recursion; both ends are kept."""
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        (ax, ay), (bx, by) = points[first], points[last]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy)
        worst, at = 0.0, first
        for i in range(first + 1, last):
            px, py = points[i]
            distance = (
                abs(dy * (px - ax) - dx * (py - ay)) / norm
                if norm
                else math.hypot(px - ax, py - ay)
            )
            if distance > worst:
                worst, at = distance, i
        if worst > tolerance:
            keep.add(at)
            stack += [(first, at), (at, last)]
    return [points[i] for i in sorted(keep)]


def encode(parts: list[list[Point]], minimum: int) -> list[list[int]]:
    """Longitude and latitude in hundredths of a degree: the first point, then differences."""
    result = []
    for part in parts:
        flat: list[int] = []
        previous = (0, 0)
        for lon, lat in simplify(part, TOLERANCE):
            point = (round(lon * SCALE), round(lat * SCALE))
            if flat and point == previous:
                continue
            flat += [point[0] - previous[0], point[1] - previous[1]]
            previous = point
        if len(flat) >= minimum * 2:
            result.append(flat)
    return result


def ranked(directory: Path, name: str, rank: int) -> list[list[Point]]:
    source = archive(directory, name)
    rows = zip(shapes(source), attributes(source), strict=True)
    return [
        part
        for parts, row in rows
        if float(row.get("scalerank") or row.get("SCALERANK") or 0) <= rank
        for part in parts
    ]


def labels(directory: Path) -> list[list[Any]]:
    """[ISO code, latitude, longitude, first zoom] of each country with an ISO code."""
    source = archive(directory, "50m_cultural/ne_50m_admin_0_countries.zip")
    result = [
        [
            row["ISO_A2_EH"],
            round(float(row["LABEL_Y"]), 2),
            round(float(row["LABEL_X"]), 2),
            max(2, math.ceil(float(row["MIN_LABEL"]))),
        ]
        for row in attributes(source)
        if len(row["ISO_A2_EH"]) == 2 and row["ISO_A2_EH"].isalpha()
    ]
    return sorted(result)


def relief(directory: Path) -> bytes:
    """The equirectangular raster on the square Web Mercator world Leaflet draws."""
    Image.MAX_IMAGE_PIXELS = None
    source = archive(directory, "50m_raster/NE1_50M_SR_W.zip")
    image = Image.open(io.BytesIO(member(source, ".tif"))).convert("RGB")
    height = image.height
    image = image.resize((RELIEF_SIZE, height), Image.Resampling.LANCZOS)
    world = Image.new("RGB", (RELIEF_SIZE, RELIEF_SIZE))

    def source_row(y: float) -> float:
        latitude = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / RELIEF_SIZE))))
        return (90 - latitude) / 180 * height

    for y in range(RELIEF_SIZE):
        box = (0, source_row(y), RELIEF_SIZE, max(source_row(y + 1), source_row(y) + 1))
        world.paste(image.resize((RELIEF_SIZE, 1), Image.Resampling.BILINEAR, box), (0, y))
    output = io.BytesIO()
    world.save(output, "WEBP", quality=RELIEF_QUALITY, method=6)
    return output.getvalue()


def generate(directory: Path, destination: Path) -> None:
    lines = {
        "source": "Natural Earth",
        "license": "public domain",
        "scale": "1:50m",
        "unitsPerDegree": SCALE,
        "land": encode(ranked(directory, "50m_physical/ne_50m_land.zip", 6), 4),
        "lakes": encode(ranked(directory, "50m_physical/ne_50m_lakes.zip", 2), 4),
        "rivers": encode(
            ranked(directory, "50m_physical/ne_50m_rivers_lake_centerlines.zip", 4), 2
        ),
        "borders": encode(
            ranked(directory, "50m_cultural/ne_50m_admin_0_boundary_lines_land.zip", 9), 2
        ),
        "labels": labels(directory),
    }
    destination.mkdir(parents=True, exist_ok=True)
    (destination / "basemap-50m.json").write_text(
        json.dumps(lines, separators=(",", ":")) + "\n", encoding="utf-8"
    )
    (destination / "relief.webp").write_bytes(relief(directory))


if __name__ == "__main__":
    generate(Path(sys.argv[1]), OUTPUT)
