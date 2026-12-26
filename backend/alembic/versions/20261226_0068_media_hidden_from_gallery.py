"""Let a photo be left out of the Media gallery (MEDIA-HIDE-001).

Revision ID: 20261226_0068
Revises: 20261224_0066
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261226_0068"
down_revision: str | None = "20261224_0066"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "media_assets",
        sa.Column("hidden_from_gallery", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    # Images used only on suppliers are mostly logos, like the new ones added there. An image that
    # is also on another record, or is an identity's cover, stays in the gallery.
    op.execute(
        sa.text(
            """
            UPDATE media_assets AS asset
            SET hidden_from_gallery = true
            WHERE EXISTS (
                SELECT 1 FROM record_media_links AS link
                WHERE link.media_asset_id = asset.id AND link.supplier_id IS NOT NULL
              )
              AND NOT EXISTS (
                SELECT 1 FROM record_media_links AS link
                WHERE link.media_asset_id = asset.id AND link.supplier_id IS NULL
              )
              AND NOT EXISTS (
                SELECT 1 FROM botanical_identity_cover_images AS cover
                WHERE cover.media_asset_id = asset.id
              )
            """
        )
    )


def downgrade() -> None:
    # Only the gallery choice is lost; no image, link or cover is changed.
    op.drop_column("media_assets", "hidden_from_gallery")
