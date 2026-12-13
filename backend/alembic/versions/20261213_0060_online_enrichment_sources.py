"""Add online enrichment settings, source details and wikidata/wikipedia checks (ENRICHMENT-006).

Revision ID: 20261213_0060
Revises: 20261212_0059
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261213_0060"
down_revision: str | None = "20261212_0059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ONLINE_LANGUAGES_CHECK = (
    "array_position(online_enrichment_languages, NULL) IS NULL "
    "AND cardinality(online_enrichment_languages) BETWEEN 1 AND 10 "
    "AND array_to_string(online_enrichment_languages, ',') ~ '^[a-z]{2,3}(,[a-z]{2,3})*$'"
)


def upgrade() -> None:
    op.add_column(
        "application_settings",
        sa.Column(
            "online_enrichment_enabled",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )
    op.add_column(
        "application_settings",
        sa.Column(
            "online_enrichment_prompted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
    )
    op.add_column(
        "application_settings",
        sa.Column(
            "online_enrichment_languages",
            postgresql.ARRAY(sa.String(length=3)),
            server_default=sa.text("'{en}'"),
            nullable=False,
        ),
    )
    op.create_check_constraint(
        "ck_application_settings_online_enrichment_languages",
        "application_settings",
        _ONLINE_LANGUAGES_CHECK,
    )

    op.add_column(
        "enrichment_source_states",
        sa.Column("details", postgresql.JSONB(), nullable=True),
    )

    op.drop_constraint(
        "ck_botanical_identity_common_names_source",
        "botanical_identity_common_names",
        type_="check",
    )
    op.create_check_constraint(
        "ck_botanical_identity_common_names_source",
        "botanical_identity_common_names",
        "source IN ('operator', 'gbif', 'import', 'wikidata')",
    )

    op.drop_constraint(
        "ck_bpfa_provider",
        "botanical_profile_field_applications",
        type_="check",
    )
    op.create_check_constraint(
        "ck_bpfa_provider",
        "botanical_profile_field_applications",
        "provider IN ('wcvp', 'wikipedia')",
    )


def downgrade() -> None:
    bind = op.get_bind()
    wikidata_count = bind.execute(
        sa.text("SELECT count(*) FROM botanical_identity_common_names WHERE source = 'wikidata'")
    ).scalar_one()
    if wikidata_count > 0:
        raise RuntimeError(
            "Cannot downgrade 20261213_0060: botanical_identity_common_names contains "
            f"{wikidata_count} row(s) with source='wikidata'. Remove or reassign those rows "
            "before downgrading."
        )
    wikipedia_count = bind.execute(
        sa.text(
            "SELECT count(*) FROM botanical_profile_field_applications WHERE provider = 'wikipedia'"
        )
    ).scalar_one()
    if wikipedia_count > 0:
        raise RuntimeError(
            "Cannot downgrade 20261213_0060: botanical_profile_field_applications contains "
            f"{wikipedia_count} row(s) with provider='wikipedia'. Remove those attributions "
            "and applications before downgrading."
        )

    op.drop_constraint(
        "ck_bpfa_provider",
        "botanical_profile_field_applications",
        type_="check",
    )
    op.create_check_constraint(
        "ck_bpfa_provider",
        "botanical_profile_field_applications",
        "provider IN ('wcvp')",
    )

    op.drop_constraint(
        "ck_botanical_identity_common_names_source",
        "botanical_identity_common_names",
        type_="check",
    )
    op.create_check_constraint(
        "ck_botanical_identity_common_names_source",
        "botanical_identity_common_names",
        "source IN ('operator', 'gbif', 'import')",
    )

    op.drop_column("enrichment_source_states", "details")
    op.drop_constraint(
        "ck_application_settings_online_enrichment_languages",
        "application_settings",
        type_="check",
    )
    op.drop_column("application_settings", "online_enrichment_languages")
    op.drop_column("application_settings", "online_enrichment_prompted_at")
    op.drop_column("application_settings", "online_enrichment_enabled")
