from datetime import datetime
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, String, Uuid, false
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base

SOURCE_STATUSES = ("linked", "not_found", "needs_review", "unavailable", "failed")


class EnrichmentSourceState(Base):
    """Last automatic outcome of one source for one identity, plus the owner's exclusion."""

    __tablename__ = "enrichment_source_states"
    __table_args__ = (
        # Keys are code-defined; a regex keeps new sources migration-free.
        CheckConstraint(
            "source_key ~ '^[a-z][a-z0-9_]{1,31}$'", name="ck_enrichment_source_states_key"
        ),
        CheckConstraint(
            "status IS NULL OR status IN "
            "('linked', 'not_found', 'needs_review', 'unavailable', 'failed')",
            name="ck_enrichment_source_states_status",
        ),
        CheckConstraint(
            "reason IS NULL OR char_length(reason) <= 500",
            name="ck_enrichment_source_states_reason",
        ),
    )
    identity_id: Mapped[UUID] = mapped_column(
        Uuid(), ForeignKey("botanical_identities.id", ondelete="CASCADE"), primary_key=True
    )
    source_key: Mapped[str] = mapped_column(String(32), primary_key=True)
    status: Mapped[str | None] = mapped_column(String(24))
    reason_code: Mapped[str | None] = mapped_column(String(64))
    reason: Mapped[str | None] = mapped_column(String(500))
    details: Mapped[dict[str, object] | None] = mapped_column(JSONB(), nullable=True)
    excluded: Mapped[bool] = mapped_column(Boolean(), server_default=false(), nullable=False)
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
