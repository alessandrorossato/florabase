"""NAMES-001 PostgreSQL integration tests: R1/R2 cache, D1 bulk assign, WFO, R8 search, D2."""

from __future__ import annotations

from collections.abc import Iterator
from typing import cast

import pytest
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from florabase.auth import model as _auth_model  # noqa: F401
from florabase.botanical_identities.schemas import (
    BotanicalIdentityCommonNameWrite,
    BotanicalIdentityCreate,
    BotanicalIdentityUpdate,
)
from florabase.botanical_identities.service import (
    assign_unlabelled_common_names_language,
    create_botanical_identity,
    list_common_names_for_identities,
    preview_unlabelled_common_names,
    update_botanical_identity,
)
from florabase.explore.service import list_identities as explore_list_identities
from florabase.geographic_places.model import GeographicPlace
from florabase.geographic_places.schemas import GeographicPlaceCreate
from florabase.geographic_places.service import create_geographic_place
from florabase.plants.schemas import PlantCreate
from florabase.plants.service import create_plant
from florabase.search.schemas import SearchKind
from florabase.search.service import SearchFilters
from florabase.search.service import search as search_collection
from florabase.suppliers.schemas import SupplierCreate, SupplierUpdate
from florabase.suppliers.service import (
    create_supplier,
    get_supplier_detail,
    list_suppliers,
    update_supplier,
)
from florabase.taxonomy import service as taxonomy_service
from florabase.taxonomy.schemas import TaxonomyLinkWrite
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource, WfoTaxon

pytestmark = pytest.mark.integration


@pytest.fixture
def database_session(database_connection: Connection) -> Iterator[Session]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        yield session


class _StubWfo:
    def __init__(self, taxon: WfoTaxon) -> None:
        self._root = WfoTaxon(
            source_taxon_id=ROOT,
            scientific_name="Plantae",
            authorship="",
            rank="kingdom",
            taxonomic_status="accepted",
            parent_source_taxon_id=CODE,
            accepted_source_taxon_id=None,
        )
        self._taxon = taxon

    def metadata(self) -> WfoMetadata:
        return WfoMetadata(checksum="b" * 64, retrieved_at="2026-12-08T00:00:00Z")

    def hierarchy(self, taxon_ids: list[str]) -> dict[str, WfoTaxon]:
        return {
            self._root.source_taxon_id: self._root,
            self._taxon.source_taxon_id: self._taxon,
        }


def test_r1_display_cache_and_r2_legacy_write(database_session: Session) -> None:
    identity = create_botanical_identity(
        database_session,
        BotanicalIdentityCreate(
            scientific_name="Phaseolus vulgaris",
            common_names=[
                BotanicalIdentityCommonNameWrite(name="Fagiolo", language="it", is_preferred=True),
                BotanicalIdentityCommonNameWrite(name="Bean", language="en", is_preferred=True),
                BotanicalIdentityCommonNameWrite(
                    name="Unlabelled", language=None, is_preferred=True
                ),
            ],
        ),
    )
    # R1: preferred ordered by (language NULLS LAST, created_at, id): 'en' < 'it' < NULL.
    assert identity.common_name == "Bean"

    # R2: legacy write updates cache-source preferred entry ('en') without deleting others.
    updated = update_botanical_identity(
        database_session,
        identity,
        BotanicalIdentityUpdate(
            scientific_name="Phaseolus vulgaris",
            common_name="Common bean",
        ),
    )
    assert updated.common_name == "Common bean"
    rows = list_common_names_for_identities(database_session, [updated.id])[updated.id]
    assert {(r.language, r.name, r.is_preferred) for r in rows} == {
        ("en", "Common bean", True),
        ("it", "Fagiolo", True),
        (None, "Unlabelled", True),
    }

    # R1 fallback when no preferred rows exist -> first row by (language NULLS LAST, ...).
    updated2 = update_botanical_identity(
        database_session,
        updated,
        BotanicalIdentityUpdate(
            scientific_name="Phaseolus vulgaris",
            common_names=[
                BotanicalIdentityCommonNameWrite(name="Fagiolo", language="it", is_preferred=False),
                BotanicalIdentityCommonNameWrite(
                    name="Fallback", language=None, is_preferred=False
                ),
            ],
        ),
    )
    assert updated2.common_name == "Fagiolo"


def test_d1_bulk_assign_unlabelled_language_handles_duplicates_and_preferred(
    database_session: Session,
) -> None:
    id1 = create_botanical_identity(
        database_session,
        BotanicalIdentityCreate(
            scientific_name="Solanum lycopersicum",
            common_names=[
                BotanicalIdentityCommonNameWrite(name="Pomodoro", language=None, is_preferred=True),
                BotanicalIdentityCommonNameWrite(
                    name="Pomodoro", language="it", is_preferred=False
                ),
            ],
        ),
    )
    id2 = create_botanical_identity(
        database_session,
        BotanicalIdentityCreate(
            scientific_name="Capsicum annuum",
            common_names=[
                BotanicalIdentityCommonNameWrite(name="Peperone", language=None, is_preferred=True),
                BotanicalIdentityCommonNameWrite(
                    name="Peperoncino", language="it", is_preferred=True
                ),
            ],
        ),
    )
    preview = preview_unlabelled_common_names(database_session)
    assert preview.unlabelled_count == 2
    assert preview.affected_identities == 2

    result = assign_unlabelled_common_names_language(database_session, "it")
    assert result.language == "it"
    assert result.updated_count == 1
    assert result.deduplicated_count == 1
    assert result.affected_identities == 2

    after_preview = preview_unlabelled_common_names(database_session)
    assert after_preview.unlabelled_count == 0

    rows_1 = list_common_names_for_identities(database_session, [id1.id])[id1.id]
    assert [(r.language, r.name, r.is_preferred) for r in rows_1] == [("it", "Pomodoro", True)]
    rows_2 = list_common_names_for_identities(database_session, [id2.id])[id2.id]
    assert {(r.language, r.name, r.is_preferred) for r in rows_2} == {
        ("it", "Peperoncino", True),
        ("it", "Peperone", False),
    }


def test_wfo_link_confirm_fills_empty_authorship_without_becoming_stale(
    database_session: Session,
) -> None:
    identity = create_botanical_identity(
        database_session,
        BotanicalIdentityCreate(scientific_name="Phaseolus vulgaris"),
    )
    assert identity.authorship is None
    taxon = WfoTaxon(
        source_taxon_id="wfo-0000192576",
        scientific_name="Phaseolus vulgaris",
        authorship="L.",
        rank="species",
        taxonomic_status="accepted",
        parent_source_taxon_id=ROOT,
        accepted_source_taxon_id=None,
    )
    stub = cast(WfoSource, _StubWfo(taxon))
    link = taxonomy_service.confirm(
        database_session,
        identity.id,
        TaxonomyLinkWrite(
            source_taxon_id="wfo-0000192576",
            checksum="b" * 64,
            expected_version=None,
            identity_updated_at=identity.updated_at,
        ),
        stub,
    )
    database_session.refresh(identity)
    assert identity.authorship == "L."
    assert link.stale is False


def test_r8_search_and_explore_match_new_fields_and_preserve_scientific_ranking(
    database_session: Session,
) -> None:
    exact = create_botanical_identity(
        database_session,
        BotanicalIdentityCreate(scientific_name="Rosa"),
    )
    other = create_botanical_identity(
        database_session,
        BotanicalIdentityCreate(
            scientific_name="Brassica oleracea",
            cultivar_group="Capitata Group",
            cultivar_name="Cuor di bue",
            trade_name="Rosa del Mercato",
            common_names=[
                BotanicalIdentityCommonNameWrite(name="Cabbage", language="en", is_preferred=True),
                BotanicalIdentityCommonNameWrite(
                    name="Cavolo cappuccio", language="it", is_preferred=True
                ),
            ],
        ),
    )
    # Add a plant so Explore projection includes `other`.
    create_plant(database_session, PlantCreate(botanical_identity_id=other.id, label="P1"))

    # Search for "Rosa" matches exact scientific name and trade_name; exact match ranks first.
    hits = search_collection(
        database_session,
        query="Rosa",
        filters=SearchFilters(kinds=(SearchKind.BOTANICAL_IDENTITY,)),
    )
    ids = [item.id for group in hits.groups for item in group.items]
    assert ids[0] == exact.id
    assert other.id in ids

    # Search matches cultivar_group and non-cache common name.
    group_hits = search_collection(
        database_session,
        query="Capitata",
        filters=SearchFilters(kinds=(SearchKind.BOTANICAL_IDENTITY,)),
    )
    assert [item.id for g in group_hits.groups for item in g.items] == [other.id]

    it_hits = search_collection(
        database_session,
        query="Cavolo cappuccio",
        filters=SearchFilters(kinds=(SearchKind.BOTANICAL_IDENTITY,)),
    )
    assert [item.id for g in it_hits.groups for item in g.items] == [other.id]

    # Explore filter also matches trade_name, cultivar_group, and non-cache common names.
    for term in ("Rosa del Mercato", "Capitata Group", "Cavolo cappuccio"):
        page = explore_list_identities(database_session, q=term)
        assert [item.id for item in page.items] == [other.id]


def test_d2_supplier_geographic_place_create_update_and_paths(database_session: Session) -> None:
    country = database_session.scalar(
        select(GeographicPlace).where(GeographicPlace.name == "Italy").limit(1)
    )
    assert country is not None
    region = create_geographic_place(
        database_session,
        GeographicPlaceCreate(name="Trentino-Test", parent_id=country.id),
    )
    supplier = create_supplier(
        database_session,
        SupplierCreate(name="Alpine Seeds", kind="nursery", geographic_place_id=region.id),
    )
    listed = list_suppliers(database_session)
    match = next(s for s in listed if s.id == supplier.id)
    assert match.geographic_place_id == region.id
    assert match.geographic_place_path is not None
    assert match.geographic_place_path.endswith("Italy → Trentino-Test")

    detail = get_supplier_detail(database_session, supplier)
    assert detail.geographic_place_path == match.geographic_place_path

    updated = update_supplier(
        database_session,
        supplier,
        SupplierUpdate(name="Alpine Seeds", kind="nursery", geographic_place_id=None),
    )
    assert updated.geographic_place_id is None
