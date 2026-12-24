"""Remember which name of the identity a GBIF link was confirmed for.

Revision ID: 20261224_0066
Revises: 20261224_0065
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261224_0066"
down_revision: str | None = "20261224_0065"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "external_taxon_links",
        sa.Column("identity_scientific_name", sa.String(length=255), nullable=True),
    )
    # A link was confirmed for the name the identity had that day: the first one a rename replaced
    # later, or the present one when there was none. An accepted-name correction is no rename: the
    # species stayed the same.
    op.execute(
        sa.text(
            """
            UPDATE external_taxon_links AS link
            SET identity_scientific_name = coalesce(
              (
                SELECT former.scientific_name
                FROM botanical_identity_names AS former
                WHERE former.botanical_identity_id = link.botanical_identity_id
                  AND former.status_kind IN ('initial_recorded', 'former_accepted')
                  AND former.superseded_at > link.linked_at
                  AND NOT EXISTS (
                    SELECT 1
                    FROM botanical_identity_reconciliations AS correction
                    WHERE correction.identity_id = link.botanical_identity_id
                      AND correction.kind = 'accepted_name_correction'
                      AND correction.evidence ->> 'superseded_name_id' = former.id::text
                  )
                ORDER BY former.superseded_at, former.effective_from, former.id
                LIMIT 1
              ),
              identity.scientific_name
            )
            FROM botanical_identities AS identity
            WHERE identity.id = link.botanical_identity_id
            """
        )
    )
    op.alter_column("external_taxon_links", "identity_scientific_name", nullable=False)


def downgrade() -> None:
    op.drop_column("external_taxon_links", "identity_scientific_name")
