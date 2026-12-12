"""Add personal access tokens for the declared stable API (API-001).

Revision ID: 20261212_0058
Revises: 20261208_0057
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261212_0058"
down_revision: str | None = "20261208_0057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "personal_access_tokens",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("scope", sa.String(length=16), nullable=False),
        sa.Column("token_digest", sa.LargeBinary(length=32), nullable=False),
        sa.Column("token_hint", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "octet_length(token_digest) = 32", name="ck_personal_access_tokens_token_digest"
        ),
        sa.CheckConstraint(
            "scope IN ('read', 'read_write')", name="ck_personal_access_tokens_scope"
        ),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 120", name="ck_personal_access_tokens_name_length"
        ),
        sa.CheckConstraint(
            "char_length(token_hint) BETWEEN 4 AND 16", name="ck_personal_access_tokens_hint"
        ),
        sa.CheckConstraint(
            "expires_at IS NULL OR expires_at > created_at",
            name="ck_personal_access_tokens_expiry_after_create",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_personal_access_tokens_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_personal_access_tokens")),
        sa.UniqueConstraint("token_digest", name=op.f("uq_personal_access_tokens_token_digest")),
    )
    op.create_index(
        "ix_personal_access_tokens_user_active",
        "personal_access_tokens",
        ["user_id", "revoked_at"],
    )


def downgrade() -> None:
    # Tokens are credentials only; dropping them revokes every token, losing no collection data.
    op.drop_index("ix_personal_access_tokens_user_active", table_name="personal_access_tokens")
    op.drop_table("personal_access_tokens")
