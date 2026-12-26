"""Remember the answers to actions sent from a device (OFFLINE-ACTIONS-001).

Revision ID: 20261226_0067
Revises: 20261224_0066
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261226_0067"
down_revision: str | None = "20261224_0066"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "offline_actions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("request_hash", sa.String(length=64), nullable=False),
        sa.Column("action_type", sa.String(length=32), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("answer", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("photo_sha256", sa.String(length=64), nullable=True),
        sa.Column("photo_answer", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "idempotency_key", name="uq_offline_actions_user_key"),
        sa.CheckConstraint(
            "idempotency_key ~ '^[A-Za-z0-9._-]{16,128}$'", name="ck_offline_actions_key"
        ),
        sa.CheckConstraint(
            "request_hash ~ '^[0-9a-f]{64}$'", name="ck_offline_actions_request_hash"
        ),
        # The last three belong to the next stage of offline use.
        sa.CheckConstraint(
            "action_type IN ('journal_entry', 'care', 'schedule_complete', "
            "'move', 'sowing_create', 'germination_add')",
            name="ck_offline_actions_type",
        ),
        sa.CheckConstraint(
            "photo_sha256 IS NULL OR photo_sha256 ~ '^[0-9a-f]{64}$'",
            name="ck_offline_actions_photo_sha256",
        ),
        sa.CheckConstraint("expires_at > created_at", name="ck_offline_actions_expiry"),
    )
    op.create_index("ix_offline_actions_expires_at", "offline_actions", ["expires_at"])


def downgrade() -> None:
    op.drop_table("offline_actions")
