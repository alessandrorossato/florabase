"""IMPORT-003 unit tests: additive CSV contract, new columns, common_names, wfo_id, wizard."""

from __future__ import annotations

import csv
import io
from datetime import UTC, datetime
from typing import Any, cast
from uuid import uuid7

import pytest
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.import_export import service
from florabase.import_export.service import (
    IMPORT_COLUMNS,
    CsvFormatError,
    parse_common_names_cell,
    parse_csv,
)
from florabase.import_wizard.mapping import SheetImportField, suggest_mapping
from florabase.import_wizard.sheet import ParsedColumn
from florabase.suppliers.model import Supplier
from florabase.taxonomy.source import (
    CODE,
    ROOT,
    SourcePreparingError,
    WfoMetadata,
    WfoSource,
    WfoTaxon,
)


class _FakeResult:
    def __init__(self, items: list[Any]) -> None:
        self._items = items

    def __iter__(self) -> Any:
        return iter(self._items)


class _EmptyDb:
    def __init__(self, *items: Any) -> None:
        self._items = list(items)

    def scalars(self, statement: Any) -> _FakeResult:
        text = str(statement)
        if "FROM botanical_identities" in text:
            return _FakeResult([i for i in self._items if isinstance(i, BotanicalIdentity)])
        if "FROM suppliers" in text:
            return _FakeResult([i for i in self._items if isinstance(i, Supplier)])
        return _FakeResult([])


def _csv_bytes(headers: list[str], rows: list[list[str]]) -> bytes:
    buf = io.StringIO(newline="")
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(headers)
    writer.writerows(rows)
    return buf.getvalue().encode("utf-8")


def _session(db: _EmptyDb) -> Session:
    return cast(Session, db)


class _PreparingWfoSource:
    def metadata(self) -> WfoMetadata:
        raise SourcePreparingError("WFO reference is still preparing")

    def hierarchy(self, taxon_ids: list[str]) -> dict[str, WfoTaxon]:
        raise SourcePreparingError("WFO reference is still preparing")


class _StubWfoSource:
    def __init__(self, taxa: dict[str, WfoTaxon]) -> None:
        self._taxa = taxa

    def metadata(self) -> WfoMetadata:
        return WfoMetadata(
            checksum="a" * 64,
            retrieved_at="2026-12-08T00:00:00Z",
        )

    def hierarchy(self, taxon_ids: list[str]) -> dict[str, WfoTaxon]:
        return dict(self._taxa)


def test_missing_optional_columns_allowed_and_unknown_rejected() -> None:
    # Only required column scientific_name is present; all optional columns default to "".
    minimal = _csv_bytes(["scientific_name"], [["Phaseolus vulgaris"]])
    rows = parse_csv(minimal, "botanical-identities")
    assert len(rows) == 1
    assert rows[0][1]["scientific_name"] == "Phaseolus vulgaris"
    assert rows[0][1]["common_names"] == ""
    assert rows[0][1]["wfo_id"] == ""
    assert rows[0][1]["trade_name"] == ""

    # Missing required column is rejected.
    with pytest.raises(CsvFormatError, match="missing scientific_name"):
        parse_csv(_csv_bytes(["common_name"], [["Bean"]]), "botanical-identities")

    # Unknown column is still rejected.
    with pytest.raises(CsvFormatError, match="unknown bogus_col"):
        parse_csv(
            _csv_bytes(["scientific_name", "bogus_col"], [["Phaseolus vulgaris", "x"]]),
            "botanical-identities",
        )

    # Locations still requires name and usage_scopes (R3).
    with pytest.raises(CsvFormatError, match="missing usage_scopes"):
        parse_csv(_csv_bytes(["name"], [["Greenhouse"]]), "locations")

    # Orders requires supplier_ref (D3).
    with pytest.raises(CsvFormatError, match="missing supplier_ref"):
        parse_csv(_csv_bytes(["order_reference"], [["ORD-1"]]), "orders")


def test_pre_import_003_templates_parse_unchanged() -> None:
    legacy_headers = {
        "botanical-identities": ["scientific_name", "cultivar_name", "common_name"],
        "suppliers": ["name", "kind", "website", "email", "phone", "notes"],
        "locations": ["import_key", "name", "parent_ref", "usage_scopes"],
        "seed-lots": [
            "identity_ref",
            "label",
            "source_kind",
            "source_detail",
            "producer_plant_ref",
            "producer_plant_group_ref",
            "supplier_ref",
            "geographic_place_ref",
            "provenance_site_ref",
            "acquisition_date",
            "harvest_date",
            "quantity_kind",
            "quantity_value",
            "quantity_unit",
            "quantity_certainty",
            "expected_viability_until",
            "location_ref",
            "lifecycle",
            "notes",
        ],
        "plants": [
            "identity_ref",
            "label",
            "direct_origin_kind",
            "direct_origin_detail",
            "supplier_ref",
            "geographic_place_ref",
            "provenance_site_ref",
            "collection_entry_date",
            "location_ref",
            "lifecycle",
            "notes",
        ],
        "plant-groups": [
            "identity_ref",
            "label",
            "direct_origin_kind",
            "direct_origin_detail",
            "supplier_ref",
            "geographic_place_ref",
            "provenance_site_ref",
            "collection_entry_date",
            "location_ref",
            "quantity_value",
            "quantity_certainty",
            "lifecycle",
            "notes",
        ],
    }
    sample_row = {
        "botanical-identities": ["Phaseolus vulgaris", "Borlotto", "Bean"],
        "suppliers": ["Seed Co", "seller", "", "", "", ""],
        "locations": ["", "Shelf 1", "", "seed_lots"],
        "seed-lots": ["Phaseolus vulgaris"] + [""] * 18,
        "plants": ["Phaseolus vulgaris"] + [""] * 10,
        "plant-groups": ["Phaseolus vulgaris"] + [""] * 12,
    }
    for kind, headers in legacy_headers.items():
        parsed = parse_csv(_csv_bytes(headers, [sample_row[kind]]), kind)
        assert len(parsed) == 1
        for col in IMPORT_COLUMNS[kind]:
            assert col in parsed[0][1]


def test_common_names_syntax_parsing() -> None:
    parsed = parse_common_names_cell("it:Fagiolo|en:Bean|Common bean|IT:Fagiolo comune")
    assert parsed == [
        ("it", "Fagiolo"),
        ("en", "Bean"),
        (None, "Common bean"),
        ("it", "Fagiolo comune"),
    ]
    with pytest.raises(ValueError, match="Invalid language tag"):
        parse_common_names_cell("en-US:Bean")
    with pytest.raises(ValueError, match="empty entry"):
        parse_common_names_cell("it:Fagiolo||en:Bean")


def test_wfo_id_warnings_and_matching_r4() -> None:
    data = _csv_bytes(
        ["scientific_name", "wfo_id"],
        [["Phaseolus vulgaris", "wfo-0000192576"]],
    )
    # WFO preparing -> warning, identity still ready.
    rows = service.preview(
        _session(_EmptyDb()),
        "botanical-identities",
        data,
        wfo_source=cast(WfoSource, _PreparingWfoSource()),
    )
    assert rows[0].outcome == "ready"
    assert rows[0].warnings == ["WFO reference not ready, link not created"]
    assert "wfo_link" not in rows[0].extra

    # WFO mismatch -> warning, never silent link.
    root = WfoTaxon(
        source_taxon_id=ROOT,
        scientific_name="Plantae",
        authorship="",
        rank="kingdom",
        taxonomic_status="accepted",
        parent_source_taxon_id=CODE,
        accepted_source_taxon_id=None,
    )
    other = WfoTaxon(
        source_taxon_id="wfo-0000192576",
        scientific_name="Vicia faba",
        authorship="L.",
        rank="species",
        taxonomic_status="accepted",
        parent_source_taxon_id=ROOT,
        accepted_source_taxon_id=None,
    )
    mismatch_rows = service.preview(
        _session(_EmptyDb()),
        "botanical-identities",
        data,
        wfo_source=cast(
            WfoSource, _StubWfoSource({root.source_taxon_id: root, other.source_taxon_id: other})
        ),
    )
    assert mismatch_rows[0].outcome == "ready"
    assert any("does not match" in w for w in mismatch_rows[0].warnings)
    assert "wfo_link" not in mismatch_rows[0].extra

    # WFO match -> wfo_link populated, no warnings.
    matched = WfoTaxon(
        source_taxon_id="wfo-0000192576",
        scientific_name="Phaseolus vulgaris",
        authorship="L.",
        rank="species",
        taxonomic_status="accepted",
        parent_source_taxon_id=ROOT,
        accepted_source_taxon_id=None,
    )
    ok_rows = service.preview(
        _session(_EmptyDb()),
        "botanical-identities",
        data,
        wfo_source=cast(
            WfoSource,
            _StubWfoSource({root.source_taxon_id: root, matched.source_taxon_id: matched}),
        ),
    )
    assert ok_rows[0].outcome == "ready"
    assert ok_rows[0].warnings == []
    assert ok_rows[0].extra["wfo_link"] == ("wfo-0000192576", "a" * 64)


def test_acquisition_on_derived_record_is_rejected_r6() -> None:
    identity = BotanicalIdentity(
        id=uuid7(),
        scientific_name="Phaseolus vulgaris",
        cultivar_name=None,
        common_name=None,
        created_at=datetime.now(UTC),
        updated_at=datetime.now(UTC),
    )
    seed_csv = _csv_bytes(
        ["identity_ref", "source_kind", "accession_number"],
        [["Phaseolus vulgaris", "collection_produced", "2024-001"]],
    )
    seed_rows = service.preview(_session(_EmptyDb(identity)), "seed-lots", seed_csv)
    assert seed_rows[0].outcome == "conflict"
    assert any("comes from another record" in m for m in seed_rows[0].messages)

    plant_csv = _csv_bytes(
        ["identity_ref", "direct_origin_kind", "accession_number"],
        [["Phaseolus vulgaris", "collection_produced", "2024-002"]],
    )
    plant_rows = service.preview(_session(_EmptyDb(identity)), "plants", plant_csv)
    assert plant_rows[0].outcome == "conflict"
    assert any("comes from another record" in m for m in plant_rows[0].messages)


def test_wizard_header_synonyms_en_it_for_new_fields() -> None:
    headers = [
        "Specie",
        "Numero accessione",
        "Tipo provenienza",
        "Data ricezione",
        "Raccoglitore",
        "Numero raccoglitore",
        "Permesso",
        "Nome commerciale",
        "Nomi comuni",
    ]
    cols = [
        ParsedColumn(index=i, key=f"c{i}", header=h, raw_header=h) for i, h in enumerate(headers)
    ]
    suggested = suggest_mapping(cols, "plants")
    assert suggested == {
        "c0": SheetImportField.SCIENTIFIC_NAME,
        "c1": SheetImportField.ACCESSION_NUMBER,
        "c2": SheetImportField.PROVENANCE_TYPE,
        "c3": SheetImportField.RECEIVED_ON,
        "c4": SheetImportField.COLLECTOR,
        "c5": SheetImportField.COLLECTOR_NUMBER,
        "c6": SheetImportField.PERMIT_REFERENCE,
        "c7": SheetImportField.TRADE_NAME,
        "c8": SheetImportField.COMMON_NAMES,
    }


def test_provenance_sites_orders_and_helper_unit_coverage() -> None:
    from florabase.botanical_identities.model import BotanicalIdentityCommonName
    from florabase.import_export.service import (
        _format_common_names_cell,
        export_csv,
        parse_synonyms_cell,
    )

    now = datetime.now(UTC)
    ident_id = uuid7()
    rows_cn = [
        BotanicalIdentityCommonName(
            id=uuid7(),
            botanical_identity_id=ident_id,
            name="Fagiolo",
            language="it",
            is_preferred=True,
            source="operator",
            created_at=now,
        ),
        BotanicalIdentityCommonName(
            id=uuid7(),
            botanical_identity_id=ident_id,
            name="Common bean",
            language=None,
            is_preferred=True,
            source="operator",
            created_at=now,
        ),
    ]
    assert _format_common_names_cell(rows_cn) == "it:Fagiolo|Common bean"
    assert parse_synonyms_cell("") == []
    assert parse_synonyms_cell("Lycopersicon esculentum | Solanum pomiferum") == [
        "Lycopersicon esculentum",
        "Solanum pomiferum",
    ]
    with pytest.raises(ValueError, match="empty entry"):
        parse_synonyms_cell("Lycopersicon esculentum||Solanum pomiferum")

    # seed-lots preview with valid acquisition fields + duplicate/invalid acquisition fields
    identity = BotanicalIdentity(
        id=ident_id,
        scientific_name="Phaseolus vulgaris",
        cultivar_name=None,
        common_name=None,
        created_at=now,
        updated_at=now,
    )
    seed_csv = _csv_bytes(
        [
            "identity_ref",
            "accession_number",
            "provenance_type",
            "received_on",
            "collector",
            "collector_number",
            "permit_reference",
        ],
        [
            [
                "Phaseolus vulgaris",
                "2024-001",
                "W",
                "2024-05-01",
                "A. Rossato",
                "AR-42",
                "IT-2024-9",
            ],
            [
                "Phaseolus vulgaris",
                "2024-002",
                "not_a_type",
                "not-a-date",
                "",
                "",
                "",
            ],
        ],
    )
    seed_rows = service.preview(_session(_EmptyDb(identity)), "seed-lots", seed_csv)
    assert seed_rows[0].outcome == "ready"
    assert seed_rows[0].extra["accession_number"] == "2024-001"
    assert seed_rows[1].outcome == "invalid"

    # provenance-sites preview: valid + invalid coordinate accuracy
    site_csv = _csv_bytes(
        ["name", "latitude", "longitude", "coordinate_accuracy_m", "notes"],
        [
            ["Monte Baldo", "45.73", "10.84", "50", "Alpine ridge"],
            ["Bad site", "not-a-lat", "10.84", "-5", ""],
        ],
    )
    site_rows = service.preview(_session(_EmptyDb()), "provenance-sites", site_csv)
    assert site_rows[0].outcome == "ready"
    assert site_rows[1].outcome == "invalid"

    # orders preview: missing supplier_ref -> invalid; unknown supplier -> invalid
    order_csv = _csv_bytes(
        ["supplier_ref", "ordered_on", "order_reference", "total_price", "currency"],
        [
            ["", "2024-03-01", "ORD-1", "12.50", "EUR"],
            ["Missing Seed Co", "2024-03-01", "ORD-2", "bad-price", "EUR"],
        ],
    )
    order_rows = service.preview(_session(_EmptyDb()), "orders", order_csv)
    assert order_rows[0].outcome == "unresolved_reference"
    assert order_rows[1].outcome == "invalid"

    # export_csv emits header rows for all 8 kinds on empty DB
    empty_db = _session(_EmptyDb())
    for kind in IMPORT_COLUMNS:
        out = export_csv(empty_db, kind)
        assert ",".join(IMPORT_COLUMNS[kind]) in out.splitlines()[0]

    # export_csv with populated botanical identity, supplier, provenance site, and order
    from florabase.orders.model import Order
    from florabase.provenance_sites.model import ProvenanceSite
    from florabase.suppliers.model import Supplier

    supplier = Supplier(
        id=uuid7(),
        name="Seed Co",
        kind="seller",
        created_at=now,
        updated_at=now,
    )
    site = ProvenanceSite(
        id=uuid7(),
        name="Monte Baldo",
        latitude=45.73,
        longitude=10.84,
        coordinate_accuracy_m=50,
        notes="Alpine",
        created_at=now,
        updated_at=now,
    )
    order = Order(
        id=uuid7(),
        supplier_id=supplier.id,
        order_reference="ORD-1",
        notes="Spring",
        created_at=now,
        updated_at=now,
    )

    class _PopulatedDb(_EmptyDb):
        def scalars(self, stmt: Any) -> _FakeResult:
            text = str(stmt)
            if "FROM botanical_identity_common_names" in text:
                return _FakeResult(list(rows_cn))
            if "FROM botanical_identities" in text:
                return _FakeResult([identity])
            if "FROM suppliers" in text:
                return _FakeResult([supplier])
            if "FROM provenance_sites" in text:
                return _FakeResult([site])
            if "FROM orders" in text:
                return _FakeResult([order])
            return _FakeResult([])

    pop_db = _session(_PopulatedDb(identity))
    assert "it:Fagiolo|Common bean" in export_csv(pop_db, "botanical-identities")
    assert "Seed Co" in export_csv(pop_db, "suppliers")
    assert "Monte Baldo" in export_csv(pop_db, "provenance-sites")
    assert "ORD-1" in export_csv(pop_db, "orders")


def test_seed_lot_order_ref_resolution_and_ambiguity() -> None:
    from decimal import Decimal

    from florabase.orders.model import Order
    from florabase.suppliers.model import Supplier

    now = datetime.now(UTC)
    identity = BotanicalIdentity(
        id=uuid7(),
        scientific_name="Phaseolus vulgaris",
        cultivar_name=None,
        common_name=None,
        created_at=now,
        updated_at=now,
    )
    sup1 = Supplier(id=uuid7(), name="Seed A", kind="seller", created_at=now, updated_at=now)
    sup2 = Supplier(id=uuid7(), name="Seed B", kind="seller", created_at=now, updated_at=now)
    o1 = Order(
        id=uuid7(),
        supplier_id=sup1.id,
        order_reference="DUP-ORD",
        ordered_on_year=2024,
        ordered_on_month=3,
        ordered_on_day=1,
        total_price=Decimal("10.00"),
        currency="EUR",
        created_at=now,
        updated_at=now,
    )
    o2 = Order(
        id=uuid7(),
        supplier_id=sup1.id,
        order_reference="DUP-ORD",
        ordered_on_year=2024,
        ordered_on_month=4,
        ordered_on_day=1,
        created_at=now,
        updated_at=now,
    )
    o3 = Order(
        id=uuid7(),
        supplier_id=sup2.id,
        order_reference="UNIQ-ORD",
        created_at=now,
        updated_at=now,
    )

    class _OrderDb(_EmptyDb):
        def scalars(self, stmt: Any) -> _FakeResult:
            text = str(stmt)
            if "FROM botanical_identities" in text:
                return _FakeResult([identity])
            if "FROM suppliers" in text:
                return _FakeResult([sup1, sup2])
            if "FROM orders" in text:
                return _FakeResult([o1, o2, o3])
            return _FakeResult([])

    csv_data = _csv_bytes(
        ["identity_ref", "supplier_ref", "order_ref"],
        [
            ["Phaseolus vulgaris", "Seed B", "UNIQ-ORD"],
            ["Phaseolus vulgaris", "Seed A", str(o1.id)],
            ["Phaseolus vulgaris", "Seed A", str(o3.id)],
            ["Phaseolus vulgaris", "Seed A", str(uuid7())],
            ["Phaseolus vulgaris", "Seed A", "DUP-ORD"],
            ["Phaseolus vulgaris", "Seed A", "NO-SUCH-ORD"],
        ],
    )
    rows = service.preview(_session(_OrderDb(identity)), "seed-lots", csv_data)
    assert rows[0].outcome == "ready"
    assert rows[1].outcome == "ready"
    assert rows[2].outcome == "conflict"
    assert rows[3].outcome == "unresolved_reference"
    assert rows[4].outcome == "ambiguous_reference"
    assert len(rows[4].options) == 2
    assert rows[5].outcome == "unresolved_reference"


def test_n1_wfo_snapshot_change_during_apply_raises_clear_message() -> None:
    from unittest.mock import patch

    from florabase.import_export.service import CsvFormatError
    from florabase.taxonomy.service import TaxonomyConflictError

    root = WfoTaxon(
        source_taxon_id=ROOT,
        scientific_name="Plantae",
        authorship="",
        rank="kingdom",
        taxonomic_status="accepted",
        parent_source_taxon_id=CODE,
        accepted_source_taxon_id=None,
    )
    matched = WfoTaxon(
        source_taxon_id="wfo-0000192576",
        scientific_name="Phaseolus vulgaris",
        authorship="L.",
        rank="species",
        taxonomic_status="accepted",
        parent_source_taxon_id=ROOT,
        accepted_source_taxon_id=None,
    )
    source = cast(
        WfoSource, _StubWfoSource({root.source_taxon_id: root, matched.source_taxon_id: matched})
    )
    csv_data = _csv_bytes(
        ["scientific_name", "wfo_id"],
        [["Phaseolus vulgaris", "wfo-0000192576"]],
    )
    now = datetime.now(UTC)
    created_identity = BotanicalIdentity(
        id=uuid7(),
        scientific_name="Phaseolus vulgaris",
        cultivar_name=None,
        common_name=None,
        created_at=now,
        updated_at=now,
    )

    class _ApplyDb(_EmptyDb):
        def get(self, *_args: Any, **_kwargs: Any) -> None:
            return None

    with (
        patch(
            "florabase.import_export.service.create_botanical_identity",
            return_value=created_identity,
        ),
        patch(
            "florabase.import_export.service.taxonomy_service.confirm",
            side_effect=TaxonomyConflictError("stale"),
        ),
        pytest.raises(
            CsvFormatError,
            match="WFO reference changed since preview, preview again",
        ),
    ):
        service.apply(_session(_ApplyDb()), "botanical-identities", csv_data, wfo_source=source)
