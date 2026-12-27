"""Add taxon_articles link table for order, family and genus pages (TAXONOMY-007).

Revision ID: 20261227_0069
Revises: 20261226_0068
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261227_0069"
down_revision: str | None = "20261226_0068"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "taxon_articles",
        sa.Column("wfo_id", sa.String(length=14), primary_key=True),
        sa.Column("language", sa.String(length=3), primary_key=True),
        sa.Column("article_id", sa.Uuid(), nullable=True),
        sa.Column("scientific_name", sa.String(length=1000), nullable=False),
        sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_error", sa.String(length=64), nullable=True),
        sa.Column("orphaned_since", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["article_id"],
            ["species_articles.id"],
            name="fk_taxon_articles_article",
            ondelete="RESTRICT",
        ),
        sa.CheckConstraint("wfo_id ~ '^wfo-[0-9]{10}$'", name="ck_taxon_articles_wfo_id"),
        sa.CheckConstraint("language ~ '^[a-z]{2,3}$'", name="ck_taxon_articles_language"),
        sa.CheckConstraint(
            "btrim(scientific_name) <> ''", name="ck_taxon_articles_scientific_name"
        ),
        sa.CheckConstraint(
            "retrieved_at IS NOT NULL OR last_error IS NOT NULL",
            name="ck_taxon_articles_attempt",
        ),
        sa.CheckConstraint(
            "article_id IS NULL OR retrieved_at IS NOT NULL",
            name="ck_taxon_articles_article_retrieved",
        ),
        sa.CheckConstraint(
            "last_error IS NULL OR btrim(last_error) <> ''",
            name="ck_taxon_articles_last_error",
        ),
    )
    op.create_index("ix_taxon_articles_article_id", "taxon_articles", ["article_id"])


def downgrade() -> None:
    # Saved taxon articles can be fetched again from Wikipedia; no owner-authored data is lost.
    op.drop_index("ix_taxon_articles_article_id", table_name="taxon_articles")
    op.drop_table("taxon_articles")
    op.execute(
        sa.text(
            "DELETE FROM species_articles AS article WHERE NOT EXISTS "
            "(SELECT 1 FROM identity_articles AS link WHERE link.article_id = article.id)"
        )
    )
