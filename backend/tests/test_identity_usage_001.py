from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import HTTPException

from florabase.botanical_identities import api
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import (
    BotanicalIdentityUsageResponse,
    IdentityUsageBlocker,
    IdentityUsageGroup,
)
from florabase.botanical_identities.service import (
    BotanicalIdentityCoverReferencedError,
    BotanicalIdentityNotFoundError,
    BotanicalIdentityReferencedError,
    _extract_inline_cultivar,
    _rank_merge_candidates,
)

BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _make_identity(
    scientific_name: str,
    cultivar_name: str | None = None,
    *,
    merged_into_id: Any = None,
) -> BotanicalIdentity:
    now = datetime.now(UTC)
    return BotanicalIdentity(
        id=uuid7(),
        scientific_name=scientific_name,
        cultivar_name=cultivar_name,
        merged_into_id=merged_into_id,
        created_at=now,
        updated_at=now,
    )


def test_evidence_purge_guc_confined_to_service_and_migration_0062() -> None:
    """R1 static guard: florabase.allow_identity_evidence_purge only in service.py & 0062."""
    guc_name = "allow_identity_evidence_purge"
    allowed = {
        Path("src/florabase/botanical_identities/service.py"),
        Path("alembic/versions/20261220_0062_allow_identity_delete_evidence_purge.py"),
    }
    found: set[Path] = set()
    for root in (BACKEND_ROOT / "src", BACKEND_ROOT / "alembic"):
        for path in root.rglob("*.py"):
            if guc_name in path.read_text(encoding="utf-8"):
                found.add(path.relative_to(BACKEND_ROOT))
    assert found == allowed


def test_extract_inline_cultivar_and_rank_merge_candidates() -> None:
    assert _extract_inline_cultivar("Abelmoschus esculentus L. 'Okra Burgundy'") == "Okra Burgundy"
    assert _extract_inline_cultivar("Abelmoschus esculentus cv. Okra Burgundy") == "Okra Burgundy"
    assert _extract_inline_cultivar("Abelmoschus esculentus") is None

    source = _make_identity("Abelmoschus esculentus L. 'Okra Burgundy'")
    exact_match = _make_identity("Abelmoschus esculentus", "Okra Burgundy")
    same_species = _make_identity("Abelmoschus esculentus", None)
    other_cultivar = _make_identity("Abelmoschus esculentus", "Clemson Spineless")
    unrelated = _make_identity("Acer palmatum", None)

    database = MagicMock()
    database.scalars.return_value = [unrelated, other_cultivar, same_species, exact_match]

    ranked = _rank_merge_candidates(database, source)
    assert [c.id for c in ranked] == [
        exact_match.id,
        same_species.id,
        other_cultivar.id,
        unrelated.id,
    ]
    assert ranked[0].match_rank == "exact_name_and_cultivar"
    assert ranked[1].match_rank == "same_scientific_name"
    assert ranked[2].match_rank == "same_scientific_name"
    assert ranked[3].match_rank == "other"


def test_rank_merge_candidates_empty_for_tombstone() -> None:
    tombstone = _make_identity("Abelmoschus esculentus", merged_into_id=uuid7())
    database = MagicMock()
    assert _rank_merge_candidates(database, tombstone) == []
    database.scalars.assert_not_called()


def test_usage_endpoint_returns_usage_and_404(monkeypatch: pytest.MonkeyPatch) -> None:
    item = _make_identity("Abelmoschus esculentus")
    actor = cast(Any, SimpleNamespace(owner=False))
    database = MagicMock()
    expected = BotanicalIdentityUsageResponse(
        identity_id=item.id,
        can_delete=False,
        can_delete_if_cover_removed=False,
        can_merge=True,
        groups=[
            IdentityUsageGroup(
                kind="seed_lots",
                category="collection",
                disposition="blocks",
                count=2,
            )
        ],
    )
    monkeypatch.setattr(api, "inspect_botanical_identity_usage", lambda _db, _id: expected)
    assert api.read_usage(item.id, actor, database) == expected

    def raise_missing(_db: Any, _id: Any) -> Any:
        raise BotanicalIdentityNotFoundError

    monkeypatch.setattr(api, "inspect_botanical_identity_usage", raise_missing)
    with pytest.raises(HTTPException) as missing:
        api.read_usage(item.id, actor, database)
    assert missing.value.status_code == 404


def test_delete_endpoint_structured_409_and_remove_cover_forwarding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = _make_identity("Abelmoschus esculentus")
    actor = cast(Any, SimpleNamespace(owner=True))
    database = MagicMock()
    monkeypatch.setattr(api, "get_botanical_identity", lambda _db, _id: item)

    cover_blockers = [IdentityUsageBlocker(kind="cover_image", category="media", count=1)]

    def raise_cover(_db: Any, _identity: Any, *, remove_cover: bool = False) -> None:
        assert remove_cover is False
        raise BotanicalIdentityCoverReferencedError(blockers=cover_blockers)

    monkeypatch.setattr(api, "delete_botanical_identity", raise_cover)
    with pytest.raises(HTTPException) as cover_exc:
        api.delete(item.id, actor, database)
    assert cover_exc.value.status_code == 409
    assert cast(Any, cover_exc.value.detail) == {
        "code": "botanical_identity_has_cover",
        "message": "Remove this botanical identity's cover image before deleting the identity.",
        "blockers": [{"kind": "cover_image", "category": "media", "count": 1}],
    }

    collection_blockers = [
        IdentityUsageBlocker(kind="seed_lots", category="collection", count=3),
        IdentityUsageBlocker(kind="external_parents", category="collection", count=1),
    ]

    def raise_referenced(_db: Any, _identity: Any, *, remove_cover: bool = False) -> None:
        raise BotanicalIdentityReferencedError(blockers=collection_blockers)

    monkeypatch.setattr(api, "delete_botanical_identity", raise_referenced)
    with pytest.raises(HTTPException) as ref_exc:
        api.delete(item.id, actor, database)
    assert ref_exc.value.status_code == 409
    assert cast(Any, ref_exc.value.detail) == {
        "code": "botanical_identity_referenced",
        "message": "This botanical identity is still referenced and cannot be deleted.",
        "blockers": [
            {"kind": "seed_lots", "category": "collection", "count": 3},
            {"kind": "external_parents", "category": "collection", "count": 1},
        ],
    }

    called_with: list[bool] = []

    def ok_delete(_db: Any, _identity: Any, *, remove_cover: bool = False) -> None:
        called_with.append(remove_cover)

    monkeypatch.setattr(api, "delete_botanical_identity", ok_delete)
    response = api.delete(item.id, actor, database, remove_cover=True)
    assert response.status_code == 204
    assert called_with == [True]


def test_usage_lists_every_dependency_kind_with_capped_items() -> None:
    """Unit view of the usage inspector: every count present yields one group with its items."""
    from florabase.botanical_identities.service import inspect_botanical_identity_usage

    identity = _make_identity("Abelmoschus esculentus")

    class Row(SimpleNamespace):
        """A fake row: attributes the inspector does not need read as None."""

        def __getattr__(self, name: str) -> None:
            return None

    row = Row(
        id=uuid7(),
        label="Golden lot",
        name="Golden name",
        title="Golden title",
        scientific_name="Abelmoschus esculentus",
        plant_id=uuid7(),
        basis="observed",
    )
    database = MagicMock()
    database.get.return_value = identity
    # The cover query selects bare ids rather than rows, so this fake leaves it empty.
    database.scalar.side_effect = lambda statement: 0 if "cover" in str(statement) else 1
    database.scalars.return_value = [row]

    usage = inspect_botanical_identity_usage(
        cast(Any, database), identity.id, include_merge_candidates=False
    )

    kinds = [group.kind for group in usage.groups]
    assert len(kinds) == len(set(kinds)) > 5
    assert {"seed_lots", "plants"} <= set(kinds)
    assert all(group.count == 1 for group in usage.groups if group.items)
    assert not usage.can_delete

    empty = MagicMock()
    empty.get.return_value = identity
    empty.scalar.return_value = 0
    empty.scalars.return_value = []
    unused = inspect_botanical_identity_usage(
        cast(Any, empty), identity.id, include_items=False, include_merge_candidates=False
    )
    assert unused.groups == []
    assert unused.can_delete
