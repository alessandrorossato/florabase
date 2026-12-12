from sqlalchemy import Boolean, CheckConstraint, SmallInteger, String, text, true
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from florabase.acquisitions.model import TEMPLATE_CHECK
from florabase.db.base import Base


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
    # ENRICHMENT-005: source keys the owner switched off for automatic runs.
    disabled_enrichment_sources: Mapped[list[str]] = mapped_column(
        ARRAY(String(32)), server_default=text("'{}'"), nullable=False
    )
