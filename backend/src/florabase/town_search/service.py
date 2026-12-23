"""Town names kept as one text, largest town first.

Each line is ``|folded name|other folded names<TAB>name<TAB>region<TAB>country<TAB>latitude<TAB>
longitude<TAB>population``. One string of a few megabytes costs far less memory than a row object
per town, and ``str.find`` crosses it in milliseconds.
"""

import gzip
import unicodedata
from functools import lru_cache
from pathlib import Path

from florabase.town_search.schemas import Town, TownSearchResponse

DATA = Path(__file__).parent / "data" / "towns.tsv.gz"
ATTRIBUTION = "GeoNames, CC BY 4.0"
MIN_QUERY = 2


def fold(value: str) -> str:
    """Case, accents and punctuation do not matter: "Sant'Angelo" is "sant angelo"."""
    letters = "".join(
        character
        for character in unicodedata.normalize("NFKD", value.casefold())
        if not unicodedata.combining(character)
    )
    return " ".join("".join(c if c.isalnum() else " " for c in letters).split())


@lru_cache(maxsize=1)
def _towns() -> str:
    if not DATA.is_file():
        return ""
    return "\n" + gzip.decompress(DATA.read_bytes()).decode("utf-8")


def _find(text: str, needle: str, limit: int, seen: set[int]) -> list[str]:
    found: list[str] = []
    position = text.find(needle)
    while position >= 0 and len(found) < limit:
        start = text.rfind("\n", 0, position) + 1
        end = text.find("\n", position)
        end = len(text) if end < 0 else end
        if start not in seen:
            seen.add(start)
            found.append(text[start:end])
        position = text.find(needle, end)
    return found


def _town(line: str) -> Town:
    _, name, region, country, latitude, longitude, population = line.split("\t")
    return Town(
        name=name,
        region=region or None,
        country_code=country,
        latitude=float(latitude),
        longitude=float(longitude),
        population=int(population),
    )


def search_towns(query: str, limit: int) -> TownSearchResponse:
    text = _towns()
    folded = fold(query)
    lines: list[str] = []
    if text and len(folded) >= MIN_QUERY:
        seen: set[int] = set()
        # A town called exactly this comes before a larger one that only begins with it.
        for needle in (f"|{folded}|", f"|{folded}"):
            lines += _find(text, needle, limit - len(lines), seen)
    return TownSearchResponse(
        items=[_town(line) for line in lines], attribution=ATTRIBUTION if text else None
    )
