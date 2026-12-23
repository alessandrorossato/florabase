#!/usr/bin/env python3
"""Derive the bundled town list from two GeoNames files, offline.

    python3 scripts/generate_town_list.py cities1000.zip admin1CodesASCII.txt

Prints the SHA-256 of both inputs for the notice beside the data.
"""

import gzip
import hashlib
import io
import sys
import unicodedata
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "backend/src/florabase/town_search/data/towns.tsv.gz"
# Other names ("Londra", "Parigi") are kept for towns people search in another language.
OTHER_NAMES_FROM = 100_000
# Parts of a town, and places that no longer exist, would only repeat or mislead.
EXCLUDED = {"PPLX", "PPLH", "PPLQ", "PPLW", "PPLCH"}


def fold(value: str) -> str:
    """The same folding as florabase.town_search.service.fold; a test keeps them equal."""
    letters = "".join(
        character
        for character in unicodedata.normalize("NFKD", value.casefold())
        if not unicodedata.combining(character)
    )
    return " ".join("".join(c if c.isalnum() else " " for c in letters).split())


def latin(value: str) -> bool:
    return value.isascii() or all(
        not c.isalpha() or "LATIN" in unicodedata.name(c, "") for c in value
    )


def rows(cities: str, regions_text: str) -> list[str]:
    regions = {
        fields[0]: fields[1]
        for fields in (line.split("\t") for line in regions_text.splitlines())
        if len(fields) > 1
    }
    found = []
    for line in cities.splitlines():
        fields = line.split("\t")
        name, ascii_name, others = fields[1], fields[2], fields[3]
        latitude, longitude, code, country = fields[4], fields[5], fields[7], fields[8]
        population = int(fields[14] or 0)
        if code in EXCLUDED or not country:
            continue
        names = [name, ascii_name]
        if population >= OTHER_NAMES_FROM:
            names += [other for other in others.split(",") if len(other) > 3 and latin(other)]
        folded = dict.fromkeys(key for key in map(fold, names) if key)
        region = regions.get(f"{country}.{fields[10]}", "")
        text = "\t".join(
            (
                "|" + "|".join(folded) + "|",
                name,
                region,
                country,
                f"{float(latitude):.4f}",
                f"{float(longitude):.4f}",
                str(population),
            )
        )
        found.append((-population, name, text))
    return [text for _, _, text in sorted(found)]


def main() -> None:
    archive, regions = Path(sys.argv[1]), Path(sys.argv[2])
    for path in (archive, regions):
        print(f"{path.name}  {hashlib.sha256(path.read_bytes()).hexdigest()}")
    with zipfile.ZipFile(archive) as source:
        cities = source.read(f"{archive.stem}.txt").decode("utf-8")
    lines = rows(cities, regions.read_text(encoding="utf-8"))
    raw = "\n".join(lines).encode("utf-8")
    buffer = io.BytesIO()
    # No timestamp: the same inputs give the same file.
    with gzip.GzipFile(fileobj=buffer, mode="wb", compresslevel=9, mtime=0) as target:
        target.write(raw)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_bytes(buffer.getvalue())
    print(f"{len(lines)} towns, {len(raw)} bytes, {OUTPUT.stat().st_size} compressed")


if __name__ == "__main__":
    main()
