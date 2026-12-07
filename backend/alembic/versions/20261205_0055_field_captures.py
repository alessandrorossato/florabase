"""Add field-capture idempotency table and provenance coordinate index (FIELD-CAPTURE-001).

Revision ID: 20261205_0055
Revises: 20261129_0054
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261205_0055"
down_revision: str | None = "20261129_0054"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "field_capture_idempotency",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("request_hash", sa.String(length=64), nullable=False),
        sa.Column("response_status", sa.SmallInteger(), nullable=False),
        sa.Column("response_body", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("record_kind", sa.String(length=32), nullable=False),
        sa.Column("record_id", sa.Uuid(), nullable=False),
        sa.Column("photo_link_id", sa.Uuid(), nullable=True),
        sa.Column("photo_sha256", sa.String(length=64), nullable=True),
        sa.Column("photo_response_body", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "user_id",
            "idempotency_key",
            name="uq_field_capture_idempotency_user_key",
        ),
        sa.CheckConstraint(
            "idempotency_key ~ '^[A-Za-z0-9._-]{16,128}$'",
            name="ck_field_capture_idempotency_key",
        ),
        sa.CheckConstraint(
            "request_hash ~ '^[0-9a-f]{64}$'",
            name="ck_field_capture_idempotency_request_hash",
        ),
        sa.CheckConstraint(
            "response_status BETWEEN 200 AND 299",
            name="ck_field_capture_idempotency_status",
        ),
        sa.CheckConstraint(
            "record_kind IN ('seed_lot', 'vegetative_lot', 'plant', 'plant_group', 'draft')",
            name="ck_field_capture_idempotency_record_kind",
        ),
        sa.CheckConstraint(
            "photo_sha256 IS NULL OR photo_sha256 ~ '^[0-9a-f]{64}$'",
            name="ck_field_capture_idempotency_photo_sha256",
        ),
        sa.CheckConstraint(
            "expires_at > created_at",
            name="ck_field_capture_idempotency_expiry",
        ),
    )
    op.create_index(
        "ix_field_capture_idempotency_expires_at",
        "field_capture_idempotency",
        ["expires_at"],
    )
    op.create_index(
        "ix_provenance_sites_coordinates",
        "provenance_sites",
        ["latitude", "longitude"],
        postgresql_where=sa.text("latitude IS NOT NULL AND longitude IS NOT NULL"),
    )
    op.create_table(
        "field_capture_drafts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=False),
        sa.Column("captured_on_precision", sa.String(length=16), nullable=False),
        sa.Column("captured_on_year", sa.SmallInteger(), nullable=False),
        sa.Column("captured_on_month", sa.SmallInteger(), nullable=False),
        sa.Column("captured_on_day", sa.SmallInteger(), nullable=False),
        sa.Column("latitude", sa.Numeric(precision=9, scale=6), nullable=True),
        sa.Column("longitude", sa.Numeric(precision=9, scale=6), nullable=True),
        sa.Column("coordinate_accuracy_m", sa.Numeric(precision=12, scale=3), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("photo_attachment_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("completed_record_kind", sa.String(length=32), nullable=True),
        sa.Column("completed_record_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["photo_attachment_id"], ["attachments.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "captured_on_precision = 'day' AND captured_on_year BETWEEN 1 AND 9999 "
            "AND captured_on_month BETWEEN 1 AND 12 AND captured_on_day BETWEEN 1 AND 31 "
            "AND make_date(captured_on_year, captured_on_month, captured_on_day) IS NOT NULL",
            name="ck_field_capture_drafts_captured_on",
        ),
        sa.CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR "
            "(latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180) IS TRUE",
            name="ck_field_capture_drafts_coordinates",
        ),
        sa.CheckConstraint(
            "coordinate_accuracy_m IS NULL OR "
            "(latitude IS NOT NULL AND longitude IS NOT NULL AND coordinate_accuracy_m >= 0)",
            name="ck_field_capture_drafts_accuracy",
        ),
        sa.CheckConstraint(
            "notes IS NULL OR (char_length(notes) BETWEEN 1 AND 20000 AND notes = btrim(notes) "
            "AND regexp_replace(notes, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')",
            name="ck_field_capture_drafts_notes",
        ),
        sa.CheckConstraint(
            "status IN ('open', 'completed', 'discarded')",
            name="ck_field_capture_drafts_status",
        ),
        sa.CheckConstraint(
            "completed_record_kind IS NULL OR completed_record_kind IN ("
            "'seed_lot', 'sowing', 'plant', 'plant_group', 'event', 'harvest', "
            "'supplier', 'vegetative_lot', 'propagation_attempt')",
            name="ck_field_capture_drafts_completed_kind",
        ),
        sa.CheckConstraint(
            "(status = 'completed' AND completed_record_kind IS NOT NULL "
            "AND completed_record_id IS NOT NULL) OR "
            "(status IN ('open', 'discarded') AND completed_record_kind IS NULL "
            "AND completed_record_id IS NULL)",
            name="ck_field_capture_drafts_completed_state",
        ),
    )
    op.create_index(
        "ix_field_capture_drafts_user_status",
        "field_capture_drafts",
        ["created_by_user_id", "status", "created_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_field_capture_drafts_user_status", table_name="field_capture_drafts")
    op.drop_table("field_capture_drafts")
    op.drop_index("ix_provenance_sites_coordinates", table_name="provenance_sites")
    op.drop_index("ix_field_capture_idempotency_expires_at", table_name="field_capture_idempotency")
    op.drop_table("field_capture_idempotency")
