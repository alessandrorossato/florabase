"""Unit tests for ENTRY-FLOW-001 acquisition schemas and API-001 internal classification."""

from uuid import uuid7

import pytest
from pydantic import ValidationError

from florabase.api.stability import is_stable_operation
from florabase.entry.schemas import (
    EntryAcquireRequest,
    EntryAcquisitionChoice,
    EntryOrderChoice,
    EntrySupplierChoice,
)


def _existing_identity() -> dict[str, object]:
    return {"existing_id": str(uuid7())}


def test_entry_acquire_is_classified_internal() -> None:
    assert not is_stable_operation("entryAcquire")


def test_choice_models_require_exactly_one_branch() -> None:
    with pytest.raises(ValidationError, match="supplier_choice"):
        EntrySupplierChoice()
    with pytest.raises(ValidationError, match="supplier_choice"):
        EntrySupplierChoice.model_validate(
            {"existing_id": str(uuid7()), "new": {"name": "Nursery", "kind": "nursery"}}
        )

    with pytest.raises(ValidationError, match="order_choice"):
        EntryOrderChoice()
    with pytest.raises(ValidationError, match="order_choice"):
        EntryOrderChoice.model_validate({"existing_id": str(uuid7()), "new": {}})

    with pytest.raises(ValidationError, match="acquisition_choice"):
        EntryAcquisitionChoice()
    with pytest.raises(ValidationError, match="acquisition_choice"):
        EntryAcquisitionChoice.model_validate({"existing_id": str(uuid7()), "new": {}})


def test_seed_lot_valid_with_new_supplier_order_and_acquisition() -> None:
    req = EntryAcquireRequest.model_validate(
        {
            "identity": _existing_identity(),
            "supplier": {"new": {"name": "Alpine Seeds", "kind": "seller"}},
            "order": {
                "new": {
                    "order_reference": "ORD-2026-1",
                    "total_price": "24.50",
                    "currency": "EUR",
                }
            },
            "acquisition": {"new": {"accession_number": "2026-0001", "provenance_type": "G"}},
            "material": {
                "kind": "seed_lot",
                "source_kind": "purchased",
                "label": "Packet A",
                "quantity": {"kind": "seed_count", "value": "30", "is_approximate": True},
            },
        }
    )
    assert req.material.kind == "seed_lot"
    assert req.supplier is not None
    assert req.supplier.new is not None
    assert req.order is not None
    assert req.order.new is not None
    assert req.acquisition is not None
    assert req.acquisition.new is not None


def test_order_rejected_for_plant_and_plant_group() -> None:
    for kind in ("plant", "plant_group"):
        with pytest.raises(ValidationError, match="only seed lots and vegetative lots"):
            EntryAcquireRequest.model_validate(
                {
                    "identity": _existing_identity(),
                    "order": {"existing_id": str(uuid7())},
                    "material": {"kind": kind, "direct_origin_kind": "purchased"},
                }
            )


def test_order_rejected_for_non_purchased_source_kind() -> None:
    for source_kind in ("unknown", "gift_exchange", "self_collected", "other"):
        with pytest.raises(ValidationError, match="only purchased or purchased-fruit seed lots"):
            EntryAcquireRequest.model_validate(
                {
                    "identity": _existing_identity(),
                    "order": {"new": {"order_reference": "X"}},
                    "material": {"kind": "seed_lot", "source_kind": source_kind},
                }
            )
    with pytest.raises(ValidationError, match="only purchased cuttings"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "order": {"new": {"order_reference": "X"}},
                "material": {
                    "kind": "vegetative_lot",
                    "material_type": "stem_cutting",
                    "source_kind": "gift_exchange",
                },
            }
        )


def test_seed_lot_rejects_collection_produced_zero_quantity_and_stray_detail() -> None:
    with pytest.raises(ValidationError, match="collection-produced"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {"kind": "seed_lot", "source_kind": "collection_produced"},
            }
        )
    with pytest.raises(ValidationError, match="zero quantity"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {
                    "kind": "seed_lot",
                    "quantity": {"kind": "seed_count", "value": "0", "is_approximate": False},
                },
            }
        )
    with pytest.raises(ValidationError, match="source_detail"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {
                    "kind": "seed_lot",
                    "source_kind": "purchased",
                    "source_detail": "unexpected",
                },
            }
        )


def test_plant_group_rejects_zero_quantity_and_extra_fields() -> None:
    with pytest.raises(ValidationError, match="at least one plant"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {
                    "kind": "plant_group",
                    "quantity": {"value": 0, "is_approximate": False},
                },
            }
        )
    with pytest.raises(ValidationError):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "unexpected": True,
                "material": {"kind": "plant"},
            }
        )


def test_vegetative_lot_rejects_collection_produced_and_stray_detail() -> None:
    with pytest.raises(ValidationError):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {
                    "kind": "vegetative_lot",
                    "material_type": "stem_cutting",
                    "source_kind": "collection_produced",
                },
            }
        )
    with pytest.raises(ValidationError, match="source_detail"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {
                    "kind": "vegetative_lot",
                    "material_type": "stem_cutting",
                    "source_kind": "purchased",
                    "source_detail": "unexpected",
                },
            }
        )


def test_order_price_and_currency_paired_validation() -> None:
    with pytest.raises(ValidationError, match="Total price and currency"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "order": {"new": {"total_price": "12.00"}},
                "material": {"kind": "seed_lot", "source_kind": "purchased"},
            }
        )


def test_schema_edge_cases_and_direct_origin_detail() -> None:
    with pytest.raises(ValidationError, match="direct_origin_detail"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {
                    "kind": "plant",
                    "direct_origin_kind": "purchased",
                    "direct_origin_detail": "unexpected",
                },
            }
        )
    with pytest.raises(ValidationError, match="direct_origin_detail"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {
                    "kind": "plant_group",
                    "direct_origin_kind": "purchased",
                    "direct_origin_detail": "unexpected",
                },
            }
        )
    with pytest.raises(ValidationError, match="unit"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "material": {
                    "kind": "seed_lot",
                    "quantity": {"kind": "weight", "value": "2.5", "is_approximate": False},
                },
            }
        )
    with pytest.raises(ValidationError, match="currency"):
        EntryAcquireRequest.model_validate(
            {
                "identity": _existing_identity(),
                "supplier": {"new": {"name": "Nordic Seeds", "kind": "nursery"}},
                "order": {"new": {"currency": "eur", "total_price": "10.00"}},
                "material": {"kind": "seed_lot", "source_kind": "purchased"},
            }
        )
    req = EntryAcquireRequest.model_validate(
        {
            "identity": _existing_identity(),
            "supplier": {"new": {"name": "Nordic Seeds", "kind": "nursery"}},
            "order": {
                "new": {
                    "currency": "EUR",
                    "total_price": "10.00",
                    "order_reference": "  ORD-42  ",
                    "notes": "  spring packet  ",
                }
            },
            "material": {"kind": "seed_lot", "source_kind": "purchased"},
        }
    )
    assert req.order is not None
    assert req.order.new is not None
    assert req.order.new.currency == "EUR"
    assert req.order.new.order_reference == "ORD-42"
    assert req.order.new.notes == "spring packet"


def test_entry_service_orchestrates_all_material_kinds_and_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace
    from typing import Any, cast

    from sqlalchemy.orm import Session

    from florabase.acquisitions import service as acquisitions_service
    from florabase.entry import service as entry_service
    from florabase.orders.model import Order
    from florabase.suppliers.model import Supplier
    from florabase.taxonomy.source import WfoSource

    identity_id = uuid7()
    supplier_id = uuid7()
    order_id = uuid7()
    other_supplier_id = uuid7()
    acq_id = uuid7()

    class FakeSession:
        def __init__(self, store: dict[tuple[type[Any], object], Any]) -> None:
            self._store = store

        def get(self, model: type[Any], key: object) -> Any:
            return self._store.get((model, key))

    resolved = SimpleNamespace(
        identity=SimpleNamespace(
            id=identity_id,
            scientific_name="Acer palmatum",
            cultivar_name=None,
            cultivar_group=None,
        ),
        created=True,
        wfo_linked=True,
    )
    monkeypatch.setattr(entry_service, "resolve_identity", lambda *_a, **_k: resolved)
    monkeypatch.setattr(
        entry_service,
        "create_supplier",
        lambda *_a, **_k: SimpleNamespace(id=supplier_id),
    )
    monkeypatch.setattr(
        entry_service,
        "create_order",
        lambda *_a, **_k: SimpleNamespace(id=order_id),
    )

    def make_rec() -> SimpleNamespace:
        return SimpleNamespace(id=uuid7(), acquisition_id=None)

    monkeypatch.setattr(entry_service, "create_seed_lot", lambda *_a, **_k: make_rec())
    monkeypatch.setattr(entry_service, "create_plant", lambda *_a, **_k: make_rec())
    monkeypatch.setattr(entry_service, "create_plant_group", lambda *_a, **_k: make_rec())
    monkeypatch.setattr(entry_service, "create_lot", lambda *_a, **_k: make_rec())

    def fake_attach(_db: Any, _kind: Any, record: Any, **_k: Any) -> None:
        record.acquisition_id = acq_id

    monkeypatch.setattr(acquisitions_service, "attach_on_create", fake_attach)

    db = cast(
        Session,
        FakeSession(
            {
                (Supplier, supplier_id): SimpleNamespace(id=supplier_id),
                (Order, order_id): SimpleNamespace(id=order_id, supplier_id=supplier_id),
            }
        ),
    )
    source = cast(WfoSource, object())

    for payload_dict in (
        {
            "identity": _existing_identity(),
            "supplier": {"new": {"name": "Seeds Co", "kind": "seller"}},
            "order": {"new": {"order_reference": "O-1"}},
            "acquisition": {"new": {"provenance_type": "G"}},
            "material": {"kind": "seed_lot", "source_kind": "purchased"},
        },
        {
            "identity": _existing_identity(),
            "supplier": {"existing_id": str(supplier_id)},
            "material": {"kind": "plant"},
        },
        {
            "identity": _existing_identity(),
            "material": {"kind": "plant_group"},
        },
        {
            "identity": _existing_identity(),
            "order": {"existing_id": str(order_id)},
            "material": {
                "kind": "vegetative_lot",
                "material_type": "stem_cutting",
                "source_kind": "purchased",
            },
        },
    ):
        req = EntryAcquireRequest.model_validate(payload_dict)
        res = entry_service.entry_acquire(db, req, source)
        assert res.record_kind == req.material.kind
        assert res.identity_id == identity_id

    # Missing supplier -> 404
    with pytest.raises(entry_service.EntryError) as missing_sup:
        entry_service.entry_acquire(
            db,
            EntryAcquireRequest.model_validate(
                {
                    "identity": _existing_identity(),
                    "supplier": {"existing_id": str(uuid7())},
                    "material": {"kind": "plant"},
                }
            ),
            source,
        )
    assert missing_sup.value.status == 404

    # Missing order -> 404
    with pytest.raises(entry_service.EntryError) as missing_ord:
        entry_service.entry_acquire(
            db,
            EntryAcquireRequest.model_validate(
                {
                    "identity": _existing_identity(),
                    "order": {"existing_id": str(uuid7())},
                    "material": {"kind": "seed_lot", "source_kind": "purchased"},
                }
            ),
            source,
        )
    assert missing_ord.value.status == 404

    # Order / supplier mismatch -> 409
    db_conflict = cast(
        Session,
        FakeSession(
            {
                (Supplier, other_supplier_id): SimpleNamespace(id=other_supplier_id),
                (Order, order_id): SimpleNamespace(id=order_id, supplier_id=supplier_id),
            }
        ),
    )
    with pytest.raises(entry_service.EntryError) as conflict:
        entry_service.entry_acquire(
            db_conflict,
            EntryAcquireRequest.model_validate(
                {
                    "identity": _existing_identity(),
                    "supplier": {"existing_id": str(other_supplier_id)},
                    "order": {"existing_id": str(order_id)},
                    "material": {"kind": "seed_lot", "source_kind": "purchased"},
                }
            ),
            source,
        )
    assert conflict.value.status == 409


def test_entry_api_sets_location_and_maps_domain_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace
    from typing import Any, cast

    from fastapi import HTTPException, Response
    from sqlalchemy.orm import Session

    from florabase.acquisitions.service import AcquisitionConflictError, AcquisitionNotFoundError
    from florabase.auth.dependencies import AuthenticatedActor
    from florabase.entry import api as entry_api
    from florabase.entry.schemas import EntryAcquireResponse
    from florabase.entry.service import EntryError
    from florabase.locations.service import LocationNotFoundError
    from florabase.orders.service import OrderError
    from florabase.taxonomy.service import TaxonomyConflictError, TaxonomyNotFoundError
    from florabase.taxonomy.source import SourceUnavailableError, WfoSource

    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner",
        owner=True,
        session=cast(Any, SimpleNamespace(id=uuid7())),
    )
    req = EntryAcquireRequest.model_validate(
        {"identity": _existing_identity(), "material": {"kind": "plant"}}
    )
    rec_id = uuid7()
    sample_res = EntryAcquireResponse(
        record_kind="plant",
        record_id=rec_id,
        identity_id=uuid7(),
        identity_display_label="Rosa canina",
        identity_created=False,
        wfo_linked=False,
        supplier_id=None,
        supplier_created=False,
        order_id=None,
        order_created=False,
        acquisition_id=None,
        acquisition_created=False,
    )
    monkeypatch.setattr(entry_api, "entry_acquire", lambda *_a, **_k: sample_res)
    resp = Response()
    out = entry_api.acquire_entry(
        req,
        resp,
        cast(Session, object()),
        actor,
        cast(WfoSource, object()),
    )
    assert out == sample_res
    assert resp.headers["Location"] == f"/api/v1/plants/{rec_id}"

    cases: list[tuple[Exception, int]] = [
        (EntryError(409, "order_supplier_conflict", "conflict"), 409),
        (OrderError("invalid_order", "bad order", 422), 422),
        (AcquisitionNotFoundError("acquisition_not_found", "missing"), 404),
        (LocationNotFoundError("missing location"), 404),
        (AcquisitionConflictError("accession_conflict", "dup"), 409),
        (SourceUnavailableError("offline"), 503),
        (TaxonomyNotFoundError("no taxon"), 404),
        (TaxonomyConflictError("stale"), 409),
    ]
    for exc, expected_status in cases:

        def _raise(*_a: Any, _exc: Exception = exc, **_k: Any) -> EntryAcquireResponse:
            raise _exc

        monkeypatch.setattr(entry_api, "entry_acquire", _raise)
        with pytest.raises(HTTPException) as err:
            entry_api.acquire_entry(
                req,
                Response(),
                cast(Session, object()),
                actor,
                cast(WfoSource, object()),
            )
        assert err.value.status_code == expected_status
