"""Add profile text-field provenance applications and current field attributions (BOTANY-003).

Revision ID: 20261208_0057
Revises: 20261208_0056
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261208_0057"
down_revision: str | None = "20261208_0056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_FIELD_CHECK_SQL = (
    "field IN ('description', 'origin_distribution', 'cultivation', 'uses', 'warnings')"
)


def upgrade() -> None:
    op.create_table(
        "botanical_profile_field_applications",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("botanical_identity_id", sa.Uuid(), nullable=False),
        sa.Column("field", sa.String(length=32), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("source_record_id", sa.String(length=255), nullable=False),
        sa.Column("source_version", sa.String(length=64), nullable=False),
        sa.Column("source_checksum", sa.String(length=64), nullable=True),
        sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("applied_value_hash", sa.String(length=64), nullable=False),
        sa.Column("previous_value_hash", sa.String(length=64), nullable=True),
        sa.Column("action", sa.String(length=16), nullable=False),
        sa.Column("licence_label", sa.String(length=120), nullable=False),
        sa.Column("licence_url", sa.String(length=2048), nullable=False),
        sa.Column("attribution_text", sa.Text(), nullable=False),
        sa.Column("source_url", sa.String(length=2048), nullable=True),
        sa.Column("language", sa.String(length=16), nullable=True),
        sa.Column("applied_by_user_id", sa.Uuid(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_botanical_profile_field_applications"),
        sa.ForeignKeyConstraint(
            ["botanical_identity_id"],
            ["botanical_identities.id"],
            name="fk_bpfa_identity",
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["applied_by_user_id"],
            ["users.id"],
            name="fk_bpfa_applied_by_user",
            ondelete="RESTRICT",
        ),
        sa.CheckConstraint(_FIELD_CHECK_SQL, name="ck_bpfa_field"),
        sa.CheckConstraint("provider IN ('wcvp')", name="ck_bpfa_provider"),
        sa.CheckConstraint(
            "char_length(source_record_id) BETWEEN 1 AND 255 "
            "AND source_record_id = btrim(source_record_id) "
            "AND source_record_id !~ '[[:cntrl:]]'",
            name="ck_bpfa_source_record_id",
        ),
        sa.CheckConstraint(
            "char_length(source_version) BETWEEN 1 AND 64 "
            "AND source_version = btrim(source_version) "
            "AND source_version !~ '[[:cntrl:]]'",
            name="ck_bpfa_source_version",
        ),
        sa.CheckConstraint(
            "source_checksum IS NULL OR source_checksum ~ '^[0-9a-f]{64}$'",
            name="ck_bpfa_source_checksum",
        ),
        sa.CheckConstraint(
            "applied_value_hash ~ '^[0-9a-f]{64}$'",
            name="ck_bpfa_applied_value_hash",
        ),
        sa.CheckConstraint(
            "previous_value_hash IS NULL OR previous_value_hash ~ '^[0-9a-f]{64}$'",
            name="ck_bpfa_previous_value_hash",
        ),
        sa.CheckConstraint(
            "(action = 'apply' AND previous_value_hash IS NULL) OR "
            "(action = 'replace' AND previous_value_hash IS NOT NULL)",
            name="ck_bpfa_action_previous_hash",
        ),
        sa.CheckConstraint(
            "char_length(licence_label) BETWEEN 1 AND 120 "
            "AND licence_label = btrim(licence_label) "
            "AND licence_label !~ '[[:cntrl:]]'",
            name="ck_bpfa_licence_label",
        ),
        sa.CheckConstraint(
            "char_length(licence_url) BETWEEN 1 AND 2048 "
            "AND licence_url = btrim(licence_url) "
            "AND licence_url !~ '[[:cntrl:]]'",
            name="ck_bpfa_licence_url",
        ),
        sa.CheckConstraint(
            "char_length(attribution_text) BETWEEN 1 AND 2000 "
            "AND attribution_text = btrim(attribution_text) "
            "AND regexp_replace(attribution_text, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]'",
            name="ck_bpfa_attribution_text",
        ),
        sa.CheckConstraint(
            "source_url IS NULL OR ("
            "char_length(source_url) BETWEEN 1 AND 2048 "
            "AND source_url = btrim(source_url) "
            "AND source_url !~ '[[:cntrl:]]')",
            name="ck_bpfa_source_url",
        ),
        sa.CheckConstraint(
            "language IS NULL OR ("
            "char_length(language) BETWEEN 1 AND 16 "
            "AND language = btrim(language) "
            "AND language !~ '[[:cntrl:]]')",
            name="ck_bpfa_language",
        ),
    )
    op.create_index(
        "ix_bpfa_identity_field_applied",
        "botanical_profile_field_applications",
        ["botanical_identity_id", "field", "applied_at", "id"],
    )

    op.create_table(
        "botanical_profile_field_attributions",
        sa.Column("botanical_identity_id", sa.Uuid(), nullable=False),
        sa.Column("field", sa.String(length=32), nullable=False),
        sa.Column("application_id", sa.Uuid(), nullable=False),
        sa.Column("modified", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint(
            "botanical_identity_id",
            "field",
            name="pk_botanical_profile_field_attributions",
        ),
        sa.ForeignKeyConstraint(
            ["botanical_identity_id"],
            ["botanical_profiles.botanical_identity_id"],
            name="fk_bpfa_attr_profile",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["application_id"],
            ["botanical_profile_field_applications.id"],
            name="fk_bpfa_attr_application",
            ondelete="RESTRICT",
        ),
        sa.CheckConstraint(_FIELD_CHECK_SQL, name="ck_bpfa_attr_field"),
    )
    op.create_index(
        "ix_bpfa_attr_application_id",
        "botanical_profile_field_attributions",
        ["application_id"],
    )

    op.execute("""
      CREATE FUNCTION guard_profile_field_application() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Profile field provenance is immutable';
      END $$;
      CREATE TRIGGER immutable_botanical_profile_field_application BEFORE UPDATE OR DELETE
      ON botanical_profile_field_applications
      FOR EACH ROW EXECUTE FUNCTION guard_profile_field_application();
    """)


def downgrade() -> None:
    op.execute(
        "LOCK TABLE botanical_profile_field_attributions, "
        "botanical_profile_field_applications IN ACCESS EXCLUSIVE MODE"
    )
    if op.get_bind().scalar(
        sa.text(
            "SELECT EXISTS(SELECT 1 FROM botanical_profile_field_attributions) "
            "OR EXISTS(SELECT 1 FROM botanical_profile_field_applications)"
        )
    ):
        raise RuntimeError(
            "Profile field provenance exists; downgrade would destroy reviewed attribution history."
        )
    op.execute(
        "DROP TRIGGER immutable_botanical_profile_field_application "
        "ON botanical_profile_field_applications"
    )
    op.execute("DROP FUNCTION guard_profile_field_application()")
    op.drop_index("ix_bpfa_attr_application_id", table_name="botanical_profile_field_attributions")
    op.drop_table("botanical_profile_field_attributions")
    op.drop_index(
        "ix_bpfa_identity_field_applied", table_name="botanical_profile_field_applications"
    )
    op.drop_table("botanical_profile_field_applications")
