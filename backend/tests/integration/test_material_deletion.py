"""PostgreSQL integration tests for guarded material deletion (RECORD-DELETE-001)."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid7

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

import florabase.main  # noqa: F401
from florabase.acquisitions.model import Acquisition
from florabase.acquisitions.schemas import AcquisitionCreate
from florabase.acquisitions.service import create_acquisition
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.cuttings.model import VegetativeLot
from florabase.cuttings.schemas import VegetativeLotCreate
from florabase.cuttings.service import create_lot
from florabase.identifications.model import Identification
from florabase.identifications.schemas import IdentificationCreate
from florabase.identifications.service import reidentify
from florabase.lineage.deletion import (
    MaterialHasDependentsError,
    MaterialNotFoundError,
    delete_material_record,
)
from florabase.locations.schemas import LocationCreate
from florabase.locations.service import create_location
from florabase.moves.model import MaterialMovement
from florabase.plants.model import Plant, PlantGroup
from florabase.plants.schemas import PlantCreate, PlantGroupCreate
from florabase.plants.service import create_plant, create_plant_group
from florabase.propagation.schemas import SeedLotSowingTransitionCreate
from florabase.propagation.service import PropagationNotFoundError, create_sowing_from_seed_lot
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import SeedLotCreate
from florabase.seed_lots.service import create_seed_lot
from florabase.sowings.model import Sowing

pytestmark = pytest.mark.integration


def _make_identity(session: Session) -> BotanicalIdentity:
    identity = BotanicalIdentity(scientific_name=f"Material delete {uuid7().hex}")
    session.add(identity)
    session.flush()
    return identity


def test_clean_delete_commits_with_deferred_identification_trigger_and_keeps_acquisition(
    database_engine: Engine,
) -> None:
    """R3 + R10: deleting clean material records commits cleanly and leaves acquisitions intact."""
    identity_id: UUID | None = None
    acquisition_id: UUID | None = None
    try:
        with Session(database_engine) as session:
            identity = _make_identity(session)
            identity_id = identity.id
            acquisition = create_acquisition(
                session,
                AcquisitionCreate.model_validate({}),
                actor_user_id=None,
            )
            acquisition_id = acquisition.id
            plant = create_plant(
                session,
                PlantCreate.model_validate(
                    {
                        "botanical_identity_id": identity.id,
                        "acquisition_id": acquisition.id,
                    }
                ),
            )
            group = create_plant_group(
                session,
                PlantGroupCreate.model_validate({"botanical_identity_id": identity.id}),
            )
            seed_lot = create_seed_lot(
                session,
                SeedLotCreate.model_validate({"botanical_identity_id": identity.id}),
            )
            cutting = create_lot(
                session,
                VegetativeLotCreate.model_validate(
                    {"botanical_identity_id": identity.id, "material_type": "stem_cutting"}
                ),
            )
            ids = (plant.id, group.id, seed_lot.id, cutting.id)
            session.commit()

        # Delete each in its own committed transaction so the deferred coherence trigger fires.
        with Session(database_engine) as session:
            delete_material_record(session, "plant", ids[0])
            delete_material_record(session, "plant_group", ids[1])
            delete_material_record(session, "seed_lot", ids[2])
            delete_material_record(session, "vegetative_lot", ids[3])
            session.commit()

        with Session(database_engine) as session:
            assert session.get(Plant, ids[0]) is None
            assert session.get(PlantGroup, ids[1]) is None
            assert session.get(SeedLot, ids[2]) is None
            assert session.get(VegetativeLot, ids[3]) is None
            # Acquisition remains intact even with zero remaining material records (R10).
            assert session.get(Acquisition, acquisition_id) is not None
            # Initial identifications were deleted with their owning records.
            assert (
                session.scalar(select(Identification).where(Identification.plant_id == ids[0]))
                is None
            )
    finally:
        with Session(database_engine) as cleanup:
            if acquisition_id is not None:
                acq = cleanup.get(Acquisition, acquisition_id)
                if acq is not None:
                    cleanup.delete(acq)
            if identity_id is not None:
                ident = cleanup.get(BotanicalIdentity, identity_id)
                if ident is not None:
                    cleanup.delete(ident)
            cleanup.commit()


def test_second_identification_blocks_delete_and_reverse_instead_tracks_preflight(
    database_engine: Engine,
) -> None:
    """R3/R4/R6: extra identification blocks; reverse_instead tracks preflight; CASCADE blocks."""
    with database_engine.connect() as connection, connection.begin() as tx:
        session = Session(bind=connection)
        identity = _make_identity(session)
        other_identity = _make_identity(session)

        # 1. Second identification blocks plant delete (R3).
        plant = create_plant(
            session,
            PlantCreate.model_validate({"botanical_identity_id": identity.id}),
        )
        reidentify(
            session,
            "plant",
            plant.id,
            IdentificationCreate.model_validate(
                {"botanical_identity_id": other_identity.id, "basis": "expert"}
            ),
        )
        with pytest.raises(MaterialHasDependentsError) as plant_err:
            delete_material_record(session, "plant", plant.id)
        assert [b.kind for b in plant_err.value.blockers] == ["identifications"]
        assert plant_err.value.blockers[0].count == 2
        assert plant_err.value.reverse_instead is False

        # 2. Reversible sowing sets reverse_instead=True; adding germination makes it False (R4).
        seed_lot = create_seed_lot(
            session,
            SeedLotCreate.model_validate(
                {
                    "botanical_identity_id": identity.id,
                    "quantity": {"kind": "seed_count", "value": 50, "is_approximate": False},
                }
            ),
        )
        sowing, _ = create_sowing_from_seed_lot(
            session,
            seed_lot.id,
            SeedLotSowingTransitionCreate.model_validate(
                {
                    "sowing": {
                        "quantity": {"kind": "seed_count", "value": 10, "is_approximate": False}
                    },
                    "source_adjustment": {"mode": "partial"},
                }
            ),
        )
        with pytest.raises(MaterialHasDependentsError) as rev_err:
            delete_material_record(session, "sowing", sowing.id)
        assert rev_err.value.reverse_instead is True
        assert {b.kind for b in rev_err.value.blockers} == {"operation_receipts"}

        # Adding a child Plant makes Sowing reversal blocked -> reverse_instead=False.
        create_plant(
            session,
            PlantCreate.model_validate(
                {
                    "botanical_identity_id": identity.id,
                    "originating_sowing_id": sowing.id,
                }
            ),
        )
        with pytest.raises(MaterialHasDependentsError) as blocked_err:
            delete_material_record(session, "sowing", sowing.id)
        assert blocked_err.value.reverse_instead is False
        assert {b.kind for b in blocked_err.value.blockers} == {
            "plants",
            "operation_receipts",
        }

        # 3. VegetativeLot with ON DELETE CASCADE MaterialMovement is still blocked (R2 + R6).
        loc = create_location(
            session,
            LocationCreate.model_validate(
                {"name": f"Bench {uuid7().hex[:8]}", "usage_scopes": ["vegetative_lots"]}
            ),
        )
        lot = create_lot(
            session,
            VegetativeLotCreate.model_validate(
                {"botanical_identity_id": identity.id, "material_type": "stem_cutting"}
            ),
        )
        session.add(
            MaterialMovement(
                vegetative_lot_id=lot.id,
                to_location_id=loc.id,
                occurred_on_precision="year",
                occurred_on_year=2026,
            )
        )
        session.flush()
        with pytest.raises(MaterialHasDependentsError) as lot_err:
            delete_material_record(session, "vegetative_lot", lot.id)
        assert [b.kind for b in lot_err.value.blockers] == ["movements"]
        assert lot_err.value.blockers[0].count == 1

        tx.rollback()


def test_concurrent_delete_and_child_sowing_never_leaves_dangling_row(
    database_engine: Engine,
) -> None:
    """R7: racing delete vs child sowing creation serializes via lock_lineage_writes."""
    identity_id: UUID | None = None
    seed_lot_id: UUID | None = None
    created_sowing_id: UUID | None = None
    try:
        with Session(database_engine) as setup:
            identity = _make_identity(setup)
            identity_id = identity.id
            lot = create_seed_lot(
                setup,
                SeedLotCreate.model_validate(
                    {
                        "botanical_identity_id": identity.id,
                        "quantity": {"kind": "seed_count", "value": 20, "is_approximate": False},
                    }
                ),
            )
            seed_lot_id = lot.id
            setup.commit()

        barrier = Barrier(2)

        def run_delete() -> str:
            assert seed_lot_id is not None
            with Session(database_engine) as db:
                barrier.wait()
                try:
                    delete_material_record(db, "seed_lot", seed_lot_id)
                    db.commit()
                    return "deleted"
                except MaterialHasDependentsError:
                    db.rollback()
                    return "blocked"
                except MaterialNotFoundError:
                    db.rollback()
                    return "not_found"

        def run_sow() -> tuple[str, UUID | None]:
            assert seed_lot_id is not None
            with Session(database_engine) as db:
                barrier.wait()
                try:
                    sowing, _ = create_sowing_from_seed_lot(
                        db,
                        seed_lot_id,
                        SeedLotSowingTransitionCreate.model_validate(
                            {
                                "sowing": {
                                    "quantity": {
                                        "kind": "seed_count",
                                        "value": 5,
                                        "is_approximate": False,
                                    }
                                },
                                "source_adjustment": {"mode": "partial"},
                            }
                        ),
                    )
                    db.commit()
                    return ("sowed", sowing.id)
                except PropagationNotFoundError:
                    db.rollback()
                    return ("not_found", None)

        with ThreadPoolExecutor(max_workers=2) as pool:
            f_del = pool.submit(run_delete)
            f_sow = pool.submit(run_sow)
            del_result = f_del.result()
            sow_result, created_sowing_id = f_sow.result()

        assert (del_result, sow_result) in {("deleted", "not_found"), ("blocked", "sowed")}

        with Session(database_engine) as verify:
            lot_exists = verify.get(SeedLot, seed_lot_id) is not None
            sowing_exists = (
                verify.get(Sowing, created_sowing_id) is not None
                if created_sowing_id is not None
                else False
            )
            if del_result == "deleted":
                assert not lot_exists
                assert not sowing_exists
            else:
                assert lot_exists
                assert sowing_exists
    finally:
        with Session(database_engine) as cleanup:
            from sqlalchemy import delete

            from florabase.reversals.model import OperationReceipt

            if seed_lot_id is not None:
                cleanup.execute(
                    delete(OperationReceipt).where(OperationReceipt.seed_lot_id == seed_lot_id)
                )
            if created_sowing_id is not None:
                sowing_row = cleanup.get(Sowing, created_sowing_id)
                if sowing_row is not None:
                    cleanup.delete(sowing_row)
            if seed_lot_id is not None and cleanup.get(SeedLot, seed_lot_id) is not None:
                cleanup.execute(
                    delete(Identification).where(Identification.seed_lot_id == seed_lot_id)
                )
                lot_row = cleanup.get(SeedLot, seed_lot_id)
                if lot_row is not None:
                    cleanup.delete(lot_row)
            if identity_id is not None:
                ident = cleanup.get(BotanicalIdentity, identity_id)
                if ident is not None:
                    cleanup.delete(ident)
            cleanup.commit()
