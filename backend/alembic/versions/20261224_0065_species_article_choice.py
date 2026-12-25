"""Add order, family and genus summaries and the owner's choice of article (ENRICHMENT-009).

Revision ID: 20261224_0065
Revises: 20261224_0064
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261224_0065"
down_revision: str | None = "20261224_0064"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "taxon_summaries",
        sa.Column("wfo_id", sa.String(length=14), primary_key=True),
        sa.Column("language", sa.String(length=3), primary_key=True),
        sa.Column("scientific_name", sa.String(length=1000), nullable=False),
        sa.Column("title", sa.String(length=255)),
        sa.Column("text", sa.Text()),
        sa.Column("revision_id", sa.BigInteger()),
        sa.Column("source_url", sa.String(length=2048)),
        sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("wfo_id ~ '^wfo-[0-9]{10}$'", name="ck_taxon_summaries_wfo_id"),
        sa.CheckConstraint("language ~ '^[a-z]{2,3}$'", name="ck_taxon_summaries_language"),
        sa.CheckConstraint(
            "num_nulls(title, text, revision_id, source_url) IN (0, 4)",
            name="ck_taxon_summaries_complete",
        ),
        sa.CheckConstraint("source_url ~ '^https://'", name="ck_taxon_summaries_source_url"),
    )
    # Without a Wikidata item the owner picked the article.
    op.alter_column("identity_articles", "wikidata_item", nullable=True)


def downgrade() -> None:
    # Only links go: picking the article again takes one step, and its text can be fetched again.
    op.execute(sa.text("DELETE FROM identity_articles WHERE wikidata_item IS NULL"))
    op.execute(
        sa.text(
            "DELETE FROM species_articles AS article WHERE NOT EXISTS "
            "(SELECT 1 FROM identity_articles AS link WHERE link.article_id = article.id)"
        )
    )
    op.alter_column("identity_articles", "wikidata_item", nullable=False)
    op.drop_table("taxon_summaries")
