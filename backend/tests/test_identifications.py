from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import HTTPException, Response
from fastapi.routing import APIRoute
from pydantic import ValidationError
from sqlalchemy import Table

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.identifications import api as identifications_api
from florabase.identifications import service as identifications_service
from florabase.identifications.model import (
    Identification,
    IdentificationBasis,
    IdentificationQualifier,
)
from florabase.identifications.schemas import (
    IdentificationCreate,
    IdentificationUpdate,
    format_qualified_display_label,
)
from florabase.identifications.service import (
    IdentificationConflictError,
    IdentificationNotFoundError,
    IdentificationValidationError,
    default_initial_basis_and_received,
    resolve_actor_user_id,
)
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import PartialDate


def test_format_qualified_display_label_all_qualifiers() -> None:
    assert format_qualified_display_label("Hoya australis", None, "none") == "Hoya australis"
    assert (
        format_qualified_display_label("Hoya australis", "Lisa", "none")
        == "Hoya australis \u2018Lisa\u2019"
    )
    assert format_qualified_display_label("Hoya australis", None, "cf") == "Hoya cf. australis"
    assert (
        format_qualified_display_label("Hoya australis", "Lisa", "cf")
        == "Hoya cf. australis \u2018Lisa\u2019"
    )
    assert format_qualified_display_label("Hoya", None, "cf") == "cf. Hoya"
    assert format_qualified_display_label("Hoya australis", None, "aff") == "Hoya aff. australis"
    assert format_qualified_display_label("Hoya", None, "aff") == "aff. Hoya"
    assert format_qualified_display_label("Hoya", None, "sp") == "Hoya sp."
    assert format_qualified_display_label("Hoya sp.", None, "sp") == "Hoya sp."
    assert format_qualified_display_label("Hoya spp.", None, "sp") == "Hoya spp."
    assert format_qualified_display_label("Hoya australis", None, "sp") == "Hoya australis sp."
    assert (
        format_qualified_display_label("Hoya australis", None, "provisional")
        == "Hoya australis (provisional)"
    )
    assert (
        format_qualified_display_label("Hoya australis", "Lisa", "provisional")
        == "Hoya australis \u2018Lisa\u2019 (provisional)"
    )


def test_identification_create_validation_and_normalization() -> None:
    payload = IdentificationCreate.model_validate(
        {
            "botanical_identity_id": str(uuid7()),
            "basis": "flowers",
            "qualifier": "cf",
            "determined_by": "  Dr.  Jane   Botanist ",
            "determined_on": {"precision": "day", "year": 2026, "month": 11, "day": 2},
            "verification_level": 3,
            "remarks": "  Confirmed corona lobes.\r\nSecond line.  ",
            "received_as": False,
        }
    )
    assert payload.basis is IdentificationBasis.FLOWERS
    assert payload.qualifier is IdentificationQualifier.CF
    assert payload.determined_by == "Dr. Jane Botanist"
    assert payload.verification_level == 3
    assert payload.remarks == "Confirmed corona lobes.\nSecond line."

    blank_optional = IdentificationCreate.model_validate(
        {
            "botanical_identity_id": str(uuid7()),
            "basis": "unknown",
            "determined_by": "   ",
            "remarks": " \n\t ",
        }
    )
    assert blank_optional.determined_by is None
    assert blank_optional.remarks is None

    with pytest.raises(ValidationError):
        IdentificationCreate.model_validate(
            {
                "botanical_identity_id": str(uuid7()),
                "verification_level": 5,
            }
        )

    with pytest.raises(ValidationError):
        IdentificationCreate.model_validate(
            {
                "botanical_identity_id": str(uuid7()),
                "determined_by": "bad\x00name",
            }
        )


def test_identification_update_rejects_botanical_identity_and_null_required() -> None:
    with pytest.raises(ValidationError):
        IdentificationUpdate.model_validate({"botanical_identity_id": str(uuid7())})

    for required_field in ("basis", "qualifier", "received_as"):
        with pytest.raises(ValidationError):
            IdentificationUpdate.model_validate({required_field: None})

    valid = IdentificationUpdate.model_validate(
        {"basis": "morphology", "determined_by": None, "remarks": "  Corrected note "}
    )
    assert valid.model_fields_set == {"basis", "determined_by", "remarks"}
    assert valid.determined_by is None
    assert valid.remarks == "Corrected note"


def test_default_initial_basis_and_received_rules() -> None:
    assert default_initial_basis_and_received(
        is_external_receipt=True, is_lineage_derived=False
    ) == (IdentificationBasis.RECEIVED_LABEL, True)
    assert default_initial_basis_and_received(
        is_external_receipt=False, is_lineage_derived=False
    ) == (IdentificationBasis.UNKNOWN, False)
    assert default_initial_basis_and_received(
        is_external_receipt=False, is_lineage_derived=True
    ) == (IdentificationBasis.LINEAGE_DEFAULT, False)


def test_identification_model_metadata_declares_named_checks_and_indexes() -> None:
    table = Identification.__table__
    assert isinstance(table, Table)
    check_names = {
        c.name for c in table.constraints if isinstance(c.name, str) and c.name.startswith("ck_")
    }
    assert check_names == {
        "ck_identifications_target_exclusive",
        "ck_identifications_basis",
        "ck_identifications_qualifier",
        "ck_identifications_verification_level",
        "ck_identifications_determined_on",
        "ck_identifications_determined_by",
        "ck_identifications_remarks",
        "ck_identifications_superseded_order",
    }
    index_names = {idx.name for idx in table.indexes}
    assert {
        "uq_identifications_current_plant",
        "uq_identifications_current_plant_group",
        "uq_identifications_current_seed_lot",
        "uq_identifications_current_vegetative_lot",
        "ix_identifications_plant_history",
        "ix_identifications_plant_group_history",
        "ix_identifications_seed_lot_history",
        "ix_identifications_vegetative_lot_history",
    }.issubset(index_names)


def test_resolve_actor_user_id_and_target_helpers() -> None:
    uid = uuid7()
    assert resolve_actor_user_id(SimpleNamespace(user_id=uid)) == uid
    assert resolve_actor_user_id(SimpleNamespace(user_id="not-a-uuid")) is None
    assert resolve_actor_user_id(None) is None

    now = datetime.now(UTC)
    lot_id = uuid7()
    group_id = uuid7()
    veg_id = uuid7()
    for kwargs, expected_kind, expected_id in (
        ({"plant_id": uid}, "plant", uid),
        ({"plant_group_id": group_id}, "plant_group", group_id),
        ({"seed_lot_id": lot_id}, "seed_lot", lot_id),
        ({"vegetative_lot_id": veg_id}, "vegetative_lot", veg_id),
    ):
        row = Identification(
            id=uuid7(),
            botanical_identity_id=uuid7(),
            basis="unknown",
            qualifier="none",
            received_as=False,
            is_backfilled=False,
            created_at=now,
            updated_at=now,
            **kwargs,
        )
        assert identifications_service._target_for_row(row) == (expected_kind, expected_id)

    orphan = Identification(
        id=uuid7(),
        botanical_identity_id=uuid7(),
        basis="unknown",
        qualifier="none",
        received_as=False,
        is_backfilled=False,
        created_at=now,
        updated_at=now,
    )
    with pytest.raises(AssertionError):
        identifications_service._target_for_row(orphan)

    assert identifications_service._advance_timestamp(now, now - timedelta(seconds=5)) > now
    assert identifications_service._advance_timestamp(now, now + timedelta(seconds=5)) == (
        now + timedelta(seconds=5)
    )


def test_service_qualifiers_initial_append_delete_lot_and_has_after() -> None:
    now = datetime.now(UTC)
    plant_id = uuid7()
    ident_id = uuid7()
    other_ident_id = uuid7()

    db = MagicMock()
    db.scalar.return_value = "cf"
    assert (
        identifications_service.current_qualifier_for_target(db, "plant", plant_id)
        is IdentificationQualifier.CF
    )
    db.scalar.return_value = None
    assert (
        identifications_service.current_qualifier_for_target(db, "plant", plant_id)
        is IdentificationQualifier.NONE
    )

    assert identifications_service.current_qualifiers_for_targets(db, "plant", []) == {}
    db.execute.return_value.all.return_value = [(plant_id, "aff")]
    assert identifications_service.current_qualifiers_for_targets(db, "plant", [plant_id]) == {
        plant_id: IdentificationQualifier.AFF
    }

    # create_initial_identification & append_identification_on_update
    initial = identifications_service.create_initial_identification(
        db,
        target_kind="plant",
        target_id=plant_id,
        botanical_identity_id=ident_id,
        basis=IdentificationBasis.RECEIVED_LABEL,
        qualifier=IdentificationQualifier.CF,
        received_as=True,
        created_at=now,
    )
    assert initial.plant_id == plant_id
    assert initial.received_as is True

    db.scalar.return_value = initial
    appended = identifications_service.append_identification_on_update(
        db,
        target_kind="plant",
        target_id=plant_id,
        botanical_identity_id=other_ident_id,
    )
    assert initial.superseded_at is not None
    assert appended.botanical_identity_id == other_ident_id
    assert appended.basis == "unknown"

    identifications_service.delete_identifications_for_vegetative_lot(db, uuid7())
    assert db.execute.called

    # has_identification_after
    db.scalar.side_effect = [1]
    assert identifications_service.has_identification_after(db, "plant", plant_id, now) is False
    db.scalar.side_effect = [2, uuid7()]
    assert identifications_service.has_identification_after(db, "plant", plant_id, now) is True
    db.scalar.side_effect = [2, None]
    assert identifications_service.has_identification_after(db, "plant", plant_id, now) is False


def test_service_list_reidentify_update_and_delete_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    now = datetime.now(UTC)
    user_id = uuid7()
    ident_a = BotanicalIdentity(id=uuid7(), scientific_name="Hoya carnosa")
    ident_b = BotanicalIdentity(id=uuid7(), scientific_name="Hoya australis")
    plant = Plant(
        id=uuid7(),
        botanical_identity_id=ident_a.id,
        lifecycle="active",
        created_at=now,
        updated_at=now,
    )
    row_old = Identification(
        id=uuid7(),
        plant_id=plant.id,
        botanical_identity_id=ident_a.id,
        basis="received_label",
        qualifier="none",
        received_as=True,
        is_backfilled=False,
        superseded_at=now,
        created_at=now,
        updated_at=now,
    )
    row_cur = Identification(
        id=uuid7(),
        plant_id=plant.id,
        botanical_identity_id=ident_b.id,
        determined_by="Dr. Flora",
        determined_on_precision="day",
        determined_on_year=2026,
        determined_on_month=11,
        determined_on_day=2,
        basis="flowers",
        qualifier="cf",
        verification_level=3,
        remarks="Checked umbel",
        received_as=False,
        is_backfilled=False,
        superseded_at=None,
        created_at=now,
        updated_at=now,
    )

    # list_identifications: target not found, missing current, happy path
    db = MagicMock()
    db.scalar.return_value = None
    with pytest.raises(IdentificationNotFoundError) as nf:
        identifications_service.list_identifications(db, "plant", plant.id)
    assert nf.value.code == "plant_not_found"

    db.scalar.return_value = plant
    db.execute.return_value = [(row_old, ident_a, plant.id, "active")]
    with pytest.raises(RuntimeError, match="missing its current"):
        identifications_service.list_identifications(db, "plant", plant.id)

    db.execute.return_value = [
        (row_cur, ident_b, plant.id, "active"),
        (row_old, ident_a, plant.id, "active"),
    ]
    history = identifications_service.list_identifications(db, "plant", plant.id)
    db.execute.return_value = MagicMock()
    assert history.total == 2
    assert history.current.id == row_cur.id
    assert history.current.qualified_display_label == "Hoya cf. australis"
    assert history.current.determined_on == PartialDate(precision="day", year=2026, month=11, day=2)
    assert history.current.can_edit is True
    assert history.current.can_delete is True

    # reidentify: reversed target, missing identity, happy path
    reversed_plant = Plant(
        id=plant.id,
        botanical_identity_id=ident_a.id,
        lifecycle="reversed",
        created_at=now,
        updated_at=now,
    )
    db.scalar.return_value = reversed_plant
    payload = IdentificationCreate(
        botanical_identity_id=ident_b.id,
        basis=IdentificationBasis.FLOWERS,
        qualifier=IdentificationQualifier.CF,
        determined_by="Dr. Flora",
        determined_on=PartialDate(precision="month", year=2026, month=11),
        verification_level=2,
        remarks="Flowers opened",
        received_as=False,
    )
    with pytest.raises(IdentificationConflictError) as rev_err:
        identifications_service.reidentify(db, "plant", plant.id, payload)
    assert rev_err.value.code == "reversed_record_immutable"

    db.scalar.return_value = plant
    monkeypatch.setattr(identifications_service, "get_active_botanical_identity", lambda *_: None)
    with pytest.raises(IdentificationNotFoundError) as id_nf:
        identifications_service.reidentify(db, "plant", plant.id, payload)
    assert id_nf.value.code == "botanical_identity_not_found"

    monkeypatch.setattr(
        identifications_service, "get_active_botanical_identity", lambda *_: ident_b
    )
    db.scalar.side_effect = [plant, row_cur, 3]
    db.execute.return_value.one.return_value = (row_cur, ident_b)
    created_resp = identifications_service.reidentify(
        db, "plant", plant.id, payload, actor_user_id=user_id
    )
    assert created_resp.botanical_identity_id == ident_b.id
    assert plant.botanical_identity_id == ident_b.id

    # update_latest_identification: reversed, not found, superseded, happy path
    row_cur.superseded_at = None
    db.scalar.side_effect = [reversed_plant]
    with pytest.raises(IdentificationConflictError):
        identifications_service.update_latest_identification(
            db, "plant", plant.id, row_cur.id, IdentificationUpdate(remarks="x")
        )

    db.scalar.side_effect = [plant, None]
    with pytest.raises(IdentificationNotFoundError):
        identifications_service.update_latest_identification(
            db, "plant", plant.id, row_cur.id, IdentificationUpdate(remarks="x")
        )

    db.scalar.side_effect = [plant, row_old]
    with pytest.raises(IdentificationConflictError) as imm:
        identifications_service.update_latest_identification(
            db, "plant", plant.id, row_old.id, IdentificationUpdate(remarks="x")
        )
    assert imm.value.code == "identification_immutable"

    db.scalar.side_effect = [plant, row_cur, 2]
    db.execute.return_value.one.return_value = (row_cur, ident_b)
    updated_resp = identifications_service.update_latest_identification(
        db,
        "plant",
        plant.id,
        row_cur.id,
        IdentificationUpdate(
            basis=IdentificationBasis.EXPERT,
            qualifier=IdentificationQualifier.NONE,
            determined_by="Curator",
            determined_on=None,
            verification_level=4,
            remarks="Verified",
            received_as=True,
        ),
    )
    assert updated_resp.basis is IdentificationBasis.EXPERT
    assert row_cur.determined_on_precision is None

    # delete_latest_identification: reversed, not found, superseded, backfilled, sole, happy path
    db.scalar.side_effect = [reversed_plant]
    with pytest.raises(IdentificationConflictError):
        identifications_service.delete_latest_identification(db, "plant", plant.id, row_cur.id)

    db.scalar.side_effect = [plant, None]
    with pytest.raises(IdentificationNotFoundError):
        identifications_service.delete_latest_identification(db, "plant", plant.id, row_cur.id)

    db.scalar.side_effect = [plant, row_old]
    with pytest.raises(IdentificationConflictError) as del_imm:
        identifications_service.delete_latest_identification(db, "plant", plant.id, row_old.id)
    assert del_imm.value.code == "identification_immutable"

    row_backfilled = Identification(
        id=uuid7(),
        plant_id=plant.id,
        botanical_identity_id=ident_a.id,
        basis="unknown",
        qualifier="none",
        received_as=False,
        is_backfilled=True,
        superseded_at=None,
        created_at=now,
        updated_at=now,
    )
    db.scalar.side_effect = [plant, row_backfilled]
    with pytest.raises(IdentificationConflictError) as del_bf:
        identifications_service.delete_latest_identification(
            db, "plant", plant.id, row_backfilled.id
        )
    assert del_bf.value.code == "cannot_delete_backfilled_identification"

    db.scalar.side_effect = [plant, row_cur, None]
    with pytest.raises(IdentificationConflictError) as del_only:
        identifications_service.delete_latest_identification(db, "plant", plant.id, row_cur.id)
    assert del_only.value.code == "cannot_delete_only_identification"

    db.scalar.side_effect = [plant, row_cur, row_old]
    identifications_service.delete_latest_identification(db, "plant", plant.id, row_cur.id)
    assert row_old.superseded_at is None
    assert plant.botanical_identity_id == ident_a.id


def test_identification_api_handlers_and_error_translation(monkeypatch: pytest.MonkeyPatch) -> None:
    record_id = uuid7()
    ident_id = uuid7()
    actor = SimpleNamespace(owner=True, user_id=uuid7())
    db = MagicMock()

    routes = {
        route.operation_id: route.endpoint
        for route in identifications_api.plants_identifications_router.routes
        if isinstance(route, APIRoute) and route.operation_id is not None
    }
    fake_history = MagicMock()
    fake_entry = SimpleNamespace(id=ident_id)

    monkeypatch.setattr(identifications_api, "list_identifications", lambda *_: fake_history)
    assert routes["listPlantIdentifications"](record_id, actor, db) is fake_history

    monkeypatch.setattr(
        identifications_api,
        "list_identifications",
        lambda *_: (_ for _ in ()).throw(IdentificationNotFoundError("plant_not_found", "Missing")),
    )
    with pytest.raises(HTTPException) as err_404:
        routes["listPlantIdentifications"](record_id, actor, db)
    assert err_404.value.status_code == 404

    resp = Response()
    monkeypatch.setattr(identifications_api, "reidentify", lambda *_a, **_kw: fake_entry)
    payload = IdentificationCreate(botanical_identity_id=uuid7())
    assert routes["createPlantIdentification"](record_id, payload, resp, actor, db) is fake_entry
    assert resp.headers["Location"] == f"/api/v1/plants/{record_id}/identifications/{ident_id}"

    monkeypatch.setattr(
        identifications_api,
        "reidentify",
        lambda *_a, **_kw: (_ for _ in ()).throw(
            IdentificationConflictError("reversed_record_immutable", "Reversed")
        ),
    )
    with pytest.raises(HTTPException) as err_409:
        routes["createPlantIdentification"](record_id, payload, Response(), actor, db)
    assert err_409.value.status_code == 409

    monkeypatch.setattr(
        identifications_api, "update_latest_identification", lambda *_a, **_kw: fake_entry
    )
    assert (
        routes["updatePlantIdentification"](
            record_id, ident_id, IdentificationUpdate(remarks="ok"), actor, db
        )
        is fake_entry
    )
    monkeypatch.setattr(
        identifications_api,
        "update_latest_identification",
        lambda *_a, **_kw: (_ for _ in ()).throw(
            IdentificationConflictError("identification_immutable", "Old")
        ),
    )
    with pytest.raises(HTTPException) as err_patch:
        routes["updatePlantIdentification"](
            record_id, ident_id, IdentificationUpdate(remarks="ok"), actor, db
        )
    assert err_patch.value.status_code == 409

    monkeypatch.setattr(
        identifications_api, "delete_latest_identification", lambda *_a, **_kw: None
    )
    del_resp = routes["deletePlantIdentification"](record_id, ident_id, actor, db)
    assert del_resp.status_code == 204
    monkeypatch.setattr(
        identifications_api,
        "delete_latest_identification",
        lambda *_a, **_kw: (_ for _ in ()).throw(
            IdentificationConflictError("cannot_delete_only_identification", "Only")
        ),
    )
    with pytest.raises(HTTPException) as err_del:
        routes["deletePlantIdentification"](record_id, ident_id, actor, db)
    assert err_del.value.status_code == 409

    # Unused imports keep PlantGroup/SeedLot covered if referenced; verify target kwargs too.
    assert PlantGroup.__tablename__ == "plant_groups"
    assert SeedLot.__tablename__ == "seed_lots"


def test_sp_qualifier_requires_genus_level_identity() -> None:
    fits = identifications_service.require_qualifier_fits_identity
    for name in ("Hoya", "Hoya sp.", "Hoya spp.", "Hoya sp"):
        fits(IdentificationQualifier.SP, name)
    for qualifier in (
        IdentificationQualifier.NONE,
        IdentificationQualifier.CF,
        IdentificationQualifier.AFF,
        IdentificationQualifier.PROVISIONAL,
    ):
        fits(qualifier, "Hoya australis")
    for name in ("Hoya australis", "Hoya australis subsp. tenuipes", "  "):
        with pytest.raises(IdentificationValidationError) as error:
            fits(IdentificationQualifier.SP, name)
        assert error.value.code == "sp_requires_genus_identity"


def test_identification_api_translates_validation_error_to_422(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    routes = {
        route.operation_id: route.endpoint
        for route in identifications_api.plants_identifications_router.routes
        if isinstance(route, APIRoute) and route.operation_id is not None
    }
    monkeypatch.setattr(
        identifications_api,
        "reidentify",
        lambda *_a, **_kw: (_ for _ in ()).throw(
            IdentificationValidationError("sp_requires_genus_identity", "Genus only")
        ),
    )
    actor = SimpleNamespace(owner=True, user_id=uuid7())
    with pytest.raises(HTTPException) as error:
        routes["createPlantIdentification"](
            uuid7(),
            IdentificationCreate(botanical_identity_id=uuid7(), qualifier="sp"),
            Response(),
            actor,
            MagicMock(),
        )
    assert error.value.status_code == 422
    detail: object = error.value.detail
    assert detail == {"code": "sp_requires_genus_identity", "message": "Genus only"}
