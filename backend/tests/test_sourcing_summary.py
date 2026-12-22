"""Unit tests for the sourcing summary endpoint and service (ORDER-002)."""

from decimal import Decimal
from types import SimpleNamespace
from typing import cast
from unittest.mock import MagicMock, patch
from uuid import uuid7

from florabase.auth.dependencies import AuthenticatedActor
from florabase.sourcing import api, service
from florabase.sourcing.schemas import (
    SourcingCurrencySpend,
    SourcingFreeCounts,
    SourcingOrderCounts,
    SourcingPeriod,
    SourcingPurchasedWithoutOrder,
    SourcingSummaryResponse,
    SourcingWildCounts,
)


def test_sourcing_api_delegates_to_service() -> None:
    expected = SourcingSummaryResponse(
        period=SourcingPeriod(year=2025),
        available_years=[2025],
        spend=[
            SourcingCurrencySpend(
                currency="EUR",
                goods=Decimal("10.00"),
                shipping=Decimal("2.00"),
                total=Decimal("12.00"),
                priced_orders=1,
            )
        ],
        orders=SourcingOrderCounts(count=1, priced=1, unpriced=0, undated=0),
        by_supplier=[],
        by_supplier_kind=[],
        free=SourcingFreeCounts(
            zero_cost_orders=0,
            gift_exchange_seed_lots=0,
            gift_exchange_vegetative_lots=0,
            gift_exchange_plants=0,
        ),
        wild=SourcingWildCounts(
            self_collected_seed_lots=0,
            self_collected_vegetative_lots=0,
            wild_acquisitions=0,
            propagated_from_wild_acquisitions=0,
        ),
        purchased_without_order=SourcingPurchasedWithoutOrder(seed_lots=0, vegetative_lots=0),
        undated_records=0,
    )
    database = MagicMock()
    actor = cast(AuthenticatedActor, MagicMock())
    with patch.object(service, "get_sourcing_summary", return_value=expected) as mock_get:
        assert api.read_summary(actor, database, year=2025) is expected
        mock_get.assert_called_once_with(database, year=2025)


def test_sourcing_service_currency_order_and_year_branch() -> None:
    sup_id = uuid7()
    database = MagicMock()
    # default_currency, undated orders, gift plants/groups, undated seeds/vegs/acqs/plants/groups.
    database.scalar.side_effect = ["USD", 1, 2, 1, 1, 1, 1, 1, 1]
    database.scalars.return_value.all.return_value = [2025, 2024]

    spend_res = MagicMock()
    spend_res.all.return_value = [
        SimpleNamespace(
            currency="EUR", goods=Decimal("20.00"), shipping=Decimal("5.00"), priced_orders=2
        ),
        SimpleNamespace(
            currency="USD", goods=Decimal("10.00"), shipping=Decimal("0"), priced_orders=1
        ),
    ]
    order_res = MagicMock()
    order_res.one.return_value = SimpleNamespace(total=4, priced=3, unpriced=1, zero_cost=1)
    sup_res = MagicMock()
    sup_res.all.return_value = [
        SimpleNamespace(
            supplier_id=sup_id,
            supplier_name="Nursery A",
            currency="EUR",
            total=Decimal("25.00"),
            orders=2,
        )
    ]
    kind_res = MagicMock()
    kind_res.all.return_value = [
        SimpleNamespace(kind="nursery", currency="EUR", total=Decimal("25.00"), orders=2)
    ]
    seed_res = MagicMock()
    seed_res.one.return_value = SimpleNamespace(gift=2, wild=1, unlinked_purchased=3)
    veg_res = MagicMock()
    veg_res.one.return_value = SimpleNamespace(gift=1, wild=2, unlinked_purchased=1)
    acq_res = MagicMock()
    acq_res.one.return_value = SimpleNamespace(wild=1, prop_wild=2)

    database.execute.side_effect = [
        spend_res,
        order_res,
        sup_res,
        kind_res,
        seed_res,
        veg_res,
        acq_res,
    ]
    summary = service.get_sourcing_summary(database, year=2025)
    assert summary.period.year == 2025
    assert [s.currency for s in summary.spend] == ["USD", "EUR"]
    assert summary.spend[1].total == Decimal("25.00")
    assert summary.free.gift_exchange_plants == 3
    assert summary.undated_records == 6
