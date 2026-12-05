"""Contract and unit tests for guarded material record deletion (RECORD-DELETE-001)."""

from __future__ import annotations

import logging
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import HTTPException

import florabase.main  # noqa: F401 - ensure every ORM model is registered on Base.metadata
from florabase.db.base import Base
from florabase.lineage import deletion
from florabase.lineage.deletion import (
    BLOCKER_REGISTRY,
    MATERIAL_MODELS,
    MATERIAL_TABLES,
    OWNED_DELETE_ALLOWLIST,
    MaterialDeleteBlocker,
    MaterialHasDependentsError,
    MaterialKind,
    MaterialNotFoundError,
    delete_material_record,
    material_delete_conflict_http,
)


def test_every_material_fk_is_registered_or_allowlisted() -> None:
    """R2: every FK targeting a material table must be guarded or explicitly allowlisted."""
    table_to_kind = {table_name: kind for kind, (_, table_name, _) in MATERIAL_MODELS.items()}

    # Allowlist must strictly contain only initial identification rows.
    assert {table for _, table, _ in OWNED_DELETE_ALLOWLIST} == {"identifications"}

    covered_by_registry: set[tuple[str, str, str]] = set()
    for kind, specs in BLOCKER_REGISTRY.items():
        target_table = MATERIAL_MODELS[kind][1]
        for spec in specs:
            for child_table, child_col in spec.covered_fks:
                covered_by_registry.add((target_table, child_table, child_col))

    missing: list[tuple[str, str, str, str | None]] = []
    discovered: set[tuple[str, str, str]] = set()
    for table_name, table in sorted(Base.metadata.tables.items()):
        for fk in table.foreign_keys:
            target_table = fk.column.table.name
            if target_table not in MATERIAL_TABLES:
                continue
            key = (target_table, table_name, fk.parent.name)
            discovered.add(key)
            if key not in covered_by_registry and key not in OWNED_DELETE_ALLOWLIST:
                missing.append((target_table, table_name, fk.parent.name, fk.ondelete))

    assert not missing, f"Unregistered material FKs (add to BLOCKER_REGISTRY): {missing}"
    # Every registered FK must actually exist in metadata (no stale entries).
    stale = covered_by_registry - discovered
    assert not stale, f"Stale FKs in BLOCKER_REGISTRY: {stale}"
    # Every material kind in MATERIAL_MODELS must be registered.
    assert set(table_to_kind.values()) == set(BLOCKER_REGISTRY.keys())


@pytest.mark.parametrize(
    "kind",
    ["plant", "plant_group", "seed_lot", "sowing", "vegetative_lot"],
)
def test_delete_material_record_succeeds_when_clean_and_logs_without_user_text(
    kind: MaterialKind,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    record_id = uuid7()
    row = SimpleNamespace(id=record_id, label="Sensitive user label")
    database = MagicMock()
    locked: list[bool] = []
    monkeypatch.setattr(deletion, "lock_lineage_writes", lambda _db: locked.append(True))

    # First scalar returns locked row; subsequent counts return 0 (or 1 for initial identification).
    num_specs = len(BLOCKER_REGISTRY[kind])
    has_ident = kind != "sowing"
    # Non-sowing photos spec queries both RecordMediaLink and CollectionPrimaryPhoto (+1).
    counts: list[object] = (
        [row] + [0] * (num_specs + 1) + [1] if kind != "sowing" else [row] + [0] * num_specs
    )
    database.scalar.side_effect = counts

    with caplog.at_level(logging.INFO, logger=deletion.logger.name):
        delete_material_record(database, kind, record_id)

    assert locked == [True]
    if has_ident:
        database.execute.assert_called_once()
    else:
        database.execute.assert_not_called()
    database.delete.assert_called_once_with(row)
    database.flush.assert_called_once()
    assert len(caplog.records) == 1
    log_record = caplog.records[0]
    assert log_record.message == "material_record_deleted"
    assert getattr(log_record, "record_kind", None) == kind
    assert getattr(log_record, "record_id", None) == str(record_id)
    assert "Sensitive user label" not in log_record.getMessage()


def test_delete_material_record_raises_not_found_when_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database = MagicMock()
    monkeypatch.setattr(deletion, "lock_lineage_writes", lambda _db: None)
    database.scalar.return_value = None
    with pytest.raises(MaterialNotFoundError) as exc:
        delete_material_record(database, "plant", uuid7())
    assert exc.value.code == "plant_not_found"


def test_delete_material_record_blocks_when_multiple_identifications_exist(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    record_id = uuid7()
    row = SimpleNamespace(id=record_id)
    database = MagicMock()
    monkeypatch.setattr(deletion, "lock_lineage_writes", lambda _db: None)
    monkeypatch.setattr(deletion, "_is_reversible_creation", lambda *_a: False)

    # Plant has 8 specs (photos makes 2 scalar calls -> 9 total) + 1 identification count = 2.
    database.scalar.side_effect = [row] + [0] * 9 + [2]

    with pytest.raises(MaterialHasDependentsError) as exc:
        delete_material_record(database, "plant", record_id)

    assert exc.value.blockers == (MaterialDeleteBlocker(kind="identifications", count=2),)
    assert exc.value.reverse_instead is False
    http = material_delete_conflict_http(exc.value)
    assert isinstance(http, HTTPException)
    assert http.status_code == 409
    assert cast(object, http.detail) == {
        "code": "record_has_dependents",
        "message": "This record has dependent history or links and cannot be deleted.",
        "blockers": [{"kind": "identifications", "count": 2}],
        "reverse_instead": False,
    }


def test_delete_material_record_sets_reverse_instead_only_when_preflight_eligible(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    record_id = uuid7()
    row = SimpleNamespace(id=record_id)
    database = MagicMock()
    monkeypatch.setattr(deletion, "lock_lineage_writes", lambda _db: None)
    # Sowing has 7 specs; last spec is operation_receipts -> return 1 for operation_receipts.
    database.scalar.side_effect = [row, 0, 0, 0, 0, 0, 0, 1]
    monkeypatch.setattr(deletion, "_is_reversible_creation", lambda *_a: True)

    with pytest.raises(MaterialHasDependentsError) as exc:
        delete_material_record(database, "sowing", record_id)

    assert exc.value.reverse_instead is True
    http = material_delete_conflict_http(exc.value)
    assert cast(dict[str, Any], http.detail)["reverse_instead"] is True
    assert "reverse that operation instead" in cast(dict[str, Any], http.detail)["message"]
