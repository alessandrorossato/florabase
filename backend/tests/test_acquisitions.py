"""ACQUISITION-001 unit contracts: template, schemas, the primary edge list and route shapes."""

import re

import pytest
from pydantic import ValidationError

from florabase.acquisitions import service
from florabase.acquisitions.api import router as acquisitions_router
from florabase.acquisitions.model import TEMPLATE_PATTERN, derived_record_check
from florabase.acquisitions.schemas import AcquisitionCreate, ReceivedOn
from florabase.application_settings.schemas import ApplicationSettingsValue
from florabase.cuttings.schemas import VegetativeLotCreate
from florabase.lineage.service import _CHILD_EDGES
from florabase.plants.schemas import PlantCreate, PlantUpdate
from florabase.seed_lots.schemas import SeedLotCreate


@pytest.mark.parametrize(
    ("template", "year", "seq", "expected"),
    [
        ("{year}-{seq:04}", 2026, 7, "2026-0007"),
        ("{year}-{seq:04}", 2027, 12345, "2027-12345"),
        ("ACC{seq}", 2026, 3, "ACC3"),
        ("{seq:02}/{year}", 2026, 1, "01/2026"),
    ],
)
def test_format_accession(template: str, year: int, seq: int, expected: str) -> None:
    assert service.format_accession(template, year=year, seq=seq) == expected


@pytest.mark.parametrize(
    ("template", "valid"),
    [
        ("{year}-{seq:04}", True),
        ("A{seq}", True),
        ("{seq:09}", True),
        ("{seq}", True),
        ("{seq}{seq}", False),
        ("{year}{seq}{year}", False),
        ("{year}", False),
        ("{seq:4}", False),
        ("{seq:00}", False),
        ("{yr}-{seq}", False),
        ("plain", False),
    ],
)
def test_template_validation_matches_database_pattern(template: str, valid: bool) -> None:
    def accepted() -> bool:
        try:
            ApplicationSettingsValue.model_validate(
                {
                    "public_qr_base_url": None,
                    "default_label_preset": "medium",
                    "media_save_local_copy_default": True,
                    "media_default_attribution": None,
                    "media_default_licence_label": None,
                    "media_default_licence_url": None,
                    "accession_template": template,
                }
            )
        except ValidationError:
            return False
        return True

    database_like = bool(re.match(TEMPLATE_PATTERN, template)) and template.count("{year}") <= 1
    assert accepted() is valid
    assert database_like is valid


def test_settings_without_template_default_to_none_and_blank_is_none() -> None:
    base = {
        "public_qr_base_url": None,
        "default_label_preset": "medium",
        "media_save_local_copy_default": True,
        "media_default_attribution": None,
        "media_default_licence_label": None,
        "media_default_licence_url": None,
    }
    assert ApplicationSettingsValue.model_validate(base).accession_template is None
    blank = ApplicationSettingsValue.model_validate({**base, "accession_template": "  "})
    assert blank.accession_template is None


def test_acquisition_input_normalizes_text_and_validates_dates() -> None:
    created = AcquisitionCreate.model_validate(
        {
            "accession_number": "  2026 -  0001 ",
            "provenance_type": "W",
            "collector": " A.  Rossi ",
            "notes": "  line one\r\nline two  ",
            "received_on": {"precision": "month", "year": 2026, "month": 4},
        }
    )
    assert created.accession_number == "2026 - 0001"
    assert created.collector == "A. Rossi"
    assert created.notes == "line one\nline two"
    assert AcquisitionCreate.model_validate({"collector": "   "}).collector is None
    assert AcquisitionCreate().provenance_type == "U"
    for bad in (
        {"provenance_type": "X"},
        {"collector": "bad\x00value"},
        {"received_on": {"precision": "day", "year": 2026, "month": 2, "day": 30}},
        {"accession_number": "x" * 65},
        {"unknown": 1},
    ):
        with pytest.raises(ValidationError):
            AcquisitionCreate.model_validate(bad)
    with pytest.raises(ValidationError):
        ReceivedOn.model_validate({"precision": "year", "year": 2026, "month": 1})


def test_material_create_payloads_take_one_acquisition_and_updates_take_none() -> None:
    identity = "0190f6b2-0000-7000-8000-000000000001"
    acquisition = "0190f6b2-0000-7000-8000-000000000002"
    for model, extra in (
        (PlantCreate, {}),
        (SeedLotCreate, {}),
        (VegetativeLotCreate, {"material_type": "stem_cutting", "source_kind": "unknown"}),
    ):
        payload = {"botanical_identity_id": identity, **extra}
        assert model.model_validate(payload).acquisition is None
        linked = model.model_validate({**payload, "acquisition_id": acquisition})
        assert str(linked.acquisition_id) == acquisition
        inline = model.model_validate({**payload, "acquisition": {"provenance_type": "W"}})
        assert inline.acquisition is not None
        with pytest.raises(ValidationError):
            model.model_validate(
                {**payload, "acquisition_id": acquisition, "acquisition": {"provenance_type": "W"}}
            )
    with pytest.raises(ValidationError):
        PlantUpdate.model_validate(
            {"botanical_identity_id": identity, "acquisition_id": acquisition}
        )


_EDGE = re.compile(
    r"SELECT '(?P<child>\w+)'(?:::text AS kind)?, (?:\w+\.)?id, "
    r"'(?P<parent>\w+)'(?:::text AS parent_kind)?, (?P<column>[\w.]+)"
    r"(?: AS parent_id)?,\s*(?P<role>NULL|'\w+')"
)


def test_primary_edges_are_the_lineage_edges_without_the_pollen_edge() -> None:
    """Pins the inheritance walk against lineage._CHILD_EDGES (CROSS-001 role column)."""
    lineage_edges = {
        (match["child"], match["column"], match["parent"])
        for match in _EDGE.finditer(_CHILD_EDGES)
        if match["role"] != "'pollen'"
    }
    pollen = [match for match in _EDGE.finditer(_CHILD_EDGES) if match["role"] == "'pollen'"]
    assert len(pollen) == 2
    primary = {(child, column, parent) for child, _, column, parent, _ in service.PRIMARY_EDGES}
    assert primary == lineage_edges
    assert len(service.PRIMARY_EDGES) == len(lineage_edges) == _CHILD_EDGES.count("SELECT") - 2


def test_derived_columns_match_the_database_checks() -> None:
    tables = {
        "plant": "plants",
        "plant_group": "plant_groups",
        "seed_lot": "seed_lots",
        "vegetative_lot": "vegetative_lots",
    }
    for kind, columns in service.DERIVED_COLUMNS.items():
        assert derived_record_check(tables[kind]) == (
            f"acquisition_id IS NULL OR num_nonnulls({', '.join(columns)}) = 0"
        )


def test_resolve_walks_only_primary_edges() -> None:
    sql = service._RESOLVE.text
    assert "crosses" not in sql
    assert "pollen" not in sql
    assert sql.count("UNION ALL") >= len(service.PRIMARY_EDGES) - 1


def test_link_routes_are_explicit_per_kind() -> None:
    paths = {getattr(route, "path", "") for route in acquisitions_router.routes}
    for segment in ("plants", "plant-groups", "seed-lots", "vegetative-lots"):
        assert f"/acquisitions/{{acquisition_id}}/{segment}/{{record_id}}" in paths
    assert "/acquisitions/accession-preview" in paths
    assert not any("{kind}" in path for path in paths)
