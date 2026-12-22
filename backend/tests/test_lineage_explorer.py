from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock
from uuid import UUID, uuid7

import pytest
from fastapi import HTTPException

from florabase.lineage import api, service
from florabase.lineage.schemas import (
    AncestryChildren,
    BotanicalIdentitySummary,
    PlantGroupLineageNode,
    PlantLineageNode,
    SeedLotLineageNode,
    SowingLineageNode,
)
from florabase.lineage.service import LineageCycleError, LineageKey
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import Sowing

IDENTITY = BotanicalIdentitySummary(id=uuid7(), display_label="Solanum lycopersicum")


def _record(key: LineageKey) -> Any:
    kind, item_id = key
    if kind == "sowing":
        return SowingLineageNode(id=item_id, label=None, lifecycle="active")
    model = {
        "seed_lot": SeedLotLineageNode,
        "plant": PlantLineageNode,
        "plant_group": PlantGroupLineageNode,
    }[kind]
    return model(id=item_id, label=str(item_id), lifecycle="active", botanical_identity=IDENTITY)


def _summaries(missing: frozenset[LineageKey] = frozenset()) -> Any:
    def summaries(_database: object, keys: list[LineageKey]) -> dict[LineageKey, Any]:
        origin = {"seed_lot": "collection_produced", "plant": "unknown"}
        return {key: (_record(key), origin.get(key[0])) for key in keys if key not in missing}

    return summaries


class FakeSession:
    """Answers each statement the explorer issues; records what was asked."""

    def __init__(
        self,
        child_rows: list[dict[str, Any]],
        count_rows: list[dict[str, Any]],
        conversions: list[tuple[Any, Any]],
        total: int = 0,
    ) -> None:
        self.child_rows, self.count_rows, self.conversions = child_rows, count_rows, conversions
        self.total = total
        self.calls: list[tuple[object, Any]] = []

    def execute(self, statement: object, params: Any = None) -> Any:
        self.calls.append((statement, params))
        result = MagicMock()
        if statement is service._CHILDREN:
            result.mappings.return_value = self.child_rows
        elif statement is service._COUNT_CHILDREN:
            result.scalar_one.return_value = self.total
        elif statement is service._PARENT_COUNTS:
            result.mappings.return_value = self.count_rows
        elif "JOIN crosses" in str(statement):
            return []  # CROSS-001: no seed lot here came from a cross
        else:
            return self.conversions
        return result

    def asked(self, statement: object) -> list[Any]:
        return [params for called, params in self.calls if called is statement]


def test_children_page_counts_branches_and_attaches_harvest_evidence(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(service, "_summaries", _summaries())
    sowing, group, lot = uuid7(), uuid7(), uuid7()
    harvest = SimpleNamespace(
        id=uuid7(),
        label="August seed heads",
        occurred_on_precision="month",
        occurred_on_year=2026,
        occurred_on_month=8,
        occurred_on_day=None,
    )
    conversion = SimpleNamespace(id=uuid7(), seed_lot_id=lot, status="reversed")
    database = FakeSession(
        child_rows=[
            {"kind": "sowing", "id": sowing, "role": None, "total": 7},
            {"kind": "plant_group", "id": group, "role": None, "total": 7},
            {"kind": "seed_lot", "id": lot, "role": "seed", "total": 7},
        ],
        # A Sowing's Plants and Plant groups arrive as separate grouped rows.
        count_rows=[
            {"kind": "sowing", "id": sowing, "total": 2},
            {"kind": "sowing", "id": sowing, "total": 3},
            {"kind": "plant_group", "id": group, "total": 1},
        ],
        conversions=[(conversion, harvest)],
    )
    page = service.children(database, ("plant", uuid7()), offset=0, limit=500)  # type: ignore[arg-type]

    assert (page.total, page.limit) == (7, service.MAX_CHILDREN_PAGE)
    assert database.asked(service._CHILDREN)[0]["limit"] == service.MAX_CHILDREN_PAGE
    assert database.asked(service._PARENT_COUNTS) == [
        {
            "seed_lot": [lot],
            "sowing": [sowing],
            "plant": [],
            "plant_group": [group],
            "vegetative_lot": [],
            "propagation_attempt": [],
        }
    ]
    assert database.asked(service._COUNT_CHILDREN) == []
    by_id = {item.record.id: item for item in page.items}
    assert [item.record.id for item in page.items] == [sowing, group, lot]
    assert by_id[sowing].descendant_count == 5
    assert by_id[group].descendant_count == 1
    assert by_id[lot].descendant_count == 0
    assert by_id[lot].origin == "collection_produced"
    evidence = by_id[lot].harvest_conversion
    assert evidence is not None
    assert (evidence.status, evidence.harvest_label) == ("reversed", "August seed heads")
    assert evidence.harvested_on is not None
    assert (evidence.harvested_on.year, evidence.harvested_on.month) == (2026, 8)
    assert by_id[group].harvest_conversion is None

    harvest.occurred_on_precision = None
    undated = service.children(database, ("plant", uuid7()))  # type: ignore[arg-type]
    lot_node = next(item for item in undated.items if item.record.id == lot)
    assert lot_node.harvest_conversion is not None
    assert lot_node.harvest_conversion.harvested_on is None


def test_an_offset_past_the_end_still_reports_the_exact_total(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(service, "_summaries", _summaries())
    database = FakeSession(child_rows=[], count_rows=[], conversions=[], total=27)
    parent: LineageKey = ("sowing", uuid7())

    page = service.children(database, parent, offset=50, limit=25)  # type: ignore[arg-type]

    assert (page.total, page.offset, page.items) == (27, 50, [])
    assert database.asked(service._COUNT_CHILDREN) == [{"kind": "sowing", "item_id": parent[1]}]
    # Nothing to count or convert for an empty page.
    assert database.asked(service._PARENT_COUNTS) == []
    assert len(database.calls) == 2


def test_ancestry_keeps_the_walk_order_and_refuses_a_missing_record(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    focus: LineageKey = ("plant", uuid7())
    sowing: LineageKey = ("sowing", uuid7())
    root: LineageKey = ("seed_lot", uuid7())
    monkeypatch.setattr(service, "_walk", lambda _database, _subject: [focus, sowing, root])
    monkeypatch.setattr(service, "_summaries", _summaries())
    database = FakeSession(child_rows=[], count_rows=[], conversions=[], total=0)

    response = service.ancestry(database, focus, limit=10)  # type: ignore[arg-type]

    assert response.focus.record.id == focus[1]
    assert response.focus.origin == "unknown"
    assert [node.record.id for node in response.ancestors] == [sowing[1], root[1]]
    assert response.children.total == 0
    assert database.asked(service._COUNT_CHILDREN) == [{"kind": "plant", "item_id": focus[1]}]

    monkeypatch.setattr(service, "_summaries", _summaries(frozenset({sowing})))
    with pytest.raises(RuntimeError, match="missing concrete record"):
        service.ancestry(database, focus)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("kind", "model"),
    [
        ("seed_lot", SeedLot),
        ("sowing", Sowing),
        ("plant", Plant),
        ("plant_group", PlantGroup),
    ],
)
def test_exists_reads_only_the_requested_concrete_table(kind: str, model: type) -> None:
    item_id = uuid7()
    database = MagicMock()
    database.get.return_value = None
    assert not service.exists(database, (kind, item_id))  # type: ignore[arg-type]
    database.get.assert_called_once_with(model, item_id)
    database.get.return_value = object()
    assert service.exists(database, (kind, item_id))  # type: ignore[arg-type]


def test_endpoints_return_not_found_conflict_and_delegate_paging(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item_id, actor, database = uuid7(), MagicMock(), MagicMock()
    monkeypatch.setattr(api, "exists", lambda _database, _subject: False)
    for call in (
        lambda: api.read_ancestry("plant", item_id, actor, database),
        lambda: api.read_children("plant", item_id, actor, database),
    ):
        with pytest.raises(HTTPException) as missing:
            call()
        assert missing.value.status_code == 404
        detail: Any = missing.value.detail
        assert detail["code"] == "lineage_record_not_found"

    monkeypatch.setattr(api, "exists", lambda _database, _subject: True)

    def cycle(*_args: object, **_kwargs: object) -> None:
        raise LineageCycleError()

    monkeypatch.setattr(api, "ancestry", cycle)
    with pytest.raises(HTTPException) as conflict:
        api.read_ancestry("plant", item_id, actor, database, limit=5)
    assert conflict.value.status_code == 409
    conflict_detail: Any = conflict.value.detail
    assert conflict_detail["code"] == LineageCycleError().code

    seen: list[tuple[LineageKey, int, int]] = []

    stub = AncestryChildren(total=0, offset=25, limit=50, items=[])

    def page(_database: object, parent: LineageKey, *, offset: int, limit: int) -> AncestryChildren:
        seen.append((parent, offset, limit))
        return stub

    monkeypatch.setattr(api, "children", page)
    assert api.read_children("sowing", item_id, actor, database, offset=25, limit=50) is stub
    assert seen == [(("sowing", item_id), 25, 50)]
    assert isinstance(seen[0][0][1], UUID)


class GraphSession:
    """Answers the identity graph's member and edge statements."""

    def __init__(self, members: list[dict[str, Any]], edges: list[dict[str, Any]]) -> None:
        self.members, self.edges = members, edges

    def execute(self, statement: object, params: Any = None) -> Any:
        result = MagicMock()
        if statement is service._IDENTITY_MEMBERS:
            result.mappings.return_value = self.members
        elif statement is service._IDENTITY_EDGES:
            result.mappings.return_value = self.edges
        elif statement is service._PARENT_COUNTS:
            result.mappings.return_value = []
        else:
            return []
        return result


def _edge(parent: LineageKey, child: LineageKey) -> dict[str, Any]:
    return {
        "parent_kind": parent[0],
        "parent_id": parent[1],
        "child_kind": child[0],
        "child_id": child[1],
        "role": "seed" if child[0] == "seed_lot" else None,
    }


def test_identity_graph_orders_truncates_and_keeps_foreign_ends_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(service, "_summaries", _summaries())
    monkeypatch.setattr(service, "_identity_summary", lambda _identity: IDENTITY)
    # Photos need real rows: tests/integration/test_lineage_photos.py.
    monkeypatch.setattr(service, "_photos", lambda *_arguments: {})
    lot, sowing, plant, foreign = (
        ("seed_lot", uuid7()),
        ("sowing", uuid7()),
        ("plant", uuid7()),
        ("plant", uuid7()),
    )
    database = GraphSession(
        # Arrival order is not the response order: kinds follow material flow.
        members=[{"kind": k, "id": i} for k, i in (plant, sowing, lot)],
        edges=[_edge(foreign, lot), _edge(lot, sowing), _edge(sowing, plant)],  # type: ignore[arg-type]
    )
    graph = service.identity_graph(database, MagicMock())  # type: ignore[arg-type]
    assert (graph.total, graph.truncated, graph.limit) == (3, False, service.MAX_IDENTITY_GRAPH)
    assert [(node.record.kind, node.in_identity) for node in graph.nodes] == [
        ("seed_lot", True),
        ("sowing", True),
        ("plant", True),
        ("plant", False),
    ]
    assert len(graph.edges) == 3

    truncated = service.identity_graph(database, MagicMock(), limit=1)  # type: ignore[arg-type]
    assert (truncated.total, truncated.truncated) == (3, True)
    # The member Sowing left out is never shown as foreign; its edge is dropped.
    assert [(node.record.id, node.in_identity) for node in truncated.nodes] == [
        (lot[1], True),
        (foreign[1], False),
    ]
    assert [(edge.parent_id, edge.child_id) for edge in truncated.edges] == [(foreign[1], lot[1])]

    # An edge between two left-out members is dropped too.
    two = service.identity_graph(database, MagicMock(), limit=2)  # type: ignore[arg-type]
    assert [(edge.parent_id, edge.child_id) for edge in two.edges] == [
        (foreign[1], lot[1]),
        (lot[1], sowing[1]),
    ]


def test_identity_graph_endpoint_refuses_a_missing_identity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    database = MagicMock()
    database.get.return_value = None
    with pytest.raises(HTTPException) as missing:
        api.read_identity_graph(uuid7(), MagicMock(), database)
    assert missing.value.status_code == 404
    detail: Any = missing.value.detail
    assert detail["code"] == "botanical_identity_not_found"

    identity, graph = object(), object()
    database.get.return_value = identity
    calls: list[tuple[object, int]] = []

    def build(_database: object, value: object, *, limit: int) -> object:
        calls.append((value, limit))
        return graph

    monkeypatch.setattr(api, "identity_graph", build)
    assert api.read_identity_graph(uuid7(), MagicMock(), database, limit=7) is graph
    assert calls == [(identity, 7)]


def test_photos_prefer_the_record_then_a_stored_species_cover(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """LINEAGE-005: own stored photo first, else the identity cover; remote photos never."""
    own: LineageKey = ("plant", uuid7())
    remote: LineageKey = ("seed_lot", uuid7())
    sowing: LineageKey = ("sowing", uuid7())
    bare: LineageKey = ("plant_group", uuid7())
    nodes: dict[LineageKey, Any] = {
        key: SimpleNamespace(record=_record(key)) for key in (own, remote, sowing, bare)
    }
    stored = SimpleNamespace(thumbnail_url="/api/v1/media-assets/a/thumbnail")
    external = SimpleNamespace(thumbnail_url="https://example.org/remote.jpg")

    def summaries(_database: object, kind: str, ids: list[UUID]) -> dict[UUID, Any]:
        found = {own[1]: stored, remote[1]: external}
        return {item_id: found[item_id] for item_id in ids if item_id in found}

    monkeypatch.setattr(service, "primary_summaries", summaries)
    database = MagicMock()
    cover_asset = uuid7()
    database.execute.return_value = [(IDENTITY.id, cover_asset, "abc")]

    photos = service._photos(database, IDENTITY.id, nodes, {own, remote, sowing, bare})

    assert photos[own].source == "record"
    assert photos[own].thumbnail_url == stored.thumbnail_url
    cover = f"/api/v1/media-assets/{cover_asset}/thumbnail?v=abc"
    for key in (remote, sowing, bare):
        assert photos[key].source == "identity_cover"
        assert photos[key].thumbnail_url == cover
    database.execute.assert_called_once()

    database.execute.reset_mock()
    database.execute.return_value = []
    assert service._photos(database, IDENTITY.id, dict(list(nodes.items())[:1]), {own}) == {
        own: photos[own]
    }
    database.execute.assert_not_called()
