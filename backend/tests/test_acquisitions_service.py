"""ACQUISITION-001 service and endpoint logic with a mocked session (no database)."""

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock, patch
from uuid import UUID, uuid7

import pytest
from fastapi import HTTPException, Response
from fastapi.routing import APIRoute
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from florabase.acquisitions import api, service
from florabase.acquisitions.http import acquisition_errors, http_error
from florabase.acquisitions.model import Acquisition
from florabase.acquisitions.schemas import AcquisitionCreate, AcquisitionUpdate

NOW = datetime(2026, 12, 1, tzinfo=UTC)


def _session() -> Any:
    return MagicMock(spec=Session)


def _acquisition(**values: Any) -> Acquisition:
    defaults: dict[str, Any] = {
        "id": uuid7(),
        "accession_number": "2026-0001",
        "provenance_type": "W",
        "received_on_precision": "month",
        "received_on_year": 2026,
        "received_on_month": 5,
        "received_on_day": None,
        "collector": "A. Collector",
        "collector_number": "AC 1",
        "permit_reference": None,
        "notes": None,
        "created_at": NOW,
        "updated_at": NOW,
    }
    return Acquisition(**{**defaults, **values})


def _scalar_once(result: Any) -> MagicMock:
    execute = MagicMock()
    execute.scalar_one.return_value = result
    return execute


def test_allocate_skips_numbers_already_used_by_hand() -> None:
    database = _session()
    database.execute.side_effect = [_scalar_once(1), _scalar_once(2)]
    database.scalar.side_effect = [uuid7(), None]
    assert service.allocate_accession(database, "{year}-{seq:03}", 2026) == "2026-002"
    assert database.execute.call_args_list[0].args[1] == {"scope_year": 2026}


def test_allocate_without_year_uses_scope_zero_and_refuses_overlong_numbers() -> None:
    database = _session()
    database.execute.return_value = _scalar_once(7)
    database.scalar.return_value = None
    assert service.allocate_accession(database, "ACC-{seq}", 2026) == "ACC-7"
    assert database.execute.call_args.args[1] == {"scope_year": 0}
    with pytest.raises(service.AcquisitionConflictError) as refused:
        service.allocate_accession(database, "X" * 63 + "{seq:09}", 2026)
    assert refused.value.code == "accession_allocation_failed"


def test_preview_without_template_and_with_a_taken_next_number() -> None:
    database = _session()
    database.scalar.return_value = None
    assert service.preview(database).next_accession_number is None
    database.scalar.side_effect = ["{seq:02}", 4, uuid7(), None]
    preview = service.preview(database)
    assert (preview.template, preview.next_accession_number) == ("{seq:02}", "06")


def test_create_uses_typed_number_template_or_refuses_a_duplicate() -> None:
    database = _session()
    database.scalar.return_value = None
    typed = service.create_acquisition(
        database,
        AcquisitionCreate(accession_number="AB-1", provenance_type="G"),
        actor_user_id=None,
    )
    assert (typed.accession_number, typed.provenance_type) == ("AB-1", "G")
    database.add.assert_called_once()

    with patch.object(service, "allocate_accession", return_value="2025-0001") as allocate:
        database.scalar.return_value = "{year}-{seq:04}"
        allocated = service.create_acquisition(
            database,
            AcquisitionCreate.model_validate(
                {"provenance_type": "W", "received_on": {"precision": "year", "year": 2025}}
            ),
            actor_user_id=None,
        )
    assert allocated.accession_number == "2025-0001"
    assert allocate.call_args.args[1:] == ("{year}-{seq:04}", 2025)
    assert allocated.received_on_year == 2025

    database.scalar.return_value = uuid7()
    with pytest.raises(service.AcquisitionConflictError) as taken:
        service.create_acquisition(
            database, AcquisitionCreate(accession_number="AB-1"), actor_user_id=None
        )
    assert taken.value.code == "accession_number_taken"


def test_update_refuses_a_number_used_elsewhere_and_writes_fields() -> None:
    database = _session()
    current = _acquisition()
    database.scalar.side_effect = [current, None]
    updated = service.update_acquisition(
        database,
        current.id,
        AcquisitionUpdate(accession_number="NEW-1", provenance_type="Z", notes="Kept"),
    )
    assert (updated.accession_number, updated.provenance_type, updated.notes) == (
        "NEW-1",
        "Z",
        "Kept",
    )
    assert updated.received_on_year is None
    database.scalar.side_effect = [current, uuid7()]
    with pytest.raises(service.AcquisitionConflictError):
        service.update_acquisition(database, current.id, AcquisitionUpdate(accession_number="X"))
    database.scalar.side_effect = [None]
    with pytest.raises(service.AcquisitionNotFoundError):
        service.update_acquisition(database, uuid7(), AcquisitionUpdate())


def test_delete_is_refused_while_any_material_is_linked() -> None:
    database = _session()
    current = _acquisition()
    database.scalar.return_value = current
    database.execute.side_effect = [[(current.id, 2)], [], [], []]
    with pytest.raises(service.AcquisitionConflictError) as refused:
        service.delete_acquisition(database, current.id)
    assert refused.value.code == "acquisition_in_use"
    database.execute.side_effect = [[], [], [], []]
    service.delete_acquisition(database, current.id)
    database.delete.assert_called_once_with(current)


def test_responses_list_and_detail_shape() -> None:
    database = _session()
    current = _acquisition(received_on_precision=None, received_on_year=None)
    dated = _acquisition(accession_number=None, provenance_type="U")
    database.execute.return_value = [
        (dated.id, "seed_lot", "Seeds", "Gentiana lutea", None, NOW, uuid7())
    ]
    rows = service.responses(database, [current, dated])
    assert rows[0].received_on is None
    assert rows[1].received_on is not None
    assert rows[1].received_on.month == 5
    assert rows[0].material_count == 0
    assert (rows[0].material_counts, rows[0].material_names) == ({}, [])
    assert rows[1].material_count == 1
    assert rows[1].material_counts == {"seed_lot": 1}
    assert rows[1].material_names == ["Seeds"]

    database.reset_mock()
    assert service.responses(database, []) == []
    database.execute.assert_not_called()

    database = _session()
    database.execute.return_value = []
    database.scalar.return_value = 1
    database.scalars.return_value.all.return_value = [current]
    listed = service.list_acquisitions(
        database, query=" AC ", provenance_type="W", offset=0, limit=10
    )
    assert listed.total == 1
    assert listed.items[0].id == current.id
    assert listed.items[0].material_counts == {}

    identity = uuid7()
    record = uuid7()
    database.execute.side_effect = [
        [(current.id, record, "Seeds", "active", identity, "Gentiana lutea", None)],
        [],
        [],
        [],
        [(current.id, "plant", "Seeds", "Gentiana lutea", None, NOW, record)],
    ]
    found = service.detail(database, current)
    assert [(item.kind, item.label) for item in found.materials] == [
        (service.MATERIAL_KINDS[0], "Seeds")
    ]
    assert found.material_counts == {"plant": 1}
    assert found.material_names == ["Seeds"]


def test_material_summaries_are_one_query_with_counts_and_first_two_names() -> None:
    database = _session()
    first = _acquisition()
    second = _acquisition()
    record = uuid7()
    database.execute.return_value = [
        (first.id, "seed_lot", None, "Gentiana lutea", None, NOW, record),
        (first.id, "seed_lot", "Ridge seeds", "Gentiana lutea", None, NOW, record),
        (
            first.id,
            "plant",
            "Okra Burgundy",
            "Abelmoschus esculentus",
            "Burgundy",
            NOW,
            record,
        ),
        (second.id, "vegetative_lot", "Cutting", "Pelargonium", None, NOW, record),
    ]
    rows = service.responses(database, [first, second])
    assert database.execute.call_count == 1
    assert rows[0].material_count == 3
    assert rows[0].material_counts == {"seed_lot": 2, "plant": 1}
    assert rows[0].material_names == ["Gentiana lutea", "Ridge seeds"]
    assert rows[1].material_count == 1
    assert rows[1].material_counts == {"vegetative_lot": 1}
    assert rows[1].material_names == ["Cutting"]


def _record(**values: Any) -> SimpleNamespace:
    return SimpleNamespace(acquisition_id=None, updated_at=None, **values)


def test_link_moves_refuses_derived_and_unlink_checks_the_link() -> None:
    database = _session()
    acquisition_id = uuid7()
    record = _record(producer_plant_id=None, producer_plant_group_id=None)
    database.scalar.side_effect = [_acquisition(id=acquisition_id), record]
    service.link(database, acquisition_id, "seed_lot", uuid7())
    assert record.acquisition_id == acquisition_id

    derived = _record(producer_plant_id=uuid7(), producer_plant_group_id=None)
    database.scalar.side_effect = [_acquisition(id=acquisition_id), derived]
    with pytest.raises(service.AcquisitionConflictError) as refused:
        service.link(database, acquisition_id, "seed_lot", uuid7())
    assert refused.value.code == "acquisition_on_derived_record"

    database.scalar.side_effect = [_acquisition(id=acquisition_id), None]
    with pytest.raises(service.AcquisitionNotFoundError) as missing:
        service.link(database, acquisition_id, "plant_group", uuid7())
    assert missing.value.code == "plant_group_not_found"

    database.scalar.side_effect = [_acquisition(id=acquisition_id), record]
    service.unlink(database, acquisition_id, "seed_lot", uuid7())
    assert record.acquisition_id is None
    database.scalar.side_effect = [_acquisition(id=acquisition_id), record]
    with pytest.raises(service.AcquisitionConflictError) as not_linked:
        service.unlink(database, acquisition_id, "seed_lot", uuid7())
    assert not_linked.value.code == "acquisition_not_linked"


def test_attach_on_create_and_the_update_refusal() -> None:
    database = _session()
    record = _record(mother_plant_id=None, mother_plant_group_id=None)
    service.attach_on_create(
        database,
        "vegetative_lot",
        cast(Any, record),
        acquisition_id=None,
        acquisition=None,
        actor_user_id=None,
    )
    database.flush.assert_not_called()
    existing = _acquisition()
    database.scalar.return_value = existing
    service.attach_on_create(
        database,
        "vegetative_lot",
        cast(Any, record),
        acquisition_id=existing.id,
        acquisition=None,
        actor_user_id=None,
    )
    assert record.acquisition_id == existing.id
    created = _acquisition()
    with patch.object(service, "create_acquisition", return_value=created):
        database.scalar.return_value = created
        service.attach_on_create(
            database,
            "vegetative_lot",
            cast(Any, record),
            acquisition_id=None,
            acquisition=AcquisitionCreate(provenance_type="W"),
            actor_user_id=None,
        )
    assert record.acquisition_id == created.id
    derived = _record(mother_plant_id=uuid7(), mother_plant_group_id=None)
    with pytest.raises(service.AcquisitionConflictError):
        service.attach_on_create(
            database,
            "vegetative_lot",
            cast(Any, derived),
            acquisition_id=existing.id,
            acquisition=None,
            actor_user_id=None,
        )
    service.refuse_derived_while_linked(None, True)
    service.refuse_derived_while_linked(uuid7(), False)
    with pytest.raises(service.AcquisitionConflictError):
        service.refuse_derived_while_linked(uuid7(), True)


def test_http_translation_and_context_manager() -> None:
    assert http_error(service.AcquisitionNotFoundError()).status_code == 404
    conflict = http_error(service.in_use())
    assert conflict.status_code == 409
    assert cast(Any, conflict.detail) == {
        "code": "acquisition_in_use",
        "message": service.in_use().message,
    }
    with pytest.raises(HTTPException), acquisition_errors():
        raise service.on_derived_record()
    with pytest.raises(ValueError, match="untouched"), acquisition_errors():
        raise ValueError("untouched")


def _actor(owner: bool = True) -> Any:
    return SimpleNamespace(user_id=uuid7(), owner=owner)


def test_endpoints_delegate_and_require_the_owner() -> None:
    database = _session()
    current = _acquisition()
    detail = MagicMock(name="detail")
    with (
        patch.object(service, "list_acquisitions", return_value="listed") as listed,
        patch.object(service, "preview", return_value="preview"),
        patch.object(service, "create_acquisition", return_value=current),
        patch.object(service, "update_acquisition", return_value=current),
        patch.object(service, "delete_acquisition") as deleted,
        patch.object(service, "require", return_value=current),
        patch.object(service, "detail", return_value=detail),
        patch.object(service, "link") as linked,
        patch.object(service, "unlink") as unlinked,
    ):
        listed_result: Any = api.list_all(_actor(), database, q="x", provenance_type="W")
        assert listed_result == "listed"
        assert listed.call_args.kwargs == {
            "query": "x",
            "provenance_type": "W",
            "offset": 0,
            "limit": 50,
        }
        preview_result: Any = api.accession_preview(_actor(), database)
        assert preview_result == "preview"
        response = Response()
        assert api.create(AcquisitionCreate(), response, _actor(), database) is detail
        assert response.headers["Location"] == f"/api/v1/acquisitions/{current.id}"
        assert api.read(current.id, _actor(), database) is detail
        assert api.update(current.id, AcquisitionUpdate(), _actor(), database) is detail
        assert api.delete(current.id, _actor(), database).status_code == 204
        deleted.assert_called_once()
        endpoints = [
            route.endpoint
            for route in api.router.routes
            if isinstance(route, APIRoute) and "plants" in route.path
        ]
        record_id = UUID(int=1)
        for endpoint in endpoints:
            assert endpoint(current.id, record_id, _actor(), database) is detail
        assert linked.call_count == 1
        assert unlinked.call_count == 1
        with pytest.raises(HTTPException) as forbidden:
            api.delete(current.id, _actor(owner=False), database)
        assert forbidden.value.status_code == 403


def _unique_violation(constraint: str) -> IntegrityError:
    orig = SimpleNamespace(diag=SimpleNamespace(constraint_name=constraint))
    return IntegrityError("INSERT", {}, cast(Any, orig))


def test_a_concurrent_unique_violation_on_the_number_is_a_conflict() -> None:
    database = _session()
    database.scalar.return_value = None
    database.flush.side_effect = _unique_violation(service.UNIQUE_ACCESSION_INDEX)
    with pytest.raises(service.AcquisitionConflictError) as taken:
        service.create_acquisition(
            database, AcquisitionCreate(accession_number="AB-1"), actor_user_id=None
        )
    assert taken.value.code == "accession_number_taken"
    database.flush.side_effect = _unique_violation("some_other_constraint")
    with pytest.raises(IntegrityError):
        service.create_acquisition(
            database, AcquisitionCreate(accession_number="AB-2"), actor_user_id=None
        )
