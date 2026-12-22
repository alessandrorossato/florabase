"""PostgreSQL integration tests for ORDER-002 (migration 0063, shipping, sourcing summary)."""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, text
from sqlalchemy.orm import Session

from alembic import command
from florabase.acquisitions.model import Acquisition
from florabase.application_settings.model import ApplicationSettings
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.cuttings.model import VegetativeLot
from florabase.orders import service as orders
from florabase.orders.model import Order
from florabase.orders.schemas import OrderCreate
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.sourcing.service import get_sourcing_summary
from florabase.suppliers.model import Supplier

from .test_supplier_api import (
    authenticated_browser as authenticated_browser,
)
from .test_supplier_api import (
    mutate,
    request,
)

pytestmark = pytest.mark.integration


def test_migration_0063_upgrade_downgrade_preserves_orders_and_blocks_shipping_only(
    database_engine: Engine,
) -> None:
    config = Config("alembic.ini")
    command.downgrade(config, "20261214_0061")
    command.upgrade(config, "20261220_0062")
    existing_id = uuid7()
    shipping_only_id = uuid7()
    try:
        with database_engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO orders (id, total_price, currency, created_at, updated_at) "
                    "VALUES (:id, 42.50, 'EUR', now(), now())"
                ),
                {"id": existing_id},
            )

        command.upgrade(config, "20261220_0063")
        with database_engine.begin() as conn:
            row = conn.execute(
                text("SELECT total_price, shipping_cost, currency FROM orders WHERE id = :id"),
                {"id": existing_id},
            ).one()
            assert row.total_price == Decimal("42.50")
            assert row.shipping_cost is None
            assert row.currency == "EUR"

            # Shipping-only order is allowed after 0063, and blocks downgrade.
            conn.execute(
                text(
                    "INSERT INTO orders (id, shipping_cost, currency, created_at, updated_at) "
                    "VALUES (:id, 6.90, 'EUR', now(), now())"
                ),
                {"id": shipping_only_id},
            )

        with pytest.raises(RuntimeError, match="Cannot downgrade 20261220_0063"):
            command.downgrade(config, "20261220_0062")

        with database_engine.begin() as conn:
            conn.execute(text("DELETE FROM orders WHERE id = :id"), {"id": shipping_only_id})

        command.downgrade(config, "20261220_0062")
        with database_engine.begin() as conn:
            row = conn.execute(
                text("SELECT total_price, currency FROM orders WHERE id = :id"),
                {"id": existing_id},
            ).one()
            assert row.total_price == Decimal("42.50")
            assert row.currency == "EUR"
        command.downgrade(config, "20261214_0061")
        command.upgrade(config, "20261220_0063")
    finally:
        command.upgrade(config, "head")
        with database_engine.begin() as conn:
            conn.execute(
                text("DELETE FROM orders WHERE id IN (:a, :b)"),
                {"a": existing_id, "b": shipping_only_id},
            )


def test_order_shipping_cost_vegetative_lots_and_default_currency_api(
    authenticated_browser: tuple[str, str],
    database_connection: Connection,
) -> None:
    # Default currency: set, partial update preserves it, invalid rejected.
    base_settings = {
        "public_qr_base_url": None,
        "default_label_preset": "medium",
        "media_save_local_copy_default": True,
        "media_default_attribution": None,
        "media_default_licence_label": None,
        "media_default_licence_url": None,
        "default_currency": "EUR",
    }
    status, _, saved = mutate(
        authenticated_browser, "PUT", "/api/v1/application-settings", base_settings
    )
    assert status == 200
    assert saved["default_currency"] == "EUR"

    # Omitting default_currency keeps EUR.
    partial = dict(base_settings)
    del partial["default_currency"]
    status, _, kept = mutate(authenticated_browser, "PUT", "/api/v1/application-settings", partial)
    assert status == 200
    assert kept["default_currency"] == "EUR"

    # Invalid default_currency is rejected.
    bad = {**base_settings, "default_currency": "eur"}
    assert mutate(authenticated_browser, "PUT", "/api/v1/application-settings", bad)[0] == 422

    # Create order with goods + shipping and check order_total and vegetative_lots.
    status, _, body = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/orders",
        {"total_price": "42.50", "shipping_cost": "6.90", "currency": "EUR"},
    )
    assert status == 201
    assert body["total_price"] == "42.50"
    assert body["shipping_cost"] == "6.90"
    assert body["order_total"] == "49.40"
    assert body["vegetative_lot_count"] == 0

    order_id = body["id"]
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        identity = BotanicalIdentity(scientific_name=f"Cuttingsus {uuid7().hex}")
        db.add(identity)
        db.flush()
        veg = VegetativeLot(
            botanical_identity_id=identity.id,
            material_type="stem_cutting",
            source_kind="purchased",
            order_id=order_id,
            label="Cutting A",
        )
        db.add(veg)
        db.flush()
        assert veg.order_id is not None
        detail = orders.get_detail(db, veg.order_id)
        assert detail.vegetative_lot_count == 1
        assert detail.vegetative_lots_total == 1
        assert len(detail.vegetative_lots) == 1
        assert detail.vegetative_lots[0].id == veg.id
        assert detail.vegetative_lots[0].label == "Cutting A"


def test_sourcing_summary_service_rules(database_connection: Connection) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        # Empty DB summary.
        empty = get_sourcing_summary(db)
        assert empty.period.year is None
        assert empty.available_years == []
        assert empty.spend == []
        assert empty.orders.count == 0
        assert empty.undated_records == 0

        # Set default currency to USD so USD sorts before EUR.
        db.merge(
            ApplicationSettings(
                id=1,
                default_label_preset="medium",
                media_save_local_copy_default=True,
                default_currency="USD",
            )
        )

        identity = BotanicalIdentity(scientific_name=f"Sourcingus {uuid7().hex}")
        db.add(identity)
        suppliers = [Supplier(name=f"Nursery {i}", kind="nursery") for i in range(6)]
        person = Supplier(name="Friend Exchange", kind="exchange")
        db.add_all([*suppliers, person])
        db.flush()

        # 6 EUR orders in 2025 (top-5 per currency) + 1 USD order + 1 zero-cost + 1 undated.
        for i, sup in enumerate(suppliers):
            orders.create_order(
                db,
                OrderCreate.model_validate(
                    {
                        "supplier_id": sup.id,
                        "ordered_on": {"precision": "year", "year": 2025},
                        "total_price": f"{(i + 1) * 10}.00",
                        "shipping_cost": "2.50",
                        "currency": "EUR",
                    }
                ),
            )
        orders.create_order(
            db,
            OrderCreate.model_validate(
                {
                    "supplier_id": person.id,
                    "ordered_on": {"precision": "year", "year": 2025},
                    "total_price": "15.00",
                    "currency": "USD",
                }
            ),
        )
        # Zero-cost order (free).
        orders.create_order(
            db,
            OrderCreate.model_validate(
                {
                    "ordered_on": {"precision": "year", "year": 2024},
                    "total_price": "0",
                    "currency": "EUR",
                }
            ),
        )
        # Zero goods + non-zero shipping is NOT zero-cost.
        orders.create_order(
            db,
            OrderCreate.model_validate(
                {
                    "ordered_on": {"precision": "year", "year": 2024},
                    "total_price": "0",
                    "shipping_cost": "5.00",
                    "currency": "EUR",
                }
            ),
        )
        # Undated, unpriced order (never free).
        db.add(Order())

        # Material records: gift, wild, unlinked purchased, plus reversed/derived (excluded).
        acq_wild = Acquisition(
            provenance_type="W", received_on_precision="year", received_on_year=2025
        )
        acq_prop_wild = Acquisition(
            provenance_type="Z", received_on_precision="year", received_on_year=2024
        )
        db.add_all([acq_wild, acq_prop_wild])
        db.flush()

        parent_plant = Plant(
            botanical_identity_id=identity.id,
            direct_origin_kind="gift_exchange",
            acquisition_id=acq_wild.id,
        )
        reversed_plant = Plant(
            botanical_identity_id=identity.id,
            direct_origin_kind="gift_exchange",
            acquisition_id=acq_wild.id,
            lifecycle="reversed",
        )
        gift_group = PlantGroup(
            botanical_identity_id=identity.id,
            direct_origin_kind="gift_exchange",
        )
        db.add_all([parent_plant, reversed_plant, gift_group])
        db.flush()

        db.add_all(
            [
                SeedLot(
                    botanical_identity_id=identity.id,
                    source_kind="gift_exchange",
                    acquisition_date_precision="year",
                    acquisition_date_year=2025,
                ),
                SeedLot(
                    botanical_identity_id=identity.id,
                    source_kind="self_collected",
                    acquisition_date_precision="year",
                    acquisition_date_year=2025,
                ),
                SeedLot(
                    botanical_identity_id=identity.id,
                    source_kind="purchased",
                    acquisition_date_precision="year",
                    acquisition_date_year=2025,
                ),
                # Reversed seed lot (excluded).
                SeedLot(
                    botanical_identity_id=identity.id,
                    source_kind="gift_exchange",
                    lifecycle="reversed",
                    acquisition_date_precision="year",
                    acquisition_date_year=2025,
                ),
                # Derived seed lot (excluded).
                SeedLot(
                    botanical_identity_id=identity.id,
                    source_kind="collection_produced",
                    producer_plant_id=parent_plant.id,
                    acquisition_date_precision="year",
                    acquisition_date_year=2025,
                ),
                VegetativeLot(
                    botanical_identity_id=identity.id,
                    material_type="stem_cutting",
                    source_kind="gift_exchange",
                    taken_on_precision="year",
                    taken_on_year=2025,
                ),
                VegetativeLot(
                    botanical_identity_id=identity.id,
                    material_type="stem_cutting",
                    source_kind="self_collected",
                    taken_on_precision="year",
                    taken_on_year=2025,
                ),
                VegetativeLot(
                    botanical_identity_id=identity.id,
                    material_type="stem_cutting",
                    source_kind="purchased",
                    taken_on_precision="year",
                    taken_on_year=2025,
                ),
            ]
        )
        db.flush()

        all_time = get_sourcing_summary(db)
        assert all_time.available_years == [2025, 2024]
        assert [s.currency for s in all_time.spend] == ["USD", "EUR"]
        assert all_time.spend[0].total == Decimal("15.00")
        assert all_time.spend[1].goods == Decimal("210.00")
        assert all_time.spend[1].shipping == Decimal("20.00")
        assert all_time.spend[1].total == Decimal("230.00")
        assert all_time.orders.count == 10
        assert all_time.orders.priced == 9
        assert all_time.orders.unpriced == 1
        assert all_time.orders.undated == 0
        # Top 5 EUR suppliers + 1 USD supplier.
        eur_suppliers = [s for s in all_time.by_supplier if s.currency == "EUR"]
        assert len(eur_suppliers) == 5
        assert eur_suppliers[0].supplier.name == "Nursery 5"
        assert all_time.free.zero_cost_orders == 1
        assert all_time.free.gift_exchange_seed_lots == 1
        assert all_time.free.gift_exchange_vegetative_lots == 1
        assert all_time.free.gift_exchange_plants == 2
        assert all_time.wild.self_collected_seed_lots == 1
        assert all_time.wild.self_collected_vegetative_lots == 1
        assert all_time.wild.wild_acquisitions == 1
        assert all_time.wild.propagated_from_wild_acquisitions == 1
        assert all_time.purchased_without_order.seed_lots == 1
        assert all_time.purchased_without_order.vegetative_lots == 1
        assert all_time.undated_records == 0

        # Year 2025 view: excludes 2024 and undated records, reports undated_records.
        y2025 = get_sourcing_summary(db, year=2025)
        assert y2025.period.year == 2025
        assert y2025.orders.count == 7
        assert y2025.orders.undated == 1
        assert y2025.free.zero_cost_orders == 0
        assert y2025.free.gift_exchange_plants == 1  # gift_group has no acquisition date
        assert y2025.wild.wild_acquisitions == 1
        assert y2025.wild.propagated_from_wild_acquisitions == 0
        assert y2025.undated_records == 2  # 1 undated order + 1 undated gift_group

        # A Plant and a Plant group of one undated Acquisition are two records, not three.
        undated = Acquisition(provenance_type="U")
        db.add(undated)
        db.flush()
        db.add_all(
            [
                Plant(
                    botanical_identity_id=identity.id,
                    direct_origin_kind="purchased",
                    acquisition_id=undated.id,
                ),
                PlantGroup(
                    botanical_identity_id=identity.id,
                    direct_origin_kind="purchased",
                    acquisition_id=undated.id,
                ),
            ]
        )
        db.flush()
        assert get_sourcing_summary(db, year=2025).undated_records == 4


def test_sourcing_summary_http_auth(authenticated_browser: tuple[str, str]) -> None:
    assert request("GET", "/api/v1/sourcing/summary")[0] == 401
    cookie, _ = authenticated_browser
    status, _, body = request("GET", "/api/v1/sourcing/summary", headers={"cookie": cookie})
    assert status == 200
    assert body["period"] == {"year": None}
