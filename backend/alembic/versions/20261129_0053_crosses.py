"""Record crosses (pollinations), external parents and the pollen lineage edge (CROSS-001).

Revision ID: 20261129_0053
Revises: 20261129_0052
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261129_0053"
down_revision: str | None = "20261129_0052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OCCURRED_ON_CHECK = (
    "occurred_on_year BETWEEN 1 AND 9999 AND ("
    "(occurred_on_precision = 'year' AND occurred_on_month IS NULL "
    "AND occurred_on_day IS NULL) OR "
    "(occurred_on_precision = 'month' AND occurred_on_month BETWEEN 1 AND 12 "
    "AND occurred_on_day IS NULL) OR "
    "(occurred_on_precision = 'day' AND occurred_on_month BETWEEN 1 AND 12 "
    "AND occurred_on_day BETWEEN 1 AND 31 AND "
    "make_date(occurred_on_year, occurred_on_month, occurred_on_day) IS NOT NULL))"
)
NOTES_CHECK = (
    "notes IS NULL OR (char_length(notes) BETWEEN 1 AND 20000 AND notes = btrim(notes) "
    "AND regexp_replace(notes, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')"
)


def single_line_check(column: str, length: int) -> str:
    return (
        f"char_length({column}) BETWEEN 1 AND {length} "
        f"AND {column} = regexp_replace(btrim({column}), '[[:space:]]+', ' ', 'g') "
        f"AND {column} !~ '[[:cntrl:]]'"
    )


POLLEN_KIND_CHECK = (
    "(pollen_kind = 'plant' AND pollen_plant_id IS NOT NULL "
    "AND num_nonnulls(pollen_plant_group_id, pollen_external_parent_id) = 0) OR "
    "(pollen_kind = 'plant_group' AND pollen_plant_group_id IS NOT NULL "
    "AND num_nonnulls(pollen_plant_id, pollen_external_parent_id) = 0) OR "
    "(pollen_kind = 'external' AND pollen_external_parent_id IS NOT NULL "
    "AND num_nonnulls(pollen_plant_id, pollen_plant_group_id) = 0) OR "
    "(pollen_kind IN ('open', 'unknown', 'self') "
    "AND num_nonnulls(pollen_plant_id, pollen_plant_group_id, pollen_external_parent_id) = 0)"
)

# The same record as both parents is a 'self' cross, never a pollen edge onto itself.
NOT_SELF_BY_ID_CHECK = (
    "(pollen_plant_id IS NULL OR seed_plant_id IS NULL OR pollen_plant_id <> seed_plant_id) "
    "AND (pollen_plant_group_id IS NULL OR seed_plant_group_id IS NULL "
    "OR pollen_plant_group_id <> seed_plant_group_id)"
)

# The lineage edges exactly as revision 0047 installed them (restored on downgrade).
_EDGES_0047 = """
                    SELECT 'plant'::text kind, producer_plant_id id FROM seed_lots
                    WHERE w.kind = 'seed_lot' AND id = w.id AND producer_plant_id IS NOT NULL
                    UNION ALL
                    SELECT 'plant_group', producer_plant_group_id FROM seed_lots
                    WHERE w.kind = 'seed_lot' AND id = w.id AND producer_plant_group_id IS NOT NULL
                    UNION ALL
                    SELECT 'seed_lot', seed_lot_id FROM sowings
                    WHERE w.kind = 'sowing' AND id = w.id
                    UNION ALL
                    SELECT 'sowing', originating_sowing_id FROM plants
                    WHERE w.kind = 'plant' AND id = w.id AND originating_sowing_id IS NOT NULL
                    UNION ALL
                    SELECT 'plant_group', originating_plant_group_id FROM plants
                    WHERE w.kind = 'plant' AND id = w.id AND originating_plant_group_id IS NOT NULL
                    UNION ALL
                    SELECT 'sowing', originating_sowing_id FROM plant_groups
                    WHERE w.kind = 'plant_group' AND id = w.id AND originating_sowing_id IS NOT NULL

                    UNION ALL
                    SELECT 'plant', mother_plant_id FROM vegetative_lots
                    WHERE w.kind = 'vegetative_lot' AND id = w.id AND mother_plant_id IS NOT NULL
                    UNION ALL
                    SELECT 'plant_group', mother_plant_group_id FROM vegetative_lots
                    WHERE w.kind = 'vegetative_lot' AND id = w.id
                      AND mother_plant_group_id IS NOT NULL
                    UNION ALL
                    SELECT 'vegetative_lot', vegetative_lot_id FROM propagation_attempts
                    WHERE w.kind = 'propagation_attempt' AND id = w.id
                    UNION ALL
                    SELECT 'propagation_attempt', originating_propagation_attempt_id FROM plants
                    WHERE w.kind = 'plant' AND id = w.id
                      AND originating_propagation_attempt_id IS NOT NULL
                    UNION ALL
                    SELECT 'propagation_attempt', originating_propagation_attempt_id
                    FROM plant_groups
                    WHERE w.kind = 'plant_group' AND id = w.id
                      AND originating_propagation_attempt_id IS NOT NULL
"""
# The pollen role: a seed lot's cross names a collection Plant or Plant group as pollen parent.
_POLLEN_EDGES = """
                    UNION ALL
                    SELECT 'plant', c.pollen_plant_id FROM seed_lots l
                    JOIN crosses c ON c.id = l.cross_id
                    WHERE w.kind = 'seed_lot' AND l.id = w.id AND c.pollen_plant_id IS NOT NULL
                    UNION ALL
                    SELECT 'plant_group', c.pollen_plant_group_id FROM seed_lots l
                    JOIN crosses c ON c.id = l.cross_id
                    WHERE w.kind = 'seed_lot' AND l.id = w.id
                      AND c.pollen_plant_group_id IS NOT NULL
"""
_SEED_LOT_COLUMNS_0030 = "producer_plant_id, producer_plant_group_id"
_SEED_LOT_COLUMNS = "producer_plant_id, producer_plant_group_id, cross_id"


def _reaches_itself(edges: str) -> None:
    """Install the acyclic guard as a reachability check with a visited set.

    The row triggers call it for every changed row, and the lineage was acyclic before the
    statement, so any new cycle passes through that row: it is enough to ask whether the subject
    is reachable from its own parents. UNION deduplicates on (kind, id), so the walk ends on
    cycles and stays linear when an inbred pedigree reconverges (0047 enumerated every path,
    which doubles with each sib-mated generation once a seed lot has two parents).
    """
    op.execute(f"""
        CREATE OR REPLACE FUNCTION florabase_lineage_has_cycle(subject_kind text, subject_id uuid)
        RETURNS boolean LANGUAGE sql VOLATILE AS $$
            WITH RECURSIVE walk(kind, id) AS (
                SELECT next.kind, next.id
                FROM (SELECT subject_kind AS kind, subject_id AS id) w
                CROSS JOIN LATERAL (
{edges}
                ) next
                UNION
                SELECT next.kind, next.id
                FROM walk w
                CROSS JOIN LATERAL (
{edges}
                ) next
            ) SELECT EXISTS (SELECT 1 FROM walk WHERE kind = subject_kind AND id = subject_id)
        $$
    """)


def _has_cycle(edges: str) -> None:
    """The 0047 path-enumerating guard, restored exactly on downgrade."""
    op.execute(f"""
        CREATE OR REPLACE FUNCTION florabase_lineage_has_cycle(subject_kind text, subject_id uuid)
        RETURNS boolean LANGUAGE sql VOLATILE AS $$
            WITH RECURSIVE walk(kind, id, path, is_cycle) AS (
                SELECT subject_kind, subject_id,
                       ARRAY[subject_kind || ':' || subject_id::text], false
                UNION ALL
                SELECT next.kind, next.id,
                       array_append(w.path, next.kind || ':' || next.id::text),
                       next.kind || ':' || next.id::text = ANY(w.path)
                FROM walk w
                CROSS JOIN LATERAL (
{edges}
                ) next
                WHERE NOT w.is_cycle
            ) SELECT coalesce(bool_or(is_cycle), false) FROM walk
        $$
    """)


def _seed_lot_triggers(columns: str) -> None:
    op.execute("DROP TRIGGER trg_seed_lots_lineage_check ON seed_lots")
    op.execute("DROP TRIGGER trg_seed_lots_lineage_lock ON seed_lots")
    op.execute(f"""
        CREATE TRIGGER trg_seed_lots_lineage_lock BEFORE INSERT OR UPDATE OF {columns} ON seed_lots
        FOR EACH STATEMENT EXECUTE FUNCTION florabase_lock_lineage_writes();
        CREATE TRIGGER trg_seed_lots_lineage_check AFTER INSERT OR UPDATE OF {columns} ON seed_lots
        FOR EACH ROW EXECUTE FUNCTION florabase_check_lineage('seed_lot')
    """)


def upgrade() -> None:
    op.create_table(
        "external_parents",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("botanical_identity_id", sa.Uuid(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["botanical_identity_id"], ["botanical_identities.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(single_line_check("name", 255), name="ck_external_parents_name"),
        sa.CheckConstraint(NOTES_CHECK, name="ck_external_parents_notes"),
    )
    op.create_index(
        "uq_external_parents_name", "external_parents", [sa.text("lower(name)")], unique=True
    )
    op.create_index(
        "ix_external_parents_botanical_identity_id", "external_parents", ["botanical_identity_id"]
    )
    op.create_index(
        "ix_external_parents_created_by_user_id", "external_parents", ["created_by_user_id"]
    )

    op.create_table(
        "crosses",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(length=64), nullable=True),
        sa.Column("seed_plant_id", sa.Uuid(), nullable=True),
        sa.Column("seed_plant_group_id", sa.Uuid(), nullable=True),
        sa.Column("pollen_kind", sa.String(length=16), nullable=False),
        sa.Column("pollen_plant_id", sa.Uuid(), nullable=True),
        sa.Column("pollen_plant_group_id", sa.Uuid(), nullable=True),
        sa.Column("pollen_external_parent_id", sa.Uuid(), nullable=True),
        sa.Column("occurred_on_precision", sa.String(length=8), nullable=False),
        sa.Column("occurred_on_year", sa.SmallInteger(), nullable=False),
        sa.Column("occurred_on_month", sa.SmallInteger(), nullable=True),
        sa.Column("occurred_on_day", sa.SmallInteger(), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(["seed_plant_id"], ["plants.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["seed_plant_group_id"], ["plant_groups.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["pollen_plant_id"], ["plants.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(
            ["pollen_plant_group_id"], ["plant_groups.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["pollen_external_parent_id"], ["external_parents.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("id", "seed_plant_id", name="uq_crosses_id_seed_plant"),
        sa.UniqueConstraint("id", "seed_plant_group_id", name="uq_crosses_id_seed_group"),
        sa.CheckConstraint(
            "num_nonnulls(seed_plant_id, seed_plant_group_id) = 1",
            name="ck_crosses_seed_parent",
        ),
        sa.CheckConstraint(POLLEN_KIND_CHECK, name="ck_crosses_pollen_kind"),
        sa.CheckConstraint(
            NOT_SELF_BY_ID_CHECK,
            name="ck_crosses_not_self_by_id",
        ),
        sa.CheckConstraint(
            "status IN ('pollinated', 'set', 'failed', 'harvested')", name="ck_crosses_status"
        ),
        sa.CheckConstraint(OCCURRED_ON_CHECK, name="ck_crosses_occurred_on"),
        sa.CheckConstraint(
            f"code IS NULL OR ({single_line_check('code', 64)})", name="ck_crosses_code"
        ),
        sa.CheckConstraint(NOTES_CHECK, name="ck_crosses_notes"),
    )
    op.create_index(
        "uq_crosses_code",
        "crosses",
        [sa.text("lower(code)")],
        unique=True,
        postgresql_where=sa.text("code IS NOT NULL"),
    )
    for column in (
        "seed_plant_id",
        "seed_plant_group_id",
        "pollen_plant_id",
        "pollen_plant_group_id",
        "pollen_external_parent_id",
        "created_by_user_id",
    ):
        op.create_index(f"ix_crosses_{column}", "crosses", [column])

    op.add_column("seed_lots", sa.Column("cross_id", sa.Uuid(), nullable=True))
    op.create_index("ix_seed_lots_cross_id", "seed_lots", ["cross_id"])
    op.create_foreign_key(
        "fk_seed_lots_cross_id_crosses",
        "seed_lots",
        "crosses",
        ["cross_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    # MATCH SIMPLE: only the pair whose producer column is set is checked, so the cross's seed
    # parent must be exactly the lot's producer, of the same kind.
    op.create_foreign_key(
        "fk_seed_lots_cross_seed_plant",
        "seed_lots",
        "crosses",
        ["cross_id", "producer_plant_id"],
        ["id", "seed_plant_id"],
    )
    op.create_foreign_key(
        "fk_seed_lots_cross_seed_group",
        "seed_lots",
        "crosses",
        ["cross_id", "producer_plant_group_id"],
        ["id", "seed_plant_group_id"],
    )
    op.create_check_constraint(
        "ck_seed_lots_cross_producer",
        "seed_lots",
        "cross_id IS NULL OR (source_kind = 'collection_produced' "
        "AND num_nonnulls(producer_plant_id, producer_plant_group_id) = 1)",
    )

    # One acyclic guard for both lines. Existing data has no cross, so no preflight is needed.
    _reaches_itself(_EDGES_0047 + _POLLEN_EDGES)
    _seed_lot_triggers(_SEED_LOT_COLUMNS)
    op.execute("""
        CREATE FUNCTION florabase_check_cross_lineage() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF EXISTS (SELECT 1 FROM seed_lots
                       WHERE cross_id = NEW.id
                         AND florabase_lineage_has_cycle('seed_lot', id)) THEN
                RAISE EXCEPTION 'collection lineage must be acyclic'
                    USING ERRCODE = '23514', CONSTRAINT = 'ck_collection_lineage_acyclic';
            END IF;
            RETURN NULL;
        END $$;
        CREATE TRIGGER trg_crosses_lineage_lock
        BEFORE UPDATE OF pollen_plant_id, pollen_plant_group_id ON crosses
        FOR EACH STATEMENT EXECUTE FUNCTION florabase_lock_lineage_writes();
        CREATE TRIGGER trg_crosses_lineage_check
        AFTER UPDATE OF pollen_plant_id, pollen_plant_group_id ON crosses
        FOR EACH ROW EXECUTE FUNCTION florabase_check_cross_lineage()
    """)


def downgrade() -> None:
    # Restores the 0047 guard exactly. Recorded crosses and external parents are dropped.
    op.execute("DROP TRIGGER trg_crosses_lineage_check ON crosses")
    op.execute("DROP TRIGGER trg_crosses_lineage_lock ON crosses")
    op.execute("DROP FUNCTION florabase_check_cross_lineage()")
    _seed_lot_triggers(_SEED_LOT_COLUMNS_0030)
    op.drop_constraint("ck_seed_lots_cross_producer", "seed_lots", type_="check")
    op.drop_constraint("fk_seed_lots_cross_seed_group", "seed_lots", type_="foreignkey")
    op.drop_constraint("fk_seed_lots_cross_seed_plant", "seed_lots", type_="foreignkey")
    op.drop_constraint("fk_seed_lots_cross_id_crosses", "seed_lots", type_="foreignkey")
    op.drop_index("ix_seed_lots_cross_id", table_name="seed_lots")
    # The function references crosses; restore it before the table goes.
    _has_cycle(_EDGES_0047)
    op.drop_column("seed_lots", "cross_id")
    op.drop_table("crosses")
    op.drop_table("external_parents")
