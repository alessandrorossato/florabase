"""Sourcing spend and acquisition summary queries (ORDER-002)."""

from decimal import Decimal

from sqlalchemy import ColumnElement, case, func, or_, select, union
from sqlalchemy.orm import Session

from florabase.acquisitions.model import Acquisition, ProvenanceType
from florabase.application_settings.model import ApplicationSettings
from florabase.cuttings.model import VegetativeLot
from florabase.orders.model import Order
from florabase.plants.model import DirectOriginKind, Plant, PlantGroup
from florabase.seed_lots.model import SeedLot, SeedLotSourceKind
from florabase.seed_lots.schemas import SupplierSummary
from florabase.sourcing.schemas import (
    SourcingCurrencySpend,
    SourcingFreeCounts,
    SourcingOrderCounts,
    SourcingPeriod,
    SourcingPurchasedWithoutOrder,
    SourcingSummaryResponse,
    SourcingSupplierKindSpend,
    SourcingSupplierSpend,
    SourcingWildCounts,
)
from florabase.suppliers.model import Supplier, SupplierKind


def _external_seed_lot_filter() -> list[ColumnElement[bool]]:
    return [
        SeedLot.lifecycle != "reversed",
        SeedLot.producer_plant_id.is_(None),
        SeedLot.producer_plant_group_id.is_(None),
    ]


def _external_vegetative_lot_filter() -> list[ColumnElement[bool]]:
    return [
        VegetativeLot.lifecycle != "reversed",
        VegetativeLot.mother_plant_id.is_(None),
        VegetativeLot.mother_plant_group_id.is_(None),
    ]


def _external_plant_filter() -> list[ColumnElement[bool]]:
    return [
        Plant.lifecycle != "reversed",
        Plant.originating_sowing_id.is_(None),
        Plant.originating_propagation_attempt_id.is_(None),
        Plant.originating_plant_group_id.is_(None),
    ]


def _external_plant_group_filter() -> list[ColumnElement[bool]]:
    return [
        PlantGroup.lifecycle != "reversed",
        PlantGroup.originating_sowing_id.is_(None),
        PlantGroup.originating_propagation_attempt_id.is_(None),
    ]


def _currency_sort_key(currency: str, default_currency: str | None) -> tuple[int, str]:
    return (0 if default_currency and currency == default_currency else 1, currency)


def _available_years(database: Session) -> list[int]:
    years_union = union(
        select(Order.ordered_on_year.label("y")).where(Order.ordered_on_year.is_not(None)),
        select(SeedLot.acquisition_date_year.label("y")).where(
            *_external_seed_lot_filter(),
            SeedLot.acquisition_date_year.is_not(None),
        ),
        select(VegetativeLot.taken_on_year.label("y")).where(
            *_external_vegetative_lot_filter(),
            VegetativeLot.taken_on_year.is_not(None),
        ),
        select(Acquisition.received_on_year.label("y")).where(
            Acquisition.received_on_year.is_not(None)
        ),
    ).subquery()
    rows = database.scalars(select(years_union.c.y).order_by(years_union.c.y.desc())).all()
    return [int(y) for y in rows if y is not None]


def get_sourcing_summary(database: Session, *, year: int | None = None) -> SourcingSummaryResponse:
    default_currency = database.scalar(select(ApplicationSettings.default_currency).limit(1))
    available_years = _available_years(database)

    order_period = [Order.ordered_on_year == year] if year is not None else []
    seed_period = [SeedLot.acquisition_date_year == year] if year is not None else []
    veg_period = [VegetativeLot.taken_on_year == year] if year is not None else []
    acq_period = [Acquisition.received_on_year == year] if year is not None else []

    # 1. Spend per currency (single aggregate query).
    goods_sum = func.coalesce(func.sum(Order.total_price), Decimal(0))
    shipping_sum = func.coalesce(func.sum(Order.shipping_cost), Decimal(0))
    spend_rows = database.execute(
        select(
            Order.currency,
            goods_sum.label("goods"),
            shipping_sum.label("shipping"),
            func.count().label("priced_orders"),
        )
        .where(Order.currency.is_not(None), *order_period)
        .group_by(Order.currency)
    ).all()
    spend = [
        SourcingCurrencySpend(
            currency=str(row.currency),
            goods=Decimal(row.goods),
            shipping=Decimal(row.shipping),
            total=Decimal(row.goods) + Decimal(row.shipping),
            priced_orders=int(row.priced_orders),
        )
        for row in spend_rows
    ]
    spend.sort(key=lambda item: _currency_sort_key(item.currency, default_currency))

    # 2. Order counts + zero-cost orders (single aggregate query).
    zero_cost_expr = (Order.total_price == 0) & or_(
        Order.shipping_cost.is_(None), Order.shipping_cost == 0
    )
    order_stats = database.execute(
        select(
            func.count().label("total"),
            func.count().filter(Order.currency.is_not(None)).label("priced"),
            func.count().filter(Order.currency.is_(None)).label("unpriced"),
            func.count().filter(zero_cost_expr).label("zero_cost"),
        ).where(*order_period)
    ).one()
    undated_orders = (
        int(
            database.scalar(
                select(func.count()).select_from(Order).where(Order.ordered_on_year.is_(None))
            )
            or 0
        )
        if year is not None
        else 0
    )

    # 3. Top 5 suppliers per currency by total spend (single window query).
    supplier_total = func.coalesce(func.sum(Order.total_price), Decimal(0)) + func.coalesce(
        func.sum(Order.shipping_cost), Decimal(0)
    )
    supplier_agg = (
        select(
            Supplier.id.label("supplier_id"),
            Supplier.name.label("supplier_name"),
            Order.currency.label("currency"),
            supplier_total.label("total"),
            func.count().label("orders"),
        )
        .join(Supplier, Supplier.id == Order.supplier_id)
        .where(Order.currency.is_not(None), *order_period)
        .group_by(Supplier.id, Supplier.name, Order.currency)
        .subquery()
    )
    ranked_suppliers = select(
        supplier_agg.c.supplier_id,
        supplier_agg.c.supplier_name,
        supplier_agg.c.currency,
        supplier_agg.c.total,
        supplier_agg.c.orders,
        func.row_number()
        .over(
            partition_by=supplier_agg.c.currency,
            order_by=(
                supplier_agg.c.total.desc(),
                supplier_agg.c.supplier_name.asc(),
                supplier_agg.c.supplier_id.asc(),
            ),
        )
        .label("rn"),
    ).subquery()
    supplier_rows = database.execute(
        select(
            ranked_suppliers.c.supplier_id,
            ranked_suppliers.c.supplier_name,
            ranked_suppliers.c.currency,
            ranked_suppliers.c.total,
            ranked_suppliers.c.orders,
        ).where(ranked_suppliers.c.rn <= 5)
    ).all()
    by_supplier = [
        SourcingSupplierSpend(
            supplier=SupplierSummary(id=row.supplier_id, name=row.supplier_name),
            currency=str(row.currency),
            total=Decimal(row.total),
            orders=int(row.orders),
        )
        for row in supplier_rows
    ]
    by_supplier.sort(
        key=lambda item: (
            _currency_sort_key(item.currency, default_currency),
            -item.total,
            item.supplier.name,
        )
    )

    # 4. Spend by supplier kind per currency (single aggregate query).
    kind_total = func.coalesce(func.sum(Order.total_price), Decimal(0)) + func.coalesce(
        func.sum(Order.shipping_cost), Decimal(0)
    )
    kind_rows = database.execute(
        select(
            Supplier.kind,
            Order.currency,
            kind_total.label("total"),
            func.count().label("orders"),
        )
        .join(Supplier, Supplier.id == Order.supplier_id)
        .where(Order.currency.is_not(None), *order_period)
        .group_by(Supplier.kind, Order.currency)
    ).all()
    by_supplier_kind = [
        SourcingSupplierKindSpend(
            kind=SupplierKind(row.kind),
            currency=str(row.currency),
            total=Decimal(row.total),
            orders=int(row.orders),
        )
        for row in kind_rows
    ]
    by_supplier_kind.sort(
        key=lambda item: (
            _currency_sort_key(item.currency, default_currency),
            -item.total,
            item.kind.value,
        )
    )

    # 5. SeedLot counts (single aggregate query).
    seed_stats = database.execute(
        select(
            func.count()
            .filter(SeedLot.source_kind == SeedLotSourceKind.GIFT_EXCHANGE.value)
            .label("gift"),
            func.count()
            .filter(SeedLot.source_kind == SeedLotSourceKind.SELF_COLLECTED.value)
            .label("wild"),
            func.count()
            .filter(
                SeedLot.source_kind.in_(
                    (SeedLotSourceKind.PURCHASED.value, SeedLotSourceKind.PURCHASED_FRUIT.value)
                ),
                SeedLot.order_id.is_(None),
            )
            .label("unlinked_purchased"),
        ).where(*_external_seed_lot_filter(), *seed_period)
    ).one()

    # 6. VegetativeLot counts (single aggregate query).
    veg_stats = database.execute(
        select(
            func.count().filter(VegetativeLot.source_kind == "gift_exchange").label("gift"),
            func.count().filter(VegetativeLot.source_kind == "self_collected").label("wild"),
            func.count()
            .filter(VegetativeLot.source_kind == "purchased", VegetativeLot.order_id.is_(None))
            .label("unlinked_purchased"),
        ).where(*_external_vegetative_lot_filter(), *veg_period)
    ).one()

    # 7. Gift/exchange plants & plant groups (non-derived, non-reversed).
    plant_gift_stmt = (
        select(func.count())
        .select_from(Plant)
        .where(
            *_external_plant_filter(),
            Plant.direct_origin_kind == DirectOriginKind.GIFT_EXCHANGE.value,
        )
    )
    group_gift_stmt = (
        select(func.count())
        .select_from(PlantGroup)
        .where(
            *_external_plant_group_filter(),
            PlantGroup.direct_origin_kind == DirectOriginKind.GIFT_EXCHANGE.value,
        )
    )
    if year is not None:
        plant_gift_stmt = plant_gift_stmt.join(
            Acquisition, Acquisition.id == Plant.acquisition_id
        ).where(Acquisition.received_on_year == year)
        group_gift_stmt = group_gift_stmt.join(
            Acquisition, Acquisition.id == PlantGroup.acquisition_id
        ).where(Acquisition.received_on_year == year)
    gift_plants = int(database.scalar(plant_gift_stmt) or 0) + int(
        database.scalar(group_gift_stmt) or 0
    )

    # 8. Acquisition provenance counts (single aggregate query).
    acq_stats = database.execute(
        select(
            func.count()
            .filter(Acquisition.provenance_type == ProvenanceType.WILD.value)
            .label("wild"),
            func.count()
            .filter(Acquisition.provenance_type == ProvenanceType.PROPAGATED_FROM_WILD.value)
            .label("prop_wild"),
        ).where(*acq_period)
    ).one()

    # 9. Undated records excluded from a year view.
    if year is None:
        undated_records = 0
    else:
        undated_seeds = int(
            database.scalar(
                select(func.count())
                .select_from(SeedLot)
                .where(*_external_seed_lot_filter(), SeedLot.acquisition_date_year.is_(None))
            )
            or 0
        )
        undated_vegs = int(
            database.scalar(
                select(func.count())
                .select_from(VegetativeLot)
                .where(*_external_vegetative_lot_filter(), VegetativeLot.taken_on_year.is_(None))
            )
            or 0
        )
        undated_acqs = int(
            database.scalar(
                select(func.count())
                .select_from(Acquisition)
                .where(Acquisition.received_on_year.is_(None))
            )
            or 0
        )
        undated_plants = int(
            database.scalar(
                select(func.count())
                .select_from(Plant)
                .outerjoin(Acquisition, Acquisition.id == Plant.acquisition_id)
                .where(
                    *_external_plant_filter(),
                    case(
                        (Plant.acquisition_id.is_(None), True),
                        else_=Acquisition.received_on_year.is_(None),
                    ),
                )
            )
            or 0
        )
        undated_groups = int(
            database.scalar(
                select(func.count())
                .select_from(PlantGroup)
                .outerjoin(Acquisition, Acquisition.id == PlantGroup.acquisition_id)
                .where(
                    *_external_plant_group_filter(),
                    case(
                        (PlantGroup.acquisition_id.is_(None), True),
                        else_=Acquisition.received_on_year.is_(None),
                    ),
                )
            )
            or 0
        )
        undated_records = (
            undated_orders
            + undated_seeds
            + undated_vegs
            + undated_acqs
            + undated_plants
            + undated_groups
        )

    return SourcingSummaryResponse(
        period=SourcingPeriod(year=year),
        available_years=available_years,
        spend=spend,
        orders=SourcingOrderCounts(
            count=int(order_stats.total),
            priced=int(order_stats.priced),
            unpriced=int(order_stats.unpriced),
            undated=undated_orders,
        ),
        by_supplier=by_supplier,
        by_supplier_kind=by_supplier_kind,
        free=SourcingFreeCounts(
            zero_cost_orders=int(order_stats.zero_cost),
            gift_exchange_seed_lots=int(seed_stats.gift),
            gift_exchange_vegetative_lots=int(veg_stats.gift),
            gift_exchange_plants=gift_plants,
        ),
        wild=SourcingWildCounts(
            self_collected_seed_lots=int(seed_stats.wild),
            self_collected_vegetative_lots=int(veg_stats.wild),
            wild_acquisitions=int(acq_stats.wild),
            propagated_from_wild_acquisitions=int(acq_stats.prop_wild),
        ),
        purchased_without_order=SourcingPurchasedWithoutOrder(
            seed_lots=int(seed_stats.unlinked_purchased),
            vegetative_lots=int(veg_stats.unlinked_purchased),
        ),
        undated_records=undated_records,
    )
