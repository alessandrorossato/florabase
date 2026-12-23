import gzip
import importlib.util
from collections.abc import Iterator
from pathlib import Path

import pytest

from florabase.town_search import service

LINES = [
    "|london|londra|londres|\tLondon\tEngland\tGB\t51.5085\t-0.1257\t8961989",
    "|palermo|\tPalermo\tSicily\tIT\t38.1158\t13.3614\t668405",
    "|palermo|\tPalermo\tHuila\tCO\t2.8917\t-75.4375\t33000",
    "|palermiti|\tPalermiti\tCalabria\tIT\t38.7484\t16.4529\t1200",
    "|sant angelo|\tSant'Angelo\t\tIT\t40.7000\t13.9000\t1100",
]


@pytest.fixture
def towns(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    data = tmp_path / "towns.tsv.gz"
    data.write_bytes(gzip.compress("\n".join(LINES).encode()))
    monkeypatch.setattr(service, "DATA", data)
    service._towns.cache_clear()
    yield
    service._towns.cache_clear()


def names(query: str, limit: int = 8) -> list[tuple[str, str]]:
    found = service.search_towns(query, limit)
    return [(town.name, town.country_code) for town in found.items]


@pytest.mark.usefixtures("towns")
def test_largest_exact_name_first_then_names_that_begin_with_it() -> None:
    assert names("Palermo") == [("Palermo", "IT"), ("Palermo", "CO")]
    assert names("palerm") == [("Palermo", "IT"), ("Palermo", "CO"), ("Palermiti", "IT")]
    assert names("palerm", limit=1) == [("Palermo", "IT")]


@pytest.mark.usefixtures("towns")
def test_accents_punctuation_and_other_names_match() -> None:
    assert names("SANT'ÁNGELO") == [("Sant'Angelo", "IT")]
    assert names("londra") == [("London", "GB")]
    assert service.search_towns("sant angelo", 1).items[0].region is None
    # Coordinates and codes on the line are not names.
    assert names("sicily") == []
    assert names("p") == []


def test_a_build_without_the_list_says_so(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(service, "DATA", tmp_path / "missing.gz")
    service._towns.cache_clear()
    found = service.search_towns("palermo", 8)
    service._towns.cache_clear()
    assert found.items == []
    assert found.attribution is None


def test_the_generated_list_is_what_the_search_reads(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    script = Path(__file__).resolve().parents[1] / "scripts" / "generate_town_list.py"
    spec = importlib.util.spec_from_file_location("generate_town_list", script)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    def source(name: str, others: str, code: str, population: int) -> str:
        fields = ["1", name, name, others, "45.4643", "9.1895", "P", code, "IT", "", "09"]
        return "\t".join([*fields, "", "", "", str(population), "", "", "", ""])

    lines = module.rows(
        "\n".join(
            (
                source("Sant'Ángelo", "", "PPL", 1100),
                source("Milano", "Mailand,Милан", "PPLA", 1_371_498),
                source("Quartiere", "", "PPLX", 5000),
            )
        ),
        "IT.09\tLombardy\tLombardy\t1",
    )
    data = tmp_path / "towns.tsv.gz"
    data.write_bytes(gzip.compress("\n".join(lines).encode()))
    monkeypatch.setattr(service, "DATA", data)
    service._towns.cache_clear()
    try:
        assert len(lines) == 2
        assert names("mailand") == [("Milano", "IT")]
        assert names("sant angelo") == [("Sant'Ángelo", "IT")]
        assert service.search_towns("milano", 1).items[0].region == "Lombardy"
    finally:
        service._towns.cache_clear()


def test_the_bundled_list_finds_towns_and_names_its_source() -> None:
    service._towns.cache_clear()
    found = service.search_towns("Palermo", 8)
    assert (found.items[0].name, found.items[0].country_code) == ("Palermo", "IT")
    assert found.items[0].latitude == pytest.approx(38.12, abs=0.1)
    assert names("Londra")[0] == ("London", "GB")
    assert found.attribution == "GeoNames, CC BY 4.0"
    assert (service.DATA.parent / "GEONAMES-NOTICE.md").is_file()
