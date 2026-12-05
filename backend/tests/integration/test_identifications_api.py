"""Integration tests for IDENTIFICATION-001 API, DB guards, lineage, merges, reversals, imports."""

from __future__ import annotations

from collections.abc import Iterator
from uuid import UUID, uuid7

import pytest
from psycopg.errors import CheckViolation, UniqueViolation
from sqlalchemy import Connection, Engine, delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from florabase.auth.service import bootstrap_owner
from florabase.botanical_identities.model import BotanicalIdentity, BotanicalIdentityReconciliation
from florabase.botanical_identities.reconciliation import merge_duplicate_identity
from florabase.botanical_identities.schemas import DuplicateIdentityMergeWrite
from florabase.core.config import get_settings
from florabase.cuttings.model import VegetativeLot
from florabase.cuttings.schemas import (
    AttemptCreate,
    AttemptSetup,
    EstablishPlant,
    SourceAdjustment,
    VegetativeLotCreate,
)
from florabase.cuttings.service import create_lot, delete_lot, establish, start_attempt
from florabase.db.session import get_database_session
from florabase.harvests.conversion_schemas import ConversionCreate
from florabase.harvests.conversion_service import create as create_conversion
from florabase.harvests.inventory_schemas import InventoryWrite
from florabase.harvests.inventory_service import track as track_inventory
from florabase.harvests.model import HarvestItem
from florabase.harvests.schemas import HarvestItemWrite, HarvestWrite
from florabase.harvests.service import write_harvest
from florabase.identifications.model import (
    Identification,
    IdentificationBasis,
    IdentificationQualifier,
)
from florabase.identifications.schemas import IdentificationCreate
from florabase.identifications.service import delete_latest_identification, reidentify
from florabase.import_export.service import apply as apply_csv_import
from florabase.import_wizard.schemas import SheetImportMapping, SheetImportOptions
from florabase.import_wizard.service import apply_sheet
from florabase.main import app
from florabase.plants.model import DirectOriginKind, Plant
from florabase.plants.schemas import (
    PlantCreate,
    PlantExtractionCreate,
    PlantGroupCreate,
)
from florabase.plants.service import (
    create_plant,
    create_plant_group,
    evaluate_reintegration,
    extract_plant,
)
from florabase.propagation.reversal import evaluate as evaluate_reversal
from florabase.propagation.reversal import reverse as reverse_propagation
from florabase.propagation.schemas import (
    PlantFromSowingCreate,
    PlantGroupFromSowingCreate,
    SeedLotSowingTransitionCreate,
)
from florabase.propagation.service import (
    create_plant_from_sowing,
    create_plant_group_from_sowing,
    create_sowing_from_seed_lot,
)
from florabase.seed_lots.model import SeedLot, SeedLotSourceKind
from florabase.seed_lots.schemas import SeedLotCreate
from florabase.seed_lots.service import create_seed_lot
from integration.test_seed_lot_api import (
    ORIGIN,
    mutate,
    override_database,
    request,
    settings,
)

pytestmark = pytest.mark.integration

PASSWORD = "correct horse battery staple"


@pytest.fixture
def authenticated_browser(database_connection: Connection) -> Iterator[tuple[str, str]]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        bootstrap_owner(database, "owner", PASSWORD, "Florabase Owner")
        database.commit()

    def database_override() -> Iterator[Session]:
        yield from override_database(database_connection)

    app.dependency_overrides[get_database_session] = database_override
    app.dependency_overrides[get_settings] = settings
    status_code, response_headers, body = request(
        "POST",
        "/api/v1/auth/login",
        body={"login_name": "owner", "password": PASSWORD},
        headers={"origin": ORIGIN},
    )
    assert status_code == 200
    try:
        yield response_headers["set-cookie"].split(";", 1)[0], body["csrf_token"]
    finally:
        app.dependency_overrides.clear()


def _create_identity(
    database: Session, name: str, cultivar: str | None = None
) -> BotanicalIdentity:
    identity = BotanicalIdentity(scientific_name=name, cultivar_name=cultivar)
    database.add(identity)
    database.flush()
    return identity


def test_db_guard_rejects_cache_drift_missing_row_and_immutability_violations(
    database_engine: Engine,
) -> None:
    created_identity_ids: list[UUID] = []
    created_plant_id: UUID | None = None
    try:
        with Session(database_engine) as db:
            id_a = _create_identity(db, f"Hoya carnosa {uuid7().hex[:6]}")
            id_b = _create_identity(db, f"Hoya australis {uuid7().hex[:6]}")
            id_a_id, id_b_id = id_a.id, id_b.id
            created_identity_ids.extend([id_a_id, id_b_id])
            db.commit()

        # 1. Inserting a Plant without an Identification row must fail at commit.
        with Session(database_engine) as db:
            db.add(Plant(botanical_identity_id=id_a_id, direct_origin_kind="unknown"))
            with pytest.raises(IntegrityError) as exc_missing:
                db.commit()
        assert isinstance(exc_missing.value.orig, CheckViolation)
        assert exc_missing.value.orig.diag.constraint_name == "ck_identification_cache_coherence"

        # Create a valid Plant through the service.
        with Session(database_engine) as db:
            plant = create_plant(
                db,
                PlantCreate(
                    botanical_identity_id=id_a_id, direct_origin_kind=DirectOriginKind.PURCHASED
                ),
            )
            created_plant_id = plant.id
            db.commit()

        # 2. Updating plants.botanical_identity_id directly without updating identifications fails.
        with Session(database_engine) as db:
            db.execute(
                text("UPDATE plants SET botanical_identity_id = :b WHERE id = :p"),
                {"b": id_b_id, "p": created_plant_id},
            )
            with pytest.raises(IntegrityError) as exc_drift:
                db.commit()
        assert isinstance(exc_drift.value.orig, CheckViolation)
        assert exc_drift.value.orig.diag.constraint_name == "ck_identification_cache_coherence"

        # 3. Inserting a second non-superseded identification fails immediately on unique index.
        with Session(database_engine) as db:
            db.add(
                Identification(
                    plant_id=created_plant_id,
                    botanical_identity_id=id_a_id,
                    basis="flowers",
                    qualifier="none",
                    received_as=False,
                    is_backfilled=False,
                )
            )
            with pytest.raises(IntegrityError) as exc_dup:
                db.flush()
        assert isinstance(exc_dup.value.orig, UniqueViolation)
        assert exc_dup.value.orig.diag.constraint_name == "uq_identifications_current_plant"

        # 4. Mutating is_backfilled on an identification fails on BEFORE trigger.
        with Session(database_engine) as db, pytest.raises(IntegrityError) as exc_bf:
            db.execute(
                text("UPDATE identifications SET is_backfilled = true WHERE plant_id = :p"),
                {"p": created_plant_id},
            )
        assert isinstance(exc_bf.value.orig, CheckViolation)
        assert exc_bf.value.orig.diag.constraint_name == "ck_identifications_backfill_immutable"

        # 5. Deleting the only identification row while the Plant still exists fails at commit.
        with Session(database_engine) as db:
            db.execute(
                text("DELETE FROM identifications WHERE plant_id = :p"),
                {"p": created_plant_id},
            )
            with pytest.raises(IntegrityError) as exc_del:
                db.commit()
        assert isinstance(exc_del.value.orig, CheckViolation)
        assert exc_del.value.orig.diag.constraint_name == "ck_identification_cache_coherence"
    finally:
        with Session(database_engine) as db:
            if created_plant_id is not None:
                db.execute(
                    delete(Identification).where(Identification.plant_id == created_plant_id)
                )
                db.execute(delete(Plant).where(Plant.id == created_plant_id))
            if created_identity_ids:
                db.execute(
                    delete(BotanicalIdentity).where(BotanicalIdentity.id.in_(created_identity_ids))
                )
            db.commit()


def test_reidentify_patch_delete_and_put_across_all_four_kinds(
    authenticated_browser: tuple[str, str],
    database_connection: Connection,
) -> None:
    cookie, _csrf = authenticated_browser
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        carnosa = _create_identity(db, "Hoya carnosa")
        australis = _create_identity(db, "Hoya australis")
        pubicalyx = _create_identity(db, "Hoya pubicalyx")
        db.commit()
        carnosa_id, australis_id, pubicalyx_id = (
            str(carnosa.id),
            str(australis.id),
            str(pubicalyx.id),
        )

    # Create all four record kinds through their POST APIs.
    s, _, plant = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plants",
        {
            "botanical_identity_id": carnosa_id,
            "direct_origin_kind": "purchased",
            "label": "Shelf A",
        },
    )
    assert s == 201
    assert plant["identification_qualifier"] == "none"

    s, _, group = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/plant-groups",
        {"botanical_identity_id": carnosa_id, "direct_origin_kind": "unknown"},
    )
    assert s == 201

    s, _, seed_lot = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/seed-lots",
        {"botanical_identity_id": carnosa_id, "source_kind": "purchased"},
    )
    assert s == 201

    s, _, veg_lot = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/vegetative-lots",
        {
            "botanical_identity_id": carnosa_id,
            "material_type": "stem_cutting",
            "source_kind": "gift_exchange",
        },
    )
    assert s == 201

    # Check initial identification rows for purchased vs unknown.
    s, _, hist = request(
        "GET", f"/api/v1/plants/{plant['id']}/identifications", headers={"cookie": cookie}
    )
    assert s == 200
    assert hist["total"] == 1
    assert hist["current"]["basis"] == "received_label"
    assert hist["current"]["received_as"] is True
    assert hist["current"]["can_edit"] is True
    assert hist["current"]["can_delete"] is False

    # Re-identify plant as Hoya cf. australis from flowers with date + determined_by + vlev.
    s, _, reid = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plants/{plant['id']}/identifications",
        {
            "botanical_identity_id": australis_id,
            "basis": "flowers",
            "qualifier": "cf",
            "determined_by": "Dr. Flora",
            "determined_on": {"precision": "day", "year": 2026, "month": 11, "day": 2},
            "verification_level": 3,
            "remarks": "Corona matches australis.",
        },
    )
    assert s == 201
    assert reid["qualified_display_label"] == "Hoya cf. australis"
    assert reid["can_delete"] is True

    # Plant detail & list now reflect cached identity and provisional qualifier.
    s, _, plant_after = request("GET", f"/api/v1/plants/{plant['id']}", headers={"cookie": cookie})
    assert s == 200
    assert plant_after["botanical_identity_id"] == australis_id
    assert plant_after["identification_qualifier"] == "cf"

    s, _, plants_list = request("GET", "/api/v1/plants", headers={"cookie": cookie})
    assert s == 200
    listed = next(p for p in plants_list if p["id"] == plant["id"])
    assert listed["botanical_identity_id"] == australis_id
    assert listed["identification_qualifier"] == "cf"

    # Same-taxon re-identification (confirming cf. -> none) is allowed (R4).
    s, _, confirmed = mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/plants/{plant['id']}/identifications",
        {
            "botanical_identity_id": australis_id,
            "basis": "expert",
            "qualifier": "none",
            "determined_by": "Herbarium Curator",
        },
    )
    assert s == 201
    assert confirmed["qualifier"] == "none"

    s, _, hist3 = request(
        "GET", f"/api/v1/plants/{plant['id']}/identifications", headers={"cookie": cookie}
    )
    assert s == 200
    assert hist3["total"] == 3
    oldest_id = hist3["items"][2]["id"]
    middle_id = hist3["items"][1]["id"]
    latest_id = hist3["items"][0]["id"]
    assert latest_id == confirmed["id"]

    # Editing older row is forbidden (409 identification_immutable).
    s, _, err = mutate(
        authenticated_browser,
        "PATCH",
        f"/api/v1/plants/{plant['id']}/identifications/{oldest_id}",
        {"remarks": "Trying to rewrite history"},
    )
    assert s == 409
    assert err["detail"]["code"] == "identification_immutable"

    # Editing latest row metadata works, while botanical_identity_id is rejected (422).
    s, _, _ = mutate(
        authenticated_browser,
        "PATCH",
        f"/api/v1/plants/{plant['id']}/identifications/{latest_id}",
        {"botanical_identity_id": pubicalyx_id},
    )
    assert s == 422

    s, _, patched = mutate(
        authenticated_browser,
        "PATCH",
        f"/api/v1/plants/{plant['id']}/identifications/{latest_id}",
        {"remarks": "Verified against type photo.", "verification_level": 4},
    )
    assert s == 200
    assert patched["remarks"] == "Verified against type photo."
    assert patched["verification_level"] == 4

    # Deleting older row is forbidden (409).
    s, _, err = mutate(
        authenticated_browser,
        "DELETE",
        f"/api/v1/plants/{plant['id']}/identifications/{middle_id}",
    )
    assert s == 409
    assert err["detail"]["code"] == "identification_immutable"

    # Deleting latest row restores middle row (Hoya cf. australis) as current + cache.
    s, _, _ = mutate(
        authenticated_browser,
        "DELETE",
        f"/api/v1/plants/{plant['id']}/identifications/{latest_id}",
    )
    assert s == 204
    s, _, plant_restored = request(
        "GET", f"/api/v1/plants/{plant['id']}", headers={"cookie": cookie}
    )
    assert plant_restored["botanical_identity_id"] == australis_id
    assert plant_restored["identification_qualifier"] == "cf"

    # Deleting new latest restores original carnosa!
    s, _, _ = mutate(
        authenticated_browser,
        "DELETE",
        f"/api/v1/plants/{plant['id']}/identifications/{middle_id}",
    )
    assert s == 204
    s, _, plant_orig = request("GET", f"/api/v1/plants/{plant['id']}", headers={"cookie": cookie})
    assert plant_orig["botanical_identity_id"] == carnosa_id
    assert plant_orig["identification_qualifier"] == "none"

    # Deleting the sole remaining identification returns 409 cannot_delete_only_identification.
    s, _, err = mutate(
        authenticated_browser,
        "DELETE",
        f"/api/v1/plants/{plant['id']}/identifications/{oldest_id}",
    )
    assert s == 409
    assert err["detail"]["code"] == "cannot_delete_only_identification"

    # PUT changing botanical_identity_id on each of the 4 kinds appends a basis=unknown row;
    # PUT keeping the same identity writes no new row.
    s, _, _ = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/plants/{plant['id']}",
        {
            "botanical_identity_id": pubicalyx_id,
            "direct_origin_kind": "purchased",
            "label": "Shelf A",
            "lifecycle": "active",
        },
    )
    assert s == 200
    s, _, hist_p = request(
        "GET", f"/api/v1/plants/{plant['id']}/identifications", headers={"cookie": cookie}
    )
    assert hist_p["total"] == 2
    assert hist_p["current"]["basis"] == "unknown"
    assert hist_p["current"]["botanical_identity_id"] == pubicalyx_id

    # Same identity PUT -> still 2 rows.
    s, _, _ = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/plants/{plant['id']}",
        {
            "botanical_identity_id": pubicalyx_id,
            "direct_origin_kind": "purchased",
            "label": "Shelf B",
            "lifecycle": "active",
        },
    )
    assert s == 200
    s, _, hist_p2 = request(
        "GET", f"/api/v1/plants/{plant['id']}/identifications", headers={"cookie": cookie}
    )
    assert hist_p2["total"] == 2

    # PlantGroup PUT
    s, _, _ = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/plant-groups/{group['id']}",
        {
            "botanical_identity_id": australis_id,
            "direct_origin_kind": "unknown",
            "lifecycle": "active",
        },
    )
    assert s == 200
    s, _, hist_g = request(
        "GET", f"/api/v1/plant-groups/{group['id']}/identifications", headers={"cookie": cookie}
    )
    assert hist_g["total"] == 2
    assert hist_g["current"]["basis"] == "unknown"

    # SeedLot PUT
    s, _, _ = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/seed-lots/{seed_lot['id']}",
        {"botanical_identity_id": australis_id, "source_kind": "purchased", "lifecycle": "active"},
    )
    assert s == 200
    s, _, hist_s = request(
        "GET", f"/api/v1/seed-lots/{seed_lot['id']}/identifications", headers={"cookie": cookie}
    )
    assert hist_s["total"] == 2
    assert hist_s["current"]["basis"] == "unknown"

    # VegetativeLot PUT
    s, _, _ = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/vegetative-lots/{veg_lot['id']}",
        {
            "botanical_identity_id": australis_id,
            "material_type": "stem_cutting",
            "source_kind": "gift_exchange",
            "lifecycle": "active",
            "quantity": None,
            "expected_updated_at": veg_lot["updated_at"],
        },
    )
    assert s == 200
    s, _, hist_v = request(
        "GET",
        f"/api/v1/vegetative-lots/{veg_lot['id']}/identifications",
        headers={"cookie": cookie},
    )
    assert hist_v["total"] == 2
    assert hist_v["current"]["basis"] == "unknown"


def test_delete_vegetative_lot_with_multiple_identifications_blocks_until_single_row(
    database_engine: Engine,
) -> None:
    """ADR 0017 / R3: 2+ ID rows block delete; removing extra ID allows clean delete."""
    from florabase.identifications.service import delete_latest_identification
    from florabase.lineage.deletion import MaterialHasDependentsError

    id_ids: list[UUID] = []
    lot_id: UUID | None = None
    try:
        with Session(database_engine) as db:
            id_a = _create_identity(db, f"Monstera deliciosa {uuid7().hex[:6]}")
            id_b = _create_identity(db, f"Monstera borsigiana {uuid7().hex[:6]}")
            id_ids.extend([id_a.id, id_b.id])
            lot = create_lot(
                db,
                VegetativeLotCreate(
                    botanical_identity_id=id_a.id,
                    material_type="stem_cutting",
                    source_kind="purchased",
                ),
            )
            lot_id = lot.id
            reid = reidentify(
                db,
                "vegetative_lot",
                lot.id,
                IdentificationCreate(
                    botanical_identity_id=id_b.id,
                    basis=IdentificationBasis.MORPHOLOGY,
                    qualifier=IdentificationQualifier.CF,
                ),
            )
            reid_id = reid.id
            db.commit()

        with Session(database_engine) as db:
            with pytest.raises(MaterialHasDependentsError) as blocked:
                delete_lot(db, lot_id)
            assert [b.kind for b in blocked.value.blockers] == ["identifications"]
            assert blocked.value.blockers[0].count == 2
            db.rollback()

        with Session(database_engine) as db:
            delete_latest_identification(db, "vegetative_lot", lot_id, reid_id)
            delete_lot(db, lot_id)
            db.commit()

        with Session(database_engine) as db:
            assert db.get(VegetativeLot, lot_id) is None
            orphan_count = db.scalar(
                select(func.count())
                .select_from(Identification)
                .where(Identification.vegetative_lot_id == lot_id)
            )
            assert orphan_count == 0
    finally:
        with Session(database_engine) as db:
            if lot_id is not None:
                db.execute(delete(Identification).where(Identification.vegetative_lot_id == lot_id))
                db.execute(delete(VegetativeLot).where(VegetativeLot.id == lot_id))
            if id_ids:
                db.execute(delete(BotanicalIdentity).where(BotanicalIdentity.id.in_(id_ids)))
            db.commit()


def test_merge_duplicate_identity_repoints_current_and_historical_identifications(
    database_connection: Connection,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        dup = _create_identity(db, "Hoya carnosa var. dup")
        surv = _create_identity(db, "Hoya carnosa")
        other = _create_identity(db, "Hoya pubicalyx")

        p1 = create_plant(
            db,
            PlantCreate(
                botanical_identity_id=dup.id, direct_origin_kind=DirectOriginKind.PURCHASED
            ),
        )
        p2 = create_plant(
            db,
            PlantCreate(
                botanical_identity_id=dup.id, direct_origin_kind=DirectOriginKind.PURCHASED
            ),
        )
        reidentify(
            db,
            "plant",
            p2.id,
            IdentificationCreate(botanical_identity_id=other.id, basis=IdentificationBasis.FLOWERS),
        )
        db.flush()

        merge_duplicate_identity(
            db,
            dup.id,
            DuplicateIdentityMergeWrite(
                survivor_identity_id=surv.id,
                survivor_updated_at=surv.updated_at,
                duplicate_updated_at=dup.updated_at,
            ),
            wfo_source=None,
            wcvp_v15_source=None,
            wcvp_v16_source=None,
        )
        db.flush()

        remaining_dup_refs = db.scalar(
            select(func.count())
            .select_from(Identification)
            .where(Identification.botanical_identity_id == dup.id)
        )
        assert remaining_dup_refs == 0

        p1_rows = list(db.scalars(select(Identification).where(Identification.plant_id == p1.id)))
        assert len(p1_rows) == 1
        assert p1_rows[0].botanical_identity_id == surv.id

        p2_hist = db.scalar(
            select(Identification).where(
                Identification.plant_id == p2.id, Identification.superseded_at.is_not(None)
            )
        )
        assert p2_hist is not None
        assert p2_hist.botanical_identity_id == surv.id

        receipt = db.scalar(
            select(BotanicalIdentityReconciliation).where(
                BotanicalIdentityReconciliation.duplicate_identity_id == dup.id
            )
        )
        assert receipt is not None
        repointed = receipt.evidence["repointed_records"]
        assert isinstance(repointed, dict)
        assert len(repointed["identification_ids"]) == 2


def test_lineage_children_inherit_qualifier_only_when_identity_matches_parent(
    database_connection: Connection,
) -> None:
    """R6: lineage_default + inherited qualifier only when child identity == parent identity."""
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        id_a = _create_identity(db, "Aloe vera")
        id_b = _create_identity(db, "Aloe arborescens")

        lot = create_seed_lot(
            db,
            SeedLotCreate(botanical_identity_id=id_a.id, source_kind=SeedLotSourceKind.PURCHASED),
        )
        reidentify(
            db,
            "seed_lot",
            lot.id,
            IdentificationCreate(
                botanical_identity_id=id_a.id,
                basis=IdentificationBasis.RECEIVED_LABEL,
                qualifier=IdentificationQualifier.CF,
            ),
        )
        sowing, _ = create_sowing_from_seed_lot(
            db,
            lot.id,
            SeedLotSowingTransitionCreate.model_validate(
                {"sowing": {}, "source_adjustment": {"mode": "none"}}
            ),
        )

        # Same identity as SeedLot -> lineage_default + cf.
        child_same, _ = create_plant_from_sowing(
            db,
            sowing.id,
            PlantFromSowingCreate(botanical_identity_id=id_a.id),
            "active",
        )
        row_same = db.scalar(select(Identification).where(Identification.plant_id == child_same.id))
        assert row_same is not None
        assert row_same.basis == "lineage_default"
        assert row_same.qualifier == "cf"

        # Different identity from SeedLot -> unknown + none.
        child_diff, _ = create_plant_from_sowing(
            db,
            sowing.id,
            PlantFromSowingCreate(botanical_identity_id=id_b.id),
            "active",
        )
        row_diff = db.scalar(select(Identification).where(Identification.plant_id == child_diff.id))
        assert row_diff is not None
        assert row_diff.basis == "unknown"
        assert row_diff.qualifier == "none"

        # Group extraction: inherit when matching, unknown/none when overridden.
        group, _ = create_plant_group_from_sowing(
            db,
            sowing.id,
            PlantGroupFromSowingCreate(botanical_identity_id=id_a.id),
            "active",
        )
        extracted_same, _, _ = extract_plant(db, group.id, PlantExtractionCreate())
        extracted_diff, _, _ = extract_plant(
            db, group.id, PlantExtractionCreate(botanical_identity_id=id_b.id)
        )
        ext_same_row = db.scalar(
            select(Identification).where(Identification.plant_id == extracted_same.id)
        )
        ext_diff_row = db.scalar(
            select(Identification).where(Identification.plant_id == extracted_diff.id)
        )
        assert ext_same_row is not None
        assert ext_same_row.basis == "lineage_default"
        assert ext_same_row.qualifier == "cf"
        assert ext_diff_row is not None
        assert ext_diff_row.basis == "unknown"
        assert ext_diff_row.qualifier == "none"

        # Cutting lot from mother + establish plant inherits qualifier.
        veg_lot = create_lot(
            db,
            VegetativeLotCreate(
                material_type="stem_cutting",
                source_kind="collection_produced",
                mother_plant_id=child_same.id,
            ),
        )
        veg_row = db.scalar(
            select(Identification).where(Identification.vegetative_lot_id == veg_lot.id)
        )
        assert veg_row is not None
        assert veg_row.basis == "lineage_default"
        assert veg_row.qualifier == "cf"
        _, attempt, _ = start_attempt(
            db,
            veg_lot.id,
            AttemptCreate(
                propagation_attempt=AttemptSetup(),
                source_adjustment=SourceAdjustment(mode="none"),
            ),
        )
        est_plant, _ = establish(db, attempt.id, EstablishPlant())
        est_row = db.scalar(select(Identification).where(Identification.plant_id == est_plant.id))
        assert est_row is not None
        assert est_row.basis == "lineage_default"
        assert est_row.qualifier == "cf"

        # Harvest conversion inherits producer qualifier when matching, else unknown/none.
        harvest = write_harvest(
            db,
            HarvestWrite(
                plant_id=child_same.id,
                items=[HarvestItemWrite(material_kind="seed")],
            ),
        )
        harvest_item = db.scalar(select(HarvestItem).where(HarvestItem.harvest_id == harvest.id))
        assert harvest_item is not None
        inv = track_inventory(db, harvest_item.id, InventoryWrite(state="active", quantity=None))
        conv_same = create_conversion(db, inv.id, ConversionCreate(mode="partial"))
        conv_same_row = db.scalar(
            select(Identification).where(Identification.seed_lot_id == conv_same.seed_lot_id)
        )
        assert conv_same_row is not None
        assert conv_same_row.basis == "lineage_default"
        assert conv_same_row.qualifier == "cf"

        conv_diff = create_conversion(
            db, inv.id, ConversionCreate(mode="partial", botanical_identity_id=id_b.id)
        )
        conv_diff_row = db.scalar(
            select(Identification).where(Identification.seed_lot_id == conv_diff.seed_lot_id)
        )
        assert conv_diff_row is not None
        assert conv_diff_row.basis == "unknown"
        assert conv_diff_row.qualifier == "none"


def test_propagation_reversal_and_reintegration_blocked_after_reidentification(
    database_connection: Connection,
) -> None:
    """R7: post-receipt re-id blocks reversal; deleting latest restores eligibility."""
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        id_a = _create_identity(db, "Passiflora edulis")
        lot = create_seed_lot(
            db,
            SeedLotCreate(botanical_identity_id=id_a.id, source_kind=SeedLotSourceKind.PURCHASED),
        )
        sowing, _ = create_sowing_from_seed_lot(
            db,
            lot.id,
            SeedLotSowingTransitionCreate.model_validate(
                {"sowing": {}, "source_adjustment": {"mode": "none"}}
            ),
        )
        plant, _ = create_plant_from_sowing(
            db,
            sowing.id,
            PlantFromSowingCreate(botanical_identity_id=id_a.id),
            "active",
        )
        assert evaluate_reversal(db, "plant", plant.id).eligibility.status == "safe"

        # Same-taxon re-identification still blocks reversal with explicit guidance.
        newer = reidentify(
            db,
            "plant",
            plant.id,
            IdentificationCreate(
                botanical_identity_id=id_a.id,
                basis=IdentificationBasis.FLOWERS,
                qualifier=IdentificationQualifier.NONE,
            ),
        )
        blocked = evaluate_reversal(db, "plant", plant.id).eligibility
        assert blocked.status == "blocked"
        assert any("Remove the newer identification first" in r.message for r in blocked.reasons)

        # Deleting the newer identification unblocks reversal!
        delete_latest_identification(db, "plant", plant.id, newer.id)
        assert evaluate_reversal(db, "plant", plant.id).eligibility.status == "safe"
        reversed_eval = reverse_propagation(db, "plant", plant.id, confirm=False)
        assert reversed_eval.result.lifecycle == "reversed"

        # Reintegration: re-identifying extracted plant blocks reintegration.
        group = create_plant_group(
            db,
            PlantGroupCreate(
                botanical_identity_id=id_a.id, direct_origin_kind=DirectOriginKind.UNKNOWN
            ),
        )
        extracted, _, _ = extract_plant(db, group.id, PlantExtractionCreate())
        assert evaluate_reintegration(db, extracted.id).status.value == "safe"
        reidentify(
            db,
            "plant",
            extracted.id,
            IdentificationCreate(
                botanical_identity_id=id_a.id,
                basis=IdentificationBasis.MORPHOLOGY,
                qualifier=IdentificationQualifier.PROVISIONAL,
            ),
        )
        assert evaluate_reintegration(db, extracted.id).status.value == "blocked"


def test_imports_follow_standard_origin_initial_identification_rule(
    database_connection: Connection,
) -> None:
    """R1: IMPORT-001 and sheet wizard use the same origin-based initial-row rule as create_*."""
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        identity = _create_identity(db, "Ficus lyrata")
        db.flush()

        # IMPORT-001 CSV with one purchased plant and one unknown-origin plant.
        csv_bytes = (
            b"identity_ref,label,direct_origin_kind,direct_origin_detail,supplier_ref,"
            b"geographic_place_ref,provenance_site_ref,collection_entry_date,location_ref,"
            b"lifecycle,notes\n"
            b"Ficus lyrata,Bought Ficus,purchased,,,,,,,active,\n"
            b"Ficus lyrata,Unknown Ficus,unknown,,,,,,,active,\n"
        )
        created, _, _ = apply_csv_import(db, "plants", csv_bytes)
        assert created == 2

        bought = db.scalar(select(Plant).where(Plant.label == "Bought Ficus"))
        unknown = db.scalar(select(Plant).where(Plant.label == "Unknown Ficus"))
        assert bought is not None
        assert unknown is not None
        bought_id = db.scalar(select(Identification).where(Identification.plant_id == bought.id))
        unknown_id = db.scalar(select(Identification).where(Identification.plant_id == unknown.id))
        assert bought_id is not None
        assert bought_id.basis == "received_label"
        assert bought_id.received_as is True
        assert unknown_id is not None
        assert unknown_id.basis == "unknown"
        assert unknown_id.received_as is False

        # Sheet wizard CSV with purchased and self_collected seed lots.
        sheet_bytes = (
            b"scientific_name,source_kind,label\n"
            b"Ficus lyrata,purchased,Sheet Bought Seeds\n"
            b"Ficus lyrata,self_collected,Sheet Wild Seeds\n"
        )
        sheet_result = apply_sheet(
            db,
            sheet_bytes,
            SheetImportOptions(
                record_type="seed-lots",
                mapping=SheetImportMapping(
                    columns={
                        "col_0": "scientific_name",
                        "col_1": "source_kind",
                        "col_2": "label",
                    }
                ),
            ),
            filename="seeds.csv",
        )
        assert sheet_result.records_created == 2
        s_bought = db.scalar(select(SeedLot).where(SeedLot.label == "Sheet Bought Seeds"))
        s_wild = db.scalar(select(SeedLot).where(SeedLot.label == "Sheet Wild Seeds"))
        assert s_bought is not None
        assert s_wild is not None
        sb_id = db.scalar(select(Identification).where(Identification.seed_lot_id == s_bought.id))
        sw_id = db.scalar(select(Identification).where(Identification.seed_lot_id == s_wild.id))
        assert sb_id is not None
        assert sb_id.basis == "received_label"
        assert sb_id.received_as is True
        assert sw_id is not None
        assert sw_id.basis == "unknown"
        assert sw_id.received_as is False
        assert identity.id == s_bought.botanical_identity_id
