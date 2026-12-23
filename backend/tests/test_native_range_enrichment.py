import json
import sqlite3
import time
from pathlib import Path
from zipfile import ZipFile

import httpx
import pytest
from pydantic import ValidationError

from florabase.native_range_enrichment.crosswalk import (
    COUNTRY_UNITS,
    CROSSWALK_VERSIONS,
    EQUIVALENT,
    PART_UNITS,
    PLACED,
    SPLITS,
    classify,
    covers_country,
    current_crosswalk,
    frozen_equivalences,
)
from florabase.native_range_enrichment.schemas import ApplyWrite
from florabase.native_range_enrichment.snapshot import (
    DISTRIBUTION_FIELDS,
    NAMES_FIELDS,
    build_index,
    csv_rows,
    install_archive,
)
from florabase.native_range_enrichment.source import (
    DEFAULT_VERSION,
    RELEASES,
    SourceMetadata,
    SourceUnavailableError,
    Taxon,
    WcvpSource,
    WcvpVersion,
)

REVIEWED_V2 = {
    "ALB": "AL",
    "BLR": "BY",
    "DEN": "DK",
    "GER": "DE",
    "ICE": "IS",
    "POL": "PL",
    "ROM": "RO",
    "SWE": "SE",
    "SWI": "CH",
    "BOL": "BO",
    "BUL": "BG",
    "CBD": "KH",
    "HUN": "HU",
    "LAO": "LA",
    "OMA": "OM",
    "PAR": "PY",
    "PER": "PE",
    "THA": "TH",
    "URU": "UY",
    "VIE": "VN",
}


def test_v2_crosswalk_stays_frozen_at_twenty_literal_pairs() -> None:
    assert EQUIVALENT == REVIEWED_V2
    for version, names in CROSSWALK_VERSIONS.items():
        assert frozen_equivalences(version, names[1]) == REVIEWED_V2
        assert "COS" in frozen_equivalences(version, names[0])
        assert current_crosswalk(version) == names[2]
        assert frozen_equivalences(version, names[2]) == PLACED
        with pytest.raises(ValueError, match="Unreviewed crosswalk"):
            frozen_equivalences(version, "another-crosswalk")


def test_v3_classifies_each_of_the_369_level_3_units_once() -> None:
    assert len(COUNTRY_UNITS) + len(PART_UNITS) + len(SPLITS) == 369
    assert not COUNTRY_UNITS.keys() & PART_UNITS.keys()
    assert not PLACED.keys() & SPLITS.keys()
    assert all(len(unit) == 3 and unit.isupper() for unit in PLACED.keys() | SPLITS.keys())
    assert all(len(iso) == 2 and iso.isupper() for iso in PLACED.values())
    # A country is named by at most one whole unit.
    assert len(set(COUNTRY_UNITS.values())) == len(COUNTRY_UNITS)
    assert "Cocos Island" in classify(distribution("COS")).note
    assert "Åland" in classify(distribution("FIN")).note
    assert "Monaco" in classify(distribution("FRA")).note


def test_country_is_whole_only_when_every_part_is_named() -> None:
    brazil = {"BZC", "BZE", "BZL", "BZN", "BZS"}
    assert covers_country("BR", brazil)
    assert not covers_country("BR", brazil - {"BZN"})
    assert covers_country("BO", {"BOL"})
    # Borneo and New Guinea are shared, so these four can never prove the whole of Indonesia.
    assert not covers_country("ID", {"JAW", "MOL", "SUL", "SUM"})


def name(
    identifier: str = "100", status: str = "Accepted", accepted: str = "100"
) -> dict[str, str]:
    return dict.fromkeys(NAMES_FIELDS, "") | {
        "plant_name_id": identifier,
        "taxon_name": "Fixture species",
        "taxon_authors": "A.Author",
        "taxon_rank": "Species",
        "taxon_status": status,
        "accepted_plant_name_id": accepted,
    }


def distribution(
    code: str = "BOL",
    introduced: str = "0",
    extinct: str = "0",
    doubtful: str = "0",
    identifier: str = "1",
) -> dict[str, str]:
    return dict.fromkeys(DISTRIBUTION_FIELDS, "") | {
        "plant_locality_id": identifier,
        "plant_name_id": "100",
        "area_code_l3": code,
        "area": "Fixture area",
        "introduced": introduced,
        "extinct": extinct,
        "location_doubtful": doubtful,
    }


@pytest.fixture
def source(tmp_path: Path) -> WcvpSource:
    path = tmp_path / "source.sqlite"
    build_index(
        path,
        [name(), name("101", "Synonym"), name("102", "Accepted", "102")],
        [
            distribution(),
            distribution("CZE", identifier="2"),
            distribution("BUL", "1", identifier="3"),
        ],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T00:00:00Z"),
    )
    return WcvpSource(path)


def test_source_literal_prefix_duplicate_names_and_synonym_context(source: WcvpSource) -> None:
    candidates = source.search("Fixture")
    assert len(candidates) == 3
    assert [c.external_id for c in candidates] == ["100", "101", "102"]
    assert candidates[1].accepted_name == "Fixture species"
    assert not candidates[1].eligible
    assert source.search("Fixture%") == []
    assert source.search("Fikture") == []
    assert source.taxon("100").eligible
    assert len(source.distribution("100")) == 3
    with pytest.raises(SourceUnavailableError):
        source.taxon("missing")


@pytest.mark.parametrize(
    ("code", "expected"),
    [(code, "equivalent") for code in REVIEWED_V2]
    + [
        ("CZE", "unsupported_split"),
        ("BLT", "unsupported_split"),
        ("SCS", "unsupported_split"),
        ("FIN", "equivalent"),
        ("COS", "equivalent"),
        ("AUT", "equivalent"),
        ("NGA", "equivalent"),
        ("GRC", "part_of_country"),
        ("ITA", "part_of_country"),
        ("BZN", "part_of_country"),
        ("UNKNOWN", "unresolved"),
        ("bol", "unresolved"),
        ("", "unresolved"),
    ],
)
def test_literal_crosswalk_preserves_unknown_partial_and_split(code: str, expected: str) -> None:
    assertion = classify(distribution(code))
    assert assertion.mapping == expected
    assert assertion.original["area_code_l3"] == code
    assert assertion.place_ids == []  # Canonical IDs require exact source metadata, never names.


@pytest.mark.parametrize(
    ("introduced", "extinct", "doubtful", "status"),
    [
        ("0", "0", "0", "native"),
        ("1", "0", "0", "introduced"),
        ("0", "1", "0", "qualified"),
        ("0", "0", "1", "qualified"),
        ("1", "1", "1", "qualified"),
    ],
)
def test_source_qualifiers_are_preserved(
    introduced: str, extinct: str, doubtful: str, status: str
) -> None:
    row = distribution("BOL", introduced, extinct, doubtful)
    assertion = classify(row)
    assert assertion.status == status
    assert assertion.original == row


def test_source_missing_corrupt_and_wrong_version_do_not_create_files(
    tmp_path: Path, source: WcvpSource
) -> None:
    missing = tmp_path / "missing.sqlite"
    with pytest.raises(SourceUnavailableError):
        WcvpSource(missing).metadata()
    assert not missing.exists()
    assert source.path is not None
    with sqlite3.connect(source.path) as connection:
        metadata = source.metadata().model_dump()
        metadata["version"] = "15"
        connection.execute("UPDATE metadata SET payload=?", (json.dumps(metadata),))
    with pytest.raises(SourceUnavailableError):
        source.search("Fixture")
    missing.write_bytes(b"not sqlite")
    with pytest.raises(SourceUnavailableError):
        WcvpSource(missing).metadata()


def test_index_rejects_duplicate_ids_unknown_flags_and_missing_taxon_atomically(
    tmp_path: Path, source: WcvpSource
) -> None:
    assert source.path is not None
    before = source.path.read_bytes()
    for names, distributions in [
        ([name(), name()], []),
        ([name()], [distribution(introduced="2")]),
        ([], [distribution()]),
        ([name()], [distribution(), distribution()]),
    ]:
        with pytest.raises((ValueError, sqlite3.IntegrityError)):
            build_index(
                source.path,
                names,
                distributions,
                SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T00:00:00Z"),
            )
        assert source.path.read_bytes() == before
        assert source.taxon("100").eligible
    assert not list(tmp_path.glob("wcvp-*.sqlite"))


@pytest.mark.parametrize("version", ["15", "16"])
def test_archive_checksum_and_schema_fail_closed(tmp_path: Path, version: WcvpVersion) -> None:
    archive = tmp_path / "bad.zip"
    with ZipFile(archive, "w") as z:
        z.writestr("../../unsafe", "not a source")
        z.writestr("wcvp_names.csv", "wrong|schema\n1|2\n")
    with pytest.raises(ValueError, match="checksum"):
        install_archive(archive, tmp_path / "index.sqlite", "2026-10-09T00:00:00Z", version)
    with ZipFile(archive) as z, pytest.raises(ValueError, match="schema"):
        list(csv_rows(z, "wcvp_names.csv", NAMES_FIELDS))
    with ZipFile(archive, "w") as z:
        z.writestr("wcvp_names.csv", "|".join(NAMES_FIELDS) + "\n1|2\n")
    with ZipFile(archive) as z, pytest.raises(ValueError, match="Malformed"):
        list(csv_rows(z, "wcvp_names.csv", NAMES_FIELDS))
    assert not (tmp_path / "index.sqlite").exists()


def test_taxon_status_rank_and_exact_accepted_id_required() -> None:
    for status, rank, accepted in [
        ("Synonym", "Species", "1"),
        ("Accepted", "Genus", "1"),
        ("Accepted", "Species", "2"),
        ("Unplaced", "Species", ""),
    ]:
        assert not Taxon(
            external_id="1",
            name="Name",
            authorship="Author",
            rank=rank,
            status=status,
            accepted_id=accepted,
            powo_id="",
            reviewed="",
        ).eligible
    with pytest.raises(ValidationError):
        ApplyWrite(selected_place_ids=[])


@pytest.mark.parametrize(
    "failure", ["timeout", "oversize", "redirect", "content_type", "checksum", "elapsed"]
)
def test_fixed_download_failure_preserves_previous_index(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    from florabase.native_range_enrichment import snapshot

    destination = tmp_path / "index.sqlite"
    destination.write_bytes(b"previous usable index")
    original_client = httpx.Client

    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == RELEASES[DEFAULT_VERSION].archive_url
        if failure == "timeout":
            raise httpx.ReadTimeout("source unavailable", request=request)
        if failure == "redirect":
            return httpx.Response(302, headers={"location": "https://example.invalid/unreviewed"})
        if failure == "content_type":
            return httpx.Response(200, headers={"content-type": "text/html"}, content=b"error")
        return httpx.Response(
            200, headers={"content-type": "application/zip"}, content=b"invalid zip"
        )

    def client(*, timeout: httpx.Timeout, follow_redirects: bool) -> httpx.Client:
        assert follow_redirects is False
        assert timeout.connect == 10
        assert timeout.read == 60
        return original_client(
            transport=httpx.MockTransport(handler),
            timeout=timeout,
            follow_redirects=follow_redirects,
        )

    monkeypatch.setattr(httpx, "Client", client)
    if failure == "oversize":
        monkeypatch.setattr(snapshot, "MAX_ARCHIVE_BYTES", 1)
    if failure == "elapsed":
        times = iter([0.0, 1801.0])
        monkeypatch.setattr(time, "monotonic", lambda: next(times))
    with pytest.raises((httpx.HTTPError, ValueError)):
        snapshot.download(destination)
    assert destination.read_bytes() == b"previous usable index"


def test_source_rejects_distribution_above_review_bound(tmp_path: Path) -> None:
    path = tmp_path / "source.sqlite"
    build_index(
        path,
        [name()],
        [distribution(identifier=str(i)) for i in range(501)],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T00:00:00Z"),
    )
    with pytest.raises(SourceUnavailableError, match="review limit"):
        WcvpSource(path).distribution("100")


def test_csv_invalid_utf8_and_source_timestamp_fail_closed(tmp_path: Path) -> None:
    archive = tmp_path / "bad.zip"
    with ZipFile(archive, "w") as z:
        z.writestr("wcvp_names.csv", b"\xff")
    with ZipFile(archive) as z, pytest.raises(UnicodeDecodeError):
        list(csv_rows(z, "wcvp_names.csv", NAMES_FIELDS))
    with pytest.raises(ValidationError):
        SourceMetadata(retrieved_at="2026-10-09T00:00:00")


@pytest.mark.parametrize("version", ["15", "16"])
def test_reviewed_versions_are_explicit_and_indices_cannot_be_relabelled(
    tmp_path: Path, version: str
) -> None:
    from typing import cast

    from florabase.native_range_enrichment.source import RELEASES, WcvpVersion

    chosen = cast(WcvpVersion, version)
    metadata = SourceMetadata.for_release(chosen, "2026-10-28T20:31:34Z")
    path = tmp_path / "versioned.sqlite"
    build_index(path, [name()], [distribution()], metadata)
    selected = WcvpSource(path, chosen)
    assert selected.metadata() == metadata
    assert selected.search("Fixture")[0].eligible
    assert selected.distribution("100")[0]["area_code_l3"] == "BOL"
    assert metadata.reviewed_release() == RELEASES[version]
    other: WcvpVersion = "16" if version == "15" else "15"
    before = path.read_bytes()
    with pytest.raises(SourceUnavailableError):
        WcvpSource(path, other).metadata()
    with pytest.raises(ValueError, match="overwrite"):
        build_index(path, [name()], [], SourceMetadata.for_release(other, "2026-10-28T00:00:00Z"))
    assert path.read_bytes() == before
    forged = metadata.model_copy(update={"citation": "unapproved"})
    with pytest.raises(ValueError, match="metadata"):
        build_index(path, [name()], [], forged)
    with pytest.raises(ValueError, match="Unreviewed"):
        selected.metadata().model_copy(update={"version": "17"}).reviewed_release()


def test_simultaneous_provisioning_never_replaces_another_release(tmp_path: Path) -> None:
    from concurrent.futures import ThreadPoolExecutor
    from typing import cast

    from florabase.native_range_enrichment.source import WcvpVersion

    path = tmp_path / "shared.sqlite"

    def provision(version: str) -> str:
        try:
            build_index(
                path,
                [name()],
                [],
                SourceMetadata.for_release(cast(WcvpVersion, version), "2026-10-28T00:00:00Z"),
            )
            return version
        except ValueError:
            return "refused"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(provision, ["15", "16"]))
    assert results.count("refused") == 1
    winner = next(v for v in results if v != "refused")
    assert WcvpSource(path, cast(WcvpVersion, winner)).metadata().version == winner
    assert not list(tmp_path.glob("wcvp-*.sqlite"))


def test_snapshot_cli_defaults_to_v16_and_supports_explicit_v15(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import sys

    from florabase.native_range_enrichment import snapshot

    seen: list[tuple[Path, WcvpVersion, float]] = []

    def fake_download(destination: Path, version: WcvpVersion, *, max_seconds: float) -> None:
        seen.append((destination, version, max_seconds))

    monkeypatch.setattr(snapshot, "download", fake_download)
    target = tmp_path / "index.sqlite"
    monkeypatch.setattr(sys, "argv", ["snapshot", str(target)])
    snapshot.main()
    monkeypatch.setattr(sys, "argv", ["snapshot", str(target), "--version", "15"])
    snapshot.main()
    # The DEV CLI keeps its historical 240 s download bound.
    assert seen == [(target, "16", 240), (target, "15", 240)]


def test_historical_v15_metadata_defaults_remain_valid() -> None:
    legacy = SourceMetadata(retrieved_at="2026-10-09T00:00:00Z")
    assert legacy.version == "15"
    assert legacy.reviewed_release() == RELEASES["15"]
