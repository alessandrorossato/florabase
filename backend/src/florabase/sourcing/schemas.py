"""Sourcing spend and acquisition overview schemas (ORDER-002)."""

from pydantic import BaseModel

from florabase.orders.schemas import Money
from florabase.seed_lots.schemas import SupplierSummary
from florabase.suppliers.model import SupplierKind


class SourcingPeriod(BaseModel):
    year: int | None


class SourcingCurrencySpend(BaseModel):
    currency: str
    goods: Money
    shipping: Money
    total: Money
    priced_orders: int


class SourcingOrderCounts(BaseModel):
    count: int
    priced: int
    unpriced: int
    undated: int


class SourcingSupplierSpend(BaseModel):
    supplier: SupplierSummary
    currency: str
    total: Money
    orders: int


class SourcingSupplierKindSpend(BaseModel):
    kind: SupplierKind
    currency: str
    total: Money
    orders: int


class SourcingFreeCounts(BaseModel):
    zero_cost_orders: int
    gift_exchange_seed_lots: int
    gift_exchange_vegetative_lots: int
    gift_exchange_plants: int


class SourcingWildCounts(BaseModel):
    self_collected_seed_lots: int
    self_collected_vegetative_lots: int
    wild_acquisitions: int
    propagated_from_wild_acquisitions: int


class SourcingPurchasedWithoutOrder(BaseModel):
    seed_lots: int
    vegetative_lots: int


class SourcingSummaryResponse(BaseModel):
    period: SourcingPeriod
    available_years: list[int]
    spend: list[SourcingCurrencySpend]
    orders: SourcingOrderCounts
    by_supplier: list[SourcingSupplierSpend]
    by_supplier_kind: list[SourcingSupplierKindSpend]
    free: SourcingFreeCounts
    wild: SourcingWildCounts
    purchased_without_order: SourcingPurchasedWithoutOrder
    undated_records: int
