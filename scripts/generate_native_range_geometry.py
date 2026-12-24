"""Offline derivation of the reviewed Natural Earth 1:50m map-units presentation asset.

No download, name matching, inferred botanical knowledge or runtime GIS dependency.
"""

import hashlib
import json
import math
import re
import sys
from itertools import pairwise
from pathlib import Path

from generate_map_basemap import TOLERANCE, Point, simplify

SOURCE_SHA256 = "b8d421aca6e9e08e8cdf09cc26af111cc3e0deba4fe915611d58ade71e8a4db0"
SOURCE_URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/"
    "v5.1.2/geojson/ne_50m_admin_0_map_units.geojson"
)


# The square Web Mercator world Leaflet draws, in hundredths of a degree of longitude: the
# precision of the shared map background, whose coast and borders these shapes must match.
WORLD = 36_000
MERCATOR_LIMIT = 85.0511287798
# Parts under a tenth of the largest one (far islands) do not widen a territory's frame.
FRAME_SHARE = 0.1
Ring = list[tuple[int, int]]


def project(ring: list[Point]) -> Ring:
    """Whole map units, y down, without the points the map background also leaves out."""
    points: Ring = []
    for lon, lat in simplify(ring, TOLERANCE):
        latitude = math.radians(max(-MERCATOR_LIMIT, min(MERCATOR_LIMIT, lat)))
        y = 0.5 - math.log(math.tan(math.pi / 4 + latitude / 2)) / (2 * math.pi)
        point = (round((lon + 180) / 360 * WORLD), round(y * WORLD))
        if not points or point != points[-1]:
            points.append(point)
    return points


def path(ring: Ring) -> str:
    """An SVG path: the first point, then differences."""
    steps = [f"{x - a},{y - b}" for (a, b), (x, y) in pairwise(ring[:-1])]
    return f"M{ring[0][0]},{ring[0][1]}l{' '.join(steps)}z"


def area(ring: Ring) -> float:
    return abs(sum(a * d - c * b for (a, b), (c, d) in pairwise(ring))) / 2


def frame(rings: list[Ring]) -> list[int]:
    """[left, top, right, bottom] of the main parts of a territory."""
    largest = max(rings, key=area)
    main = [ring for ring in rings if area(ring) >= area(largest) * FRAME_SHARE]
    if len({min(ring)[0] > WORLD / 2 for ring in main}) > 1:
        xs = [x for ring in main for x, _ in ring]
        # Parts on both edges of the map (Kiribati): the frame keeps the side of the largest one.
        if max(xs) - min(xs) > WORLD / 2:
            side = min(largest)[0] > WORLD / 2
            main = [ring for ring in main if (min(ring)[0] > WORLD / 2) == side]
    points = [point for ring in main for point in ring]
    xs, ys = [x for x, _ in points], [y for _, y in points]
    return [min(xs), min(ys), max(xs), max(ys)]


def generate(source: Path, destination: Path) -> None:
    raw = source.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SOURCE_SHA256:
        raise ValueError("Unreviewed geometry source; expected pinned Natural Earth map units")
    outlines: dict[str, list[Ring]] = {}
    for feature in json.loads(raw)["features"]:
        props = feature["properties"]
        code = props["ISO_A2_EH"]
        # Unmapped disputed units remain background, never aliases for another territory.
        key = code if re.fullmatch(r"[A-Z]{2}", code) else f"unmapped:{props['GU_A3']}"
        geometry = feature["geometry"]
        polygons = (
            [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
        )
        outer = outlines.setdefault(key, [])
        for polygon in polygons:
            for ring in polygon:
                projected = project([(lon, lat) for lon, lat, *_ in ring])
                if len(projected) >= 4:
                    outer.append(projected)
    outlines = {key: rings for key, rings in sorted(outlines.items()) if rings}
    snapshot_path = (
        Path(__file__).resolve().parent.parent
        / "backend/alembic/data/geographic_places_cldr_48_2_1.json"
    )
    snapshot = json.loads(snapshot_path.read_bytes())
    records = {row["source_code"]: row for row in snapshot["records"]}
    regions: dict[str, list[str]] = {
        code: [] for code, row in records.items() if row["source_code_type"] == "un_m49"
    }
    for code, row in records.items():
        if row["source_code_type"] != "iso_3166_1_alpha_2":
            continue
        parent = row["parent_source_code"]
        while parent is not None:
            if parent in regions:
                regions[parent].append(code)
            parent = records[parent]["parent_source_code"]
    asset = {
        "source": "Natural Earth",
        "version": "5.1.1",
        "release": "v5.1.2",
        "license": "Public domain",
        "scale": "1:50m",
        "source_url": SOURCE_URL,
        "source_sha256": SOURCE_SHA256,
        "world": WORLD,
        "units": {key: "".join(map(path, rings)) for key, rings in outlines.items()},
        "frames": {key: frame(rings) for key, rings in outlines.items()},
        "regions": {code: sorted(codes) for code, codes in sorted(regions.items())},
        "containment_source": "Unicode CLDR 48.2.1, Unicode-3.0",
        "containment_sha256": hashlib.sha256(snapshot_path.read_bytes()).hexdigest(),
    }
    destination.write_text(json.dumps(asset, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    generate(Path(sys.argv[1]), Path(sys.argv[2]))
