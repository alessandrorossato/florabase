from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, SmallInteger, String, false, text, true
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from florabase.acquisitions.model import TEMPLATE_CHECK
from florabase.db.base import Base

ONLINE_ENRICHMENT_LANGUAGES_CHECK = (
    "array_position(online_enrichment_languages, NULL) IS NULL "
    "AND cardinality(online_enrichment_languages) BETWEEN 1 AND 10 "
    "AND array_to_string(online_enrichment_languages, ',') ~ '^[a-z]{2,3}(,[a-z]{2,3})*$'"
)
GROWING_SEASON_MONTHS_CHECK = (
    "array_position(growing_season_months, NULL) IS NULL "
    "AND cardinality(growing_season_months) BETWEEN 1 AND 12 "
    "AND growing_season_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]"
)


class ApplicationSettings(Base):
    """One installation-wide configuration row, not a collection/domain record."""

    __tablename__ = "application_settings"
    __table_args__ = (
        CheckConstraint("id = 1", name="ck_application_settings_singleton"),
        CheckConstraint(
            "default_label_preset IN ('small', 'medium', 'large')",
            name="ck_application_settings_label_preset",
        ),
        CheckConstraint(TEMPLATE_CHECK, name="ck_application_settings_accession_template"),
        CheckConstraint(
            ONLINE_ENRICHMENT_LANGUAGES_CHECK,
            name="ck_application_settings_online_enrichment_languages",
        ),
        CheckConstraint(
            "default_currency IS NULL OR default_currency ~ '^[A-Z]{3}$'",
            name="ck_application_settings_default_currency",
        ),
        CheckConstraint(
            GROWING_SEASON_MONTHS_CHECK,
            name="ck_application_settings_growing_season_months",
        ),
    )
    id: Mapped[int] = mapped_column(SmallInteger(), primary_key=True)
    public_qr_base_url: Mapped[str | None] = mapped_column(String(200))
    default_label_preset: Mapped[str] = mapped_column(String(16))
    # UI-POLISH-007: unused by the UI (external images always save a local copy;
    # licence and attribution inputs were removed). Columns kept in place without migration.
    media_save_local_copy_default: Mapped[bool] = mapped_column(Boolean(), server_default=true())
    media_default_attribution: Mapped[str | None] = mapped_column(String(2000))
    media_default_licence_label: Mapped[str | None] = mapped_column(String(2000))
    media_default_licence_url: Mapped[str | None] = mapped_column(String(2048))
    # ACQUISITION-001: e.g. "{year}-{seq:04}"; NULL = accession numbers typed or left blank.
    accession_template: Mapped[str | None] = mapped_column(String(64))
    # ORDER-002: server-wide ISO 4217 currency code pre-filled on new Orders; NULL = none.
    default_currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    # ENRICHMENT-005: source keys the owner switched off for automatic runs.
    disabled_enrichment_sources: Mapped[list[str]] = mapped_column(
        ARRAY(String(32)), server_default=text("'{}'"), nullable=False
    )
    # ENRICHMENT-006: single owner switch (off by default), one-time prompt timestamp and languages.
    online_enrichment_enabled: Mapped[bool] = mapped_column(
        Boolean(), server_default=false(), nullable=False
    )
    online_enrichment_prompted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    online_enrichment_languages: Mapped[list[str]] = mapped_column(
        ARRAY(String(3)), server_default=text("'{en}'"), nullable=False
    )
    # SCHEDULE-003: one-tap Done journal default and Growing season preset months.
    schedule_done_records_journal: Mapped[bool] = mapped_column(
        Boolean(), server_default=true(), nullable=False
    )
    growing_season_months: Mapped[list[int]] = mapped_column(
        ARRAY(SmallInteger()), server_default=text("'{3,4,5,6,7,8,9,10}'"), nullable=False
    )
