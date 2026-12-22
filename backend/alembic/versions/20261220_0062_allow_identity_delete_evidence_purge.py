"""Allow transaction-local UUID-scoped DELETE of enrichment provenance on identity delete.

Revision ID: 20261220_0062
Revises: 20261214_0061
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20261220_0062"
down_revision: str | None = "20261214_0061"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE OR REPLACE FUNCTION guard_native_range_evidence() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_OP = 'DELETE'
             AND TG_TABLE_NAME = 'native_range_applications'
             AND current_setting('florabase.allow_identity_evidence_purge', true)
                 = OLD.identity_id::text
          THEN
            RETURN OLD;
          END IF;
          RAISE EXCEPTION 'Native-range source evidence is immutable';
        END $$;

        CREATE OR REPLACE FUNCTION guard_profile_field_application() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_OP = 'DELETE'
             AND current_setting('florabase.allow_identity_evidence_purge', true)
                 = OLD.botanical_identity_id::text
          THEN
            RETURN OLD;
          END IF;
          RAISE EXCEPTION 'Profile field provenance is immutable';
        END $$;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        CREATE OR REPLACE FUNCTION guard_native_range_evidence() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'Native-range source evidence is immutable';
        END $$;

        CREATE OR REPLACE FUNCTION guard_profile_field_application() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'Profile field provenance is immutable';
        END $$;
        """
    )
