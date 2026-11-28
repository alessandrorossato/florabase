"""Add identification history, provisional qualifiers, backfill, and guard (IDENTIFICATION-001).

Revision ID: 20261128_0051
Revises: 20261125_0050
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261128_0051"
down_revision: str | None = "20261125_0050"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TARGET_TABLES = (
    ("plants", "plant"),
    ("plant_groups", "plant_group"),
    ("seed_lots", "seed_lot"),
    ("vegetative_lots", "vegetative_lot"),
)


def upgrade() -> None:
    # Freeze writes across the four material tables while backfilling and installing guards.
    op.execute(
        "LOCK TABLE plants, plant_groups, seed_lots, vegetative_lots IN SHARE ROW EXCLUSIVE MODE"
    )

    op.create_table(
        "identifications",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("plant_id", sa.Uuid(), nullable=True),
        sa.Column("plant_group_id", sa.Uuid(), nullable=True),
        sa.Column("seed_lot_id", sa.Uuid(), nullable=True),
        sa.Column("vegetative_lot_id", sa.Uuid(), nullable=True),
        sa.Column("botanical_identity_id", sa.Uuid(), nullable=False),
        sa.Column("determined_by", sa.String(length=200), nullable=True),
        sa.Column("determined_on_precision", sa.String(length=8), nullable=True),
        sa.Column("determined_on_year", sa.SmallInteger(), nullable=True),
        sa.Column("determined_on_month", sa.SmallInteger(), nullable=True),
        sa.Column("determined_on_day", sa.SmallInteger(), nullable=True),
        sa.Column("basis", sa.String(length=32), nullable=False),
        sa.Column("qualifier", sa.String(length=16), nullable=False),
        sa.Column("verification_level", sa.SmallInteger(), nullable=True),
        sa.Column("remarks", sa.Text(), nullable=True),
        sa.Column("received_as", sa.Boolean(), nullable=False),
        sa.Column("is_backfilled", sa.Boolean(), nullable=False),
        sa.Column("superseded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(["plant_id"], ["plants.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["plant_group_id"], ["plant_groups.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["seed_lot_id"], ["seed_lots.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["vegetative_lot_id"], ["vegetative_lots.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(
            ["botanical_identity_id"], ["botanical_identities.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "num_nonnulls(plant_id, plant_group_id, seed_lot_id, vegetative_lot_id) = 1",
            name="ck_identifications_target_exclusive",
        ),
        sa.CheckConstraint(
            "basis IN ('unknown', 'received_label', 'lineage_default', 'morphology', "
            "'flowers', 'fruit', 'dna', 'expert', 'reference_key', 'other')",
            name="ck_identifications_basis",
        ),
        sa.CheckConstraint(
            "qualifier IN ('none', 'cf', 'aff', 'sp', 'provisional')",
            name="ck_identifications_qualifier",
        ),
        sa.CheckConstraint(
            "verification_level IS NULL OR verification_level BETWEEN 0 AND 4",
            name="ck_identifications_verification_level",
        ),
        sa.CheckConstraint(
            "(determined_on_precision IS NULL AND determined_on_year IS NULL "
            "AND determined_on_month IS NULL AND determined_on_day IS NULL) OR ("
            "determined_on_year BETWEEN 1 AND 9999 AND ("
            "(determined_on_precision = 'year' AND determined_on_month IS NULL "
            "AND determined_on_day IS NULL) OR "
            "(determined_on_precision = 'month' AND determined_on_month BETWEEN 1 AND 12 "
            "AND determined_on_day IS NULL) OR "
            "(determined_on_precision = 'day' AND determined_on_month BETWEEN 1 AND 12 "
            "AND determined_on_day BETWEEN 1 AND 31 "
            "AND make_date(determined_on_year, determined_on_month, determined_on_day) "
            "IS NOT NULL))) IS TRUE",
            name="ck_identifications_determined_on",
        ),
        sa.CheckConstraint(
            "determined_by IS NULL OR (char_length(determined_by) BETWEEN 1 AND 200 "
            "AND determined_by = regexp_replace(btrim(determined_by), '[[:space:]]+', ' ', 'g') "
            "AND determined_by !~ '[[:cntrl:]]')",
            name="ck_identifications_determined_by",
        ),
        sa.CheckConstraint(
            "remarks IS NULL OR (char_length(remarks) BETWEEN 1 AND 20000 "
            "AND remarks = btrim(remarks) "
            "AND regexp_replace(remarks, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')",
            name="ck_identifications_remarks",
        ),
        sa.CheckConstraint(
            "superseded_at IS NULL OR superseded_at >= created_at",
            name="ck_identifications_superseded_order",
        ),
    )

    op.create_index(
        "ix_identifications_botanical_identity_id",
        "identifications",
        ["botanical_identity_id"],
        unique=False,
    )
    op.create_index(
        "ix_identifications_created_by_user_id",
        "identifications",
        ["created_by_user_id"],
        unique=False,
    )

    for _table, kind in TARGET_TABLES:
        col = f"{kind}_id"
        op.create_index(
            f"uq_identifications_current_{kind}",
            "identifications",
            [col],
            unique=True,
            postgresql_where=sa.text(f"{col} IS NOT NULL AND superseded_at IS NULL"),
        )
        op.create_index(
            f"ix_identifications_{kind}_history",
            "identifications",
            [col, sa.text("created_at DESC"), sa.text("id DESC")],
            unique=False,
            postgresql_where=sa.text(f"{col} IS NOT NULL"),
        )

    # Honest backfill: one row per existing material record, zero invented determination dates.
    # received_as = true only for explicitly externally received origins.
    op.execute("""
        INSERT INTO identifications (
            id, plant_id, plant_group_id, seed_lot_id, vegetative_lot_id,
            botanical_identity_id, determined_by,
            determined_on_precision, determined_on_year, determined_on_month, determined_on_day,
            basis, qualifier, verification_level, remarks,
            received_as, is_backfilled, superseded_at,
            created_at, updated_at, created_by_user_id
        )
        SELECT
            uuidv7(), id, NULL, NULL, NULL,
            botanical_identity_id, NULL,
            NULL, NULL, NULL, NULL,
            'unknown', 'none', NULL, NULL,
            (direct_origin_kind IN ('purchased', 'gift_exchange')) IS TRUE,
            true, NULL,
            created_at, created_at, NULL
        FROM plants
    """)
    op.execute("""
        INSERT INTO identifications (
            id, plant_id, plant_group_id, seed_lot_id, vegetative_lot_id,
            botanical_identity_id, determined_by,
            determined_on_precision, determined_on_year, determined_on_month, determined_on_day,
            basis, qualifier, verification_level, remarks,
            received_as, is_backfilled, superseded_at,
            created_at, updated_at, created_by_user_id
        )
        SELECT
            uuidv7(), NULL, id, NULL, NULL,
            botanical_identity_id, NULL,
            NULL, NULL, NULL, NULL,
            'unknown', 'none', NULL, NULL,
            (direct_origin_kind IN ('purchased', 'gift_exchange')) IS TRUE,
            true, NULL,
            created_at, created_at, NULL
        FROM plant_groups
    """)
    op.execute("""
        INSERT INTO identifications (
            id, plant_id, plant_group_id, seed_lot_id, vegetative_lot_id,
            botanical_identity_id, determined_by,
            determined_on_precision, determined_on_year, determined_on_month, determined_on_day,
            basis, qualifier, verification_level, remarks,
            received_as, is_backfilled, superseded_at,
            created_at, updated_at, created_by_user_id
        )
        SELECT
            uuidv7(), NULL, NULL, id, NULL,
            botanical_identity_id, NULL,
            NULL, NULL, NULL, NULL,
            'unknown', 'none', NULL, NULL,
            (source_kind IN ('purchased', 'purchased_fruit', 'gift_exchange')) IS TRUE,
            true, NULL,
            created_at, created_at, NULL
        FROM seed_lots
    """)
    op.execute("""
        INSERT INTO identifications (
            id, plant_id, plant_group_id, seed_lot_id, vegetative_lot_id,
            botanical_identity_id, determined_by,
            determined_on_precision, determined_on_year, determined_on_month, determined_on_day,
            basis, qualifier, verification_level, remarks,
            received_as, is_backfilled, superseded_at,
            created_at, updated_at, created_by_user_id
        )
        SELECT
            uuidv7(), NULL, NULL, NULL, id,
            botanical_identity_id, NULL,
            NULL, NULL, NULL, NULL,
            'unknown', 'none', NULL, NULL,
            (source_kind IN ('purchased', 'gift_exchange')) IS TRUE,
            true, NULL,
            created_at, created_at, NULL
        FROM vegetative_lots
    """)

    # Per-target serialization + immutable target/backfill guard on identifications.
    op.execute("""
        CREATE FUNCTION florabase_lock_identification_target()
        RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            target_plant_id uuid;
            target_plant_group_id uuid;
            target_seed_lot_id uuid;
            target_vegetative_lot_id uuid;
        BEGIN
            IF TG_OP = 'UPDATE' THEN
                IF OLD.plant_id IS DISTINCT FROM NEW.plant_id
                    OR OLD.plant_group_id IS DISTINCT FROM NEW.plant_group_id
                    OR OLD.seed_lot_id IS DISTINCT FROM NEW.seed_lot_id
                    OR OLD.vegetative_lot_id IS DISTINCT FROM NEW.vegetative_lot_id
                THEN
                    RAISE EXCEPTION 'identification target cannot be changed'
                        USING ERRCODE = '23514',
                              CONSTRAINT = 'ck_identifications_target_immutable';
                END IF;
                IF OLD.is_backfilled IS DISTINCT FROM NEW.is_backfilled THEN
                    RAISE EXCEPTION 'identification backfill flag cannot be changed'
                        USING ERRCODE = '23514',
                              CONSTRAINT = 'ck_identifications_backfill_immutable';
                END IF;
            END IF;

            IF TG_OP = 'DELETE' THEN
                target_plant_id := OLD.plant_id;
                target_plant_group_id := OLD.plant_group_id;
                target_seed_lot_id := OLD.seed_lot_id;
                target_vegetative_lot_id := OLD.vegetative_lot_id;
            ELSE
                target_plant_id := NEW.plant_id;
                target_plant_group_id := NEW.plant_group_id;
                target_seed_lot_id := NEW.seed_lot_id;
                target_vegetative_lot_id := NEW.vegetative_lot_id;
            END IF;

            IF target_plant_id IS NOT NULL THEN
                PERFORM id FROM plants WHERE id = target_plant_id FOR UPDATE;
            ELSIF target_plant_group_id IS NOT NULL THEN
                PERFORM id FROM plant_groups WHERE id = target_plant_group_id FOR UPDATE;
            ELSIF target_seed_lot_id IS NOT NULL THEN
                PERFORM id FROM seed_lots WHERE id = target_seed_lot_id FOR UPDATE;
            ELSIF target_vegetative_lot_id IS NOT NULL THEN
                PERFORM id FROM vegetative_lots WHERE id = target_vegetative_lot_id FOR UPDATE;
            END IF;

            IF TG_OP = 'DELETE' THEN
                RETURN OLD;
            END IF;
            RETURN NEW;
        END $$
    """)
    op.execute("""
        CREATE TRIGGER trg_identifications_lock_target
        BEFORE INSERT OR UPDATE OR DELETE ON identifications
        FOR EACH ROW EXECUTE FUNCTION florabase_lock_identification_target()
    """)

    # Deferred cache-coherence check: every existing material record has a current identification
    # matching its cached botanical_identity_id at transaction commit.
    op.execute("""
        CREATE FUNCTION florabase_check_identification_coherence(target_kind text, target_id uuid)
        RETURNS void LANGUAGE plpgsql AS $$
        DECLARE
            cached_identity_id uuid;
            current_identity_id uuid;
        BEGIN
            IF target_kind = 'plant' THEN
                SELECT botanical_identity_id INTO cached_identity_id
                FROM plants WHERE id = target_id;
                IF NOT FOUND THEN RETURN; END IF;
                SELECT botanical_identity_id INTO current_identity_id
                FROM identifications WHERE plant_id = target_id AND superseded_at IS NULL;
            ELSIF target_kind = 'plant_group' THEN
                SELECT botanical_identity_id INTO cached_identity_id
                FROM plant_groups WHERE id = target_id;
                IF NOT FOUND THEN RETURN; END IF;
                SELECT botanical_identity_id INTO current_identity_id
                FROM identifications WHERE plant_group_id = target_id AND superseded_at IS NULL;
            ELSIF target_kind = 'seed_lot' THEN
                SELECT botanical_identity_id INTO cached_identity_id
                FROM seed_lots WHERE id = target_id;
                IF NOT FOUND THEN RETURN; END IF;
                SELECT botanical_identity_id INTO current_identity_id
                FROM identifications WHERE seed_lot_id = target_id AND superseded_at IS NULL;
            ELSIF target_kind = 'vegetative_lot' THEN
                SELECT botanical_identity_id INTO cached_identity_id
                FROM vegetative_lots WHERE id = target_id;
                IF NOT FOUND THEN RETURN; END IF;
                SELECT botanical_identity_id INTO current_identity_id
                FROM identifications WHERE vegetative_lot_id = target_id AND superseded_at IS NULL;
            ELSE
                RAISE EXCEPTION 'unknown identification target kind: %', target_kind
                    USING ERRCODE = '23514';
            END IF;

            IF NOT FOUND OR current_identity_id IS DISTINCT FROM cached_identity_id THEN
                RAISE EXCEPTION
                    'material record botanical_identity_id must match current identification'
                    USING ERRCODE = '23514', CONSTRAINT = 'ck_identification_cache_coherence';
            END IF;
        END $$
    """)

    op.execute("""
        CREATE FUNCTION florabase_enforce_identification_coherence()
        RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            row_ref identifications;
        BEGIN
            IF TG_ARGV[0] = 'identification' THEN
                IF TG_OP = 'DELETE' THEN
                    row_ref := OLD;
                ELSE
                    row_ref := NEW;
                END IF;
                IF row_ref.plant_id IS NOT NULL THEN
                    PERFORM florabase_check_identification_coherence('plant', row_ref.plant_id);
                ELSIF row_ref.plant_group_id IS NOT NULL THEN
                    PERFORM florabase_check_identification_coherence(
                        'plant_group', row_ref.plant_group_id
                    );
                ELSIF row_ref.seed_lot_id IS NOT NULL THEN
                    PERFORM florabase_check_identification_coherence(
                        'seed_lot', row_ref.seed_lot_id
                    );
                ELSIF row_ref.vegetative_lot_id IS NOT NULL THEN
                    PERFORM florabase_check_identification_coherence(
                        'vegetative_lot', row_ref.vegetative_lot_id
                    );
                END IF;
            ELSE
                PERFORM florabase_check_identification_coherence(TG_ARGV[0], NEW.id);
            END IF;
            RETURN NULL;
        END $$
    """)

    for table, kind in TARGET_TABLES:
        op.execute(
            f"CREATE CONSTRAINT TRIGGER trg_{table}_identification_coherence "
            f"AFTER INSERT OR UPDATE OF botanical_identity_id ON {table} "
            f"DEFERRABLE INITIALLY DEFERRED FOR EACH ROW "
            f"EXECUTE FUNCTION florabase_enforce_identification_coherence('{kind}')"
        )
    op.execute(
        "CREATE CONSTRAINT TRIGGER trg_identifications_coherence "
        "AFTER INSERT OR UPDATE OR DELETE ON identifications "
        "DEFERRABLE INITIALLY DEFERRED FOR EACH ROW "
        "EXECUTE FUNCTION florabase_enforce_identification_coherence('identification')"
    )


def downgrade() -> None:
    # Current botanical_identity_id on all four material tables stays intact;
    # only identification history rows, qualifiers, and coherence triggers are removed.
    # Flush any pending deferred trigger events in the current transaction before dropping,
    # then restore DEFERRED mode so callers continuing in the same transaction are unaffected.
    op.execute("SET CONSTRAINTS ALL IMMEDIATE")
    op.execute("SET CONSTRAINTS ALL DEFERRED")
    op.execute("DROP TRIGGER trg_identifications_coherence ON identifications")
    for table, _kind in TARGET_TABLES:
        op.execute(f"DROP TRIGGER trg_{table}_identification_coherence ON {table}")
    op.execute("DROP FUNCTION florabase_enforce_identification_coherence()")
    op.execute("DROP FUNCTION florabase_check_identification_coherence(text, uuid)")
    op.execute("DROP TRIGGER trg_identifications_lock_target ON identifications")
    op.execute("DROP FUNCTION florabase_lock_identification_target()")
    op.drop_table("identifications")
