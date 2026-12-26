"""IMPORT-003 PostgreSQL integration tests: acquisitions, provenance sites, orders, round-trips."""

from __future__ import annotations

import csv
import io
from collections.abc import Iterator

import pytest
from sqlalchemy import Connection, select, text
from sqlalchemy.orm import Session

from florabase.acquisitions.model import AccessionSequence, Acquisition
from florabase.application_settings.model import ApplicationSettings
from florabase.auth import model as _auth_model  # noqa: F401
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.service import list_common_names_for_identities
from florabase.geographic_places.service import display_path as place_display_path
from florabase.geographic_places.service import list_geographic_places
from florabase.import_export import service
from florabase.import_export.service import EXPORT_EXTRA_COLUMNS, IMPORT_COLUMNS
from florabase.orders.model import Order
from florabase.provenance_sites.model import ProvenanceSite
from florabase.seed_lots.model import SeedLot
from florabase.suppliers.model import Supplier

pytestmark = pytest.mark.integration


@pytest.fixture
def database_session(database_connection: Connection) -> Iterator[Session]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        yield session


def _csv_bytes(headers: list[str], rows: list[list[str]]) -> bytes:
    buf = io.StringIO(newline="")
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(headers)
    writer.writerows(rows)
    return buf.getvalue().encode("utf-8")


def _strip_uuids_for_reimport(kind: str, exported_csv: str) -> bytes:
    """Convert an exported CSV into an importable CSV using human refs (no UUIDs)."""
    reader = csv.DictReader(io.StringIO(exported_csv))
    assert reader.fieldnames is not None
    rows = list(reader)
    out_cols = list(IMPORT_COLUMNS[kind])
    out = io.StringIO(newline="")
    writer = csv.DictWriter(out, fieldnames=out_cols, lineterminator="\r\n")
    writer.writeheader()
    for row in rows:
        mapped = {col: row.get(col, "") for col in out_cols}
        if kind == "suppliers" and row.get("geographic_place_path"):
            mapped["geographic_place_ref"] = row["geographic_place_path"]
        elif kind == "locations" and row.get("parent_path"):
            mapped["parent_ref"] = row["parent_path"]
        elif kind == "provenance-sites" and row.get("geographic_place_path"):
            mapped["geographic_place_ref"] = row["geographic_place_path"]
        elif kind == "orders" and row.get("supplier_name"):
            mapped["supplier_ref"] = row["supplier_name"]
        elif kind in {"seed-lots", "plants", "plant-groups"}:
            if row.get("identity_label"):
                mapped["identity_ref"] = row["identity_label"]
            if row.get("supplier_name"):
                mapped["supplier_ref"] = row["supplier_name"]
            if row.get("order_reference"):
                mapped["order_ref"] = row["order_reference"]
            if row.get("geographic_place_path"):
                mapped["geographic_place_ref"] = row["geographic_place_path"]
            if row.get("provenance_site_name"):
                mapped["provenance_site_ref"] = row["provenance_site_name"]
            if row.get("location_path"):
                mapped["location_ref"] = row["location_path"]
        writer.writerow(mapped)
    return out.getvalue().encode("utf-8")


def _normalize_export_for_compare(kind: str, exported_csv: str) -> list[dict[str, str]]:
    """Strip UUID-only columns and sort rows canonically so two DB exports can be compared."""
    uuid_cols = {
        "record_ref",
        "parent_ref",
        "identity_ref",
        "supplier_ref",
        "order_ref",
        "geographic_place_ref",
        "provenance_site_ref",
        "location_ref",
        "producer_plant_ref",
        "producer_plant_group_ref",
    }
    reader = csv.DictReader(io.StringIO(exported_csv))
    rows = [{k: v for k, v in row.items() if k not in uuid_cols} for row in reader]
    rows.sort(key=lambda r: tuple(sorted(r.items())))
    return rows


def test_import_acquisitions_never_consumes_sequence_and_ambiguous_order_ref(
    database_session: Session,
) -> None:
    # Configure an accession template to verify explicit accession_number never consumes sequence.
    settings = database_session.get(ApplicationSettings, 1)
    assert settings is not None
    settings.accession_template = "{year}-{seq:04}"
    database_session.flush()

    service.apply(
        database_session,
        "botanical-identities",
        _csv_bytes(
            ["scientific_name", "common_names", "synonyms", "trade_name", "cultivar_group"],
            [
                [
                    "Brassica oleracea",
                    "it:Cavolo|en:Cabbage",
                    "Brassica sylvestris",
                    "Sweet Heart",
                    "Capitata Group",
                ]
            ],
        ),
    )
    # R5: use_existing adds missing common names without removing existing ones.
    use_existing_csv = _csv_bytes(
        ["scientific_name", "common_names"],
        [["Brassica oleracea", "fr:Chou"]],
    )
    first_preview = service.preview(database_session, "botanical-identities", use_existing_csv)
    assert first_preview[0].outcome == "needs_choice"
    service.apply(
        database_session,
        "botanical-identities",
        use_existing_csv,
        {(2, "record"): first_preview[0].options[0]},
    )
    ident = database_session.scalar(
        select(BotanicalIdentity).where(BotanicalIdentity.scientific_name == "Brassica oleracea")
    )
    assert ident is not None
    cnames = list_common_names_for_identities(database_session, [ident.id])[ident.id]
    assert {(c.language, c.name, c.is_preferred) for c in cnames} == {
        ("it", "Cavolo", True),
        ("en", "Cabbage", True),
        ("fr", "Chou", True),
    }

    # Suppliers + two orders with the same order_reference for ambiguity test.
    service.apply(
        database_session,
        "suppliers",
        _csv_bytes(["name", "kind"], [["Seed House", "seller"]]),
    )
    service.apply(
        database_session,
        "orders",
        _csv_bytes(
            ["supplier_ref", "ordered_on", "order_reference", "total_price", "currency"],
            [
                ["Seed House", "2024-02-01", "DUP-ORD", "10.00", "EUR"],
                ["Seed House", "2024-03-01", "DUP-ORD", "20.00", "EUR"],
            ],
        ),
    )

    # Ambiguous order_ref -> decision row; once chosen, creates seed lot + acquisition.
    lot_csv = _csv_bytes(
        [
            "identity_ref",
            "label",
            "source_kind",
            "supplier_ref",
            "order_ref",
            "accession_number",
            "provenance_type",
            "received_on",
            "collector",
            "collector_number",
            "permit_reference",
        ],
        [
            [
                "Brassica oleracea",
                "Lot A",
                "purchased",
                "Seed House",
                "DUP-ORD",
                "2024-0001",
                "W",
                "2024-03-15",
                "A. Rossi",
                "AR-1",
                "PERM-9",
            ]
        ],
    )
    lot_preview = service.preview(database_session, "seed-lots", lot_csv)
    assert lot_preview[0].outcome == "ambiguous_reference"
    assert len(lot_preview[0].options) == 2

    created, existing_cnt, updated = service.apply(
        database_session,
        "seed-lots",
        lot_csv,
        {(2, "order_ref"): lot_preview[0].options[0]},
    )
    assert (created, existing_cnt, updated) == (1, 0, 0)

    # Verify accession sequence was NOT consumed by the explicit accession number.
    assert list(database_session.scalars(select(AccessionSequence))) == []
    acqs = list(database_session.scalars(select(Acquisition)))
    assert len(acqs) == 1
    assert acqs[0].accession_number == "2024-0001"
    assert acqs[0].provenance_type == "W"
    assert acqs[0].collector == "A. Rossi"


def test_round_trip_export_import_export_for_all_kinds(database_session: Session) -> None:
    places = list_geographic_places(database_session)
    country = next(p for p in places if p.name == "Italy")
    italy_path = place_display_path(country, places)
    assert country.id is not None

    # Populate all 8 kinds in documented import order.
    service.apply(
        database_session,
        "botanical-identities",
        _csv_bytes(
            [
                "scientific_name",
                "cultivar_name",
                "authorship",
                "synonyms",
                "common_names",
                "trade_name",
                "cultivar_group",
            ],
            [
                [
                    "Brassica oleracea",
                    "Cuor di bue",
                    "L.",
                    "Brassica sylvestris",
                    "en:Cabbage|it:Cavolo",
                    "Sweet Heart",
                    "Capitata Group",
                ]
            ],
        ),
    )
    service.apply(
        database_session,
        "suppliers",
        _csv_bytes(
            ["name", "kind", "website", "geographic_place_ref", "notes"],
            [["Alpine Seeds", "nursery", "https://example.org", italy_path, "Local nursery"]],
        ),
    )
    service.apply(
        database_session,
        "locations",
        _csv_bytes(
            ["import_key", "name", "parent_ref", "usage_scopes"],
            [
                ["gh", "Greenhouse", "", "plants|seed_lots"],
                ["b1", "Bench 1", "@gh", "plants|seed_lots"],
            ],
        ),
    )
    service.apply(
        database_session,
        "provenance-sites",
        _csv_bytes(
            [
                "name",
                "geographic_place_ref",
                "latitude",
                "longitude",
                "coordinate_accuracy_m",
                "notes",
            ],
            [["Monte Baldo", italy_path, "45.730000", "10.840000", "25.000", "Alpine meadow"]],
        ),
    )
    service.apply(
        database_session,
        "orders",
        _csv_bytes(
            ["supplier_ref", "ordered_on", "order_reference", "total_price", "currency", "notes"],
            [["Alpine Seeds", "2024-04-01", "ORD-42", "15.00", "EUR", "Spring order"]],
        ),
    )
    service.apply(
        database_session,
        "seed-lots",
        _csv_bytes(
            [
                "identity_ref",
                "label",
                "source_kind",
                "supplier_ref",
                "order_ref",
                "geographic_place_ref",
                "provenance_site_ref",
                "location_ref",
                "accession_number",
                "provenance_type",
                "received_on",
                "collector",
            ],
            [
                [
                    "Brassica oleracea|Cuor di bue",
                    "Seed Packet 1",
                    "purchased",
                    "Alpine Seeds",
                    "ORD-42",
                    italy_path,
                    "Monte Baldo",
                    "Greenhouse → Bench 1",
                    "ACC-SL-1",
                    "G",
                    "2024-04-10",
                    "L. Bianchi",
                ]
            ],
        ),
    )
    service.apply(
        database_session,
        "plants",
        _csv_bytes(
            [
                "identity_ref",
                "label",
                "direct_origin_kind",
                "supplier_ref",
                "geographic_place_ref",
                "provenance_site_ref",
                "location_ref",
                "accession_number",
                "provenance_type",
            ],
            [
                [
                    "Brassica oleracea|Cuor di bue",
                    "Plant 1",
                    "purchased",
                    "Alpine Seeds",
                    italy_path,
                    "Monte Baldo",
                    "Greenhouse → Bench 1",
                    "ACC-PL-1",
                    "G",
                ]
            ],
        ),
    )
    service.apply(
        database_session,
        "plant-groups",
        _csv_bytes(
            [
                "identity_ref",
                "label",
                "direct_origin_kind",
                "supplier_ref",
                "location_ref",
                "quantity_value",
                "quantity_certainty",
                "accession_number",
                "provenance_type",
            ],
            [
                [
                    "Brassica oleracea|Cuor di bue",
                    "Group 1",
                    "purchased",
                    "Alpine Seeds",
                    "Greenhouse → Bench 1",
                    "4",
                    "exact",
                    "ACC-PG-1",
                    "G",
                ]
            ],
        ),
    )

    kinds = [
        "botanical-identities",
        "suppliers",
        "locations",
        "provenance-sites",
        "orders",
        "seed-lots",
        "plants",
        "plant-groups",
    ]
    first_exports = {kind: service.export_csv(database_session, kind) for kind in kinds}
    assert all(kind in EXPORT_EXTRA_COLUMNS for kind in kinds)

    # Clear all imported domain tables (keep geographic_places since places are not a CSV kind).
    for table in (
        "identifications",
        "seed_lots",
        "plants",
        "plant_groups",
        "acquisitions",
        "orders",
        "provenance_sites",
        "locations",
        "suppliers",
        "botanical_identity_common_names",
        "botanical_identity_names",
        "botanical_identities",
    ):
        database_session.execute(text(f"DELETE FROM {table}"))
    database_session.flush()

    # Re-import in documented order (for locations, root first then child via parent_path!).
    for kind in kinds:
        reimport_bytes = _strip_uuids_for_reimport(kind, first_exports[kind])
        if kind == "locations":
            # Sort roots before children so parent_path resolves cleanly.
            parsed = list(csv.DictReader(io.StringIO(reimport_bytes.decode("utf-8"))))
            parsed.sort(key=lambda r: r["parent_ref"].count("→") + (1 if r["parent_ref"] else 0))
            for loc_row in parsed:
                single = _csv_bytes(
                    list(IMPORT_COLUMNS["locations"]),
                    [[loc_row[c] for c in IMPORT_COLUMNS["locations"]]],
                )
                service.apply(database_session, "locations", single)
        else:
            service.apply(database_session, kind, reimport_bytes)

    second_exports = {kind: service.export_csv(database_session, kind) for kind in kinds}

    for kind in kinds:
        assert _normalize_export_for_compare(
            kind, second_exports[kind]
        ) == _normalize_export_for_compare(kind, first_exports[kind]), (
            f"Round-trip mismatch for {kind}"
        )

    assert database_session.scalar(select(ProvenanceSite.name)) == "Monte Baldo"
    assert database_session.scalar(select(Order.order_reference)) == "ORD-42"
    assert database_session.scalar(select(SeedLot.label)) == "Seed Packet 1"
    assert database_session.scalar(select(Supplier.name)) == "Alpine Seeds"


def _protected_csv_bytes(headers: list[str], rows: list[list[str]]) -> bytes:
    """Encode literal DB values into a CSV using safe_cell on text/label-ref columns."""
    protected_rows = [
        [
            service.safe_cell(val, text_field=col in service.IMPORT_TEXT_COLUMNS)
            for col, val in zip(headers, row, strict=True)
        ]
        for row in rows
    ]
    return _csv_bytes(headers, protected_rows)


def test_round_trip_preserves_formula_protected_and_tricky_text_for_all_kinds(
    database_session: Session,
) -> None:
    places = list_geographic_places(database_session)
    country = next(p for p in places if p.name == "Italy")
    italy_path = place_display_path(country, places)

    service.apply(
        database_session,
        "botanical-identities",
        _protected_csv_bytes(
            [
                "scientific_name",
                "cultivar_name",
                "authorship",
                "synonyms",
                "common_names",
                "trade_name",
                "cultivar_group",
            ],
            [
                [
                    "=Hybridus",
                    "+Red",
                    "=1+1",
                    "+Syn1|'=Syn2",
                    "+39 Bean|en:'Borlotto'|it:Fagiolò",
                    "@x",
                    "''+1",
                ],
                [
                    "Phaseolus vulgaris",
                    "'=x",
                    "",
                    "",
                    "-",
                    "'Borlotto'",
                    '"Quoted", comma',
                ],
                [
                    "  +Spaced",
                    "",
                    "",
                    "",
                    "  =1+1",
                    "",
                    "",
                ],
            ],
        ),
    )
    service.apply(
        database_session,
        "suppliers",
        _protected_csv_bytes(
            ["name", "kind", "website", "email", "phone", "geographic_place_ref", "notes"],
            [
                [
                    "+39 Cercatoridisemì",
                    "nursery",
                    "https://example.org/?a=1&b=2",
                    "seeds" + "@example.org",
                    "+39 055 123 4567",
                    italy_path,
                    "- line 1\n  indented =line 2\n'Borlotto', \"quoted\"",
                ],
                [
                    "'=x",
                    "exchange",
                    "",
                    "",
                    "''+1",
                    "",
                    "@x",
                ],
            ],
        ),
    )
    service.apply(
        database_session,
        "locations",
        _protected_csv_bytes(
            ["import_key", "name", "parent_ref", "usage_scopes"],
            [
                [
                    "root",
                    "+Greenhouse",
                    "",
                    "plants|seed_lots|harvest_inventory|vegetative_lots|propagation_attempts",
                ],
                ["child", "'=Bench, 1", "@root", "plants|seed_lots"],
            ],
        ),
    )
    service.apply(
        database_session,
        "provenance-sites",
        _protected_csv_bytes(
            [
                "name",
                "geographic_place_ref",
                "latitude",
                "longitude",
                "coordinate_accuracy_m",
                "notes",
            ],
            [
                [
                    "-Monte Baldo",
                    italy_path,
                    "-45.730000",
                    "-10.840000",
                    "25.000",
                    "'=x\n''+1\n'Borlotto'",
                ]
            ],
        ),
    )
    service.apply(
        database_session,
        "orders",
        _protected_csv_bytes(
            [
                "supplier_ref",
                "ordered_on",
                "order_reference",
                "total_price",
                "shipping_cost",
                "currency",
                "notes",
            ],
            [
                [
                    "+39 Cercatoridisemì",
                    "2024-04",
                    "=ORD-42",
                    "18.50",
                    "4.50",
                    "EUR",
                    '=1+1\n"quoted", comma',
                ],
                ["'=x", "", "-", "", "", "", "@x"],
            ],
        ),
    )
    service.apply(
        database_session,
        "seed-lots",
        _protected_csv_bytes(
            [
                "identity_ref",
                "label",
                "source_kind",
                "source_detail",
                "supplier_ref",
                "order_ref",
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
                "accession_number",
                "provenance_type",
                "received_on",
                "collector",
                "collector_number",
                "permit_reference",
            ],
            [
                [
                    "=Hybridus|+Red",
                    "'=x",
                    "purchased",
                    "",
                    "+39 Cercatoridisemì",
                    "=ORD-42",
                    italy_path,
                    "-Monte Baldo",
                    "2024-05",
                    "2024-04-12",
                    "weight",
                    "1.25",
                    "g",
                    "approximate",
                    "2027",
                    "+Greenhouse → '=Bench, 1",
                    "active",
                    "''+1\n  leading spaces\n'Borlotto'",
                    "+ACC-1",
                    "W",
                    "2024-05-01",
                    "@x",
                    "-",
                    "=1+1",
                ],
                [
                    "Phaseolus vulgaris|'=x",
                    "-",
                    "other",
                    "'=x",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "unknown",
                    "",
                    "",
                    "active",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                ],
            ],
        ),
    )
    service.apply(
        database_session,
        "plants",
        _protected_csv_bytes(
            [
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
                "accession_number",
                "provenance_type",
                "received_on",
                "collector",
                "collector_number",
                "permit_reference",
            ],
            [
                [
                    "=Hybridus|+Red",
                    "@x",
                    "other",
                    '+39 detail, "quoted"',
                    "+39 Cercatoridisemì",
                    italy_path,
                    "-Monte Baldo",
                    "2024",
                    "+Greenhouse → '=Bench, 1",
                    "active",
                    "=1+1\n'Borlotto'",
                    "'=ACC-P1",
                    "G",
                    "2024-05-02",
                    "''+1",
                    "-",
                    "Cercatoridisemì",
                ]
            ],
        ),
    )
    service.apply(
        database_session,
        "plant-groups",
        _protected_csv_bytes(
            [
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
                "accession_number",
                "provenance_type",
                "received_on",
                "collector",
                "collector_number",
                "permit_reference",
            ],
            [
                [
                    "Phaseolus vulgaris|'=x",
                    "''+1",
                    "other",
                    "=1+1",
                    "'=x",
                    italy_path,
                    "-Monte Baldo",
                    "2024-05",
                    "+Greenhouse → '=Bench, 1",
                    "8",
                    "exact",
                    "active",
                    '- line 1\n  line 2, "quoted"',
                    "-ACC-PG1",
                    "Z",
                    "2024-05-03",
                    "'Borlotto'",
                    "@x",
                    "+39-PERMIT",
                ]
            ],
        ),
    )

    kinds = [
        "botanical-identities",
        "suppliers",
        "locations",
        "provenance-sites",
        "orders",
        "seed-lots",
        "plants",
        "plant-groups",
    ]
    first_exports = {kind: service.export_csv(database_session, kind) for kind in kinds}

    # Confirm export actually protected formula-like and apostrophe-guarded text, and not numbers.
    sup_exported = list(csv.DictReader(io.StringIO(first_exports["suppliers"])))
    by_sup = {row["name"]: row for row in sup_exported}
    assert "'+39 Cercatoridisemì" in by_sup
    assert by_sup["'+39 Cercatoridisemì"]["phone"] == "'+39 055 123 4567"
    assert "''=x" in by_sup
    assert by_sup["''=x"]["phone"] == "'''+1"
    site_exported = list(csv.DictReader(io.StringIO(first_exports["provenance-sites"])))
    assert site_exported[0]["name"] == "'-Monte Baldo"
    assert site_exported[0]["latitude"] == "-45.730000"
    assert site_exported[0]["longitude"] == "-10.840000"

    # Clear all imported domain tables to re-import into an empty collection.
    for table in (
        "identifications",
        "seed_lots",
        "plants",
        "plant_groups",
        "acquisitions",
        "orders",
        "provenance_sites",
        "locations",
        "suppliers",
        "botanical_identity_common_names",
        "botanical_identity_names",
        "botanical_identities",
    ):
        database_session.execute(text(f"DELETE FROM {table}"))
    database_session.flush()

    for kind in kinds:
        reimport_bytes = _strip_uuids_for_reimport(kind, first_exports[kind])
        if kind == "locations":
            parsed = list(csv.DictReader(io.StringIO(reimport_bytes.decode("utf-8"))))
            parsed.sort(key=lambda r: r["parent_ref"].count("→") + (1 if r["parent_ref"] else 0))
            for loc_row in parsed:
                single = _csv_bytes(
                    list(IMPORT_COLUMNS["locations"]),
                    [[loc_row[c] for c in IMPORT_COLUMNS["locations"]]],
                )
                service.apply(database_session, "locations", single)
        else:
            service.apply(database_session, kind, reimport_bytes)

    second_exports = {kind: service.export_csv(database_session, kind) for kind in kinds}

    for kind in kinds:
        assert _normalize_export_for_compare(
            kind, second_exports[kind]
        ) == _normalize_export_for_compare(kind, first_exports[kind]), (
            f"Formula-protected round-trip mismatch for {kind}"
        )

    # Confirm the database holds the original unescaped text values after re-import.
    sup = database_session.scalar(select(Supplier).where(Supplier.name == "+39 Cercatoridisemì"))
    assert sup is not None
    assert sup.phone == "+39 055 123 4567"
    assert sup.notes == "- line 1\n  indented =line 2\n'Borlotto', \"quoted\""
    sup2 = database_session.scalar(select(Supplier).where(Supplier.name == "'=x"))
    assert sup2 is not None
    assert sup2.phone == "''+1"
    lot = database_session.scalar(select(SeedLot).where(SeedLot.label == "'=x"))
    assert lot is not None
    assert lot.notes == "''+1\n  leading spaces\n'Borlotto'"
    order = database_session.scalar(select(Order).where(Order.order_reference == "=ORD-42"))
    assert order is not None
    assert str(order.shipping_cost) == "4.50"
