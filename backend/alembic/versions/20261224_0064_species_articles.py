"""Add species articles and the owner's notes for the About tab (ENRICHMENT-009).

Revision ID: 20261224_0064
Revises: 20261220_0063
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261224_0064"
down_revision: str | None = "20261220_0063"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "species_articles",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("language", sa.String(length=3), nullable=False),
        sa.Column("page_id", sa.BigInteger(), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("revision_id", sa.BigInteger(), nullable=False),
        sa.Column("revision_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("source_url", sa.String(length=2048), nullable=False),
        sa.Column("licence_label", sa.String(length=120), nullable=False),
        sa.Column("licence_url", sa.String(length=2048), nullable=False),
        sa.Column("lead", sa.Text(), nullable=False),
        sa.Column("sections", postgresql.JSONB(), nullable=False),
        sa.UniqueConstraint("language", "page_id", name="uq_species_articles_language_page"),
        sa.CheckConstraint("language ~ '^[a-z]{2,3}$'", name="ck_species_articles_language"),
        sa.CheckConstraint("page_id > 0 AND revision_id > 0", name="ck_species_articles_ids"),
        sa.CheckConstraint("btrim(title) <> ''", name="ck_species_articles_title"),
        sa.CheckConstraint("source_url ~ '^https://'", name="ck_species_articles_source_url"),
        sa.CheckConstraint("jsonb_typeof(sections) = 'array'", name="ck_species_articles_sections"),
    )
    op.create_table(
        "identity_articles",
        sa.Column("botanical_identity_id", sa.Uuid(), primary_key=True),
        sa.Column("language", sa.String(length=3), primary_key=True),
        sa.Column("article_id", sa.Uuid(), nullable=False),
        sa.Column("scientific_name", sa.String(length=255), nullable=False),
        sa.Column("wikidata_item", sa.String(length=32), nullable=False),
        sa.ForeignKeyConstraint(
            ["botanical_identity_id"],
            ["botanical_identities.id"],
            name="fk_identity_articles_identity",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["article_id"],
            ["species_articles.id"],
            name="fk_identity_articles_article",
            ondelete="RESTRICT",
        ),
    )
    op.create_index("ix_identity_articles_article_id", "identity_articles", ["article_id"])
    op.create_table(
        "identity_notes",
        sa.Column("botanical_identity_id", sa.Uuid(), primary_key=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["botanical_identity_id"],
            ["botanical_identities.id"],
            name="fk_identity_notes_identity",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "btrim(text) <> '' AND char_length(text) <= 20000", name="ck_identity_notes_text"
        ),
    )


def downgrade() -> None:
    # The owner wrote these notes by hand; nothing else can bring them back.
    notes = op.get_bind().execute(sa.text("SELECT count(*) FROM identity_notes")).scalar_one()
    if notes:
        raise RuntimeError(
            f"Cannot downgrade 20261224_0064: {notes} identity note(s) would be lost. "
            "Export or clear them first."
        )
    op.drop_table("identity_notes")
    op.drop_index("ix_identity_articles_article_id", table_name="identity_articles")
    op.drop_table("identity_articles")
    op.drop_table("species_articles")
