"""Idempotency ledger and saved drafts for field captures (FIELD-CAPTURE-001, ADR 0018)."""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid7

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base

IDEMPOTENCY_KEY_MAX = 128
IDEMPOTENCY_KEY_PATTERN = r"^[A-Za-z0-9._-]{16,128}$"
SHA256_HEX_PATTERN = r"^[0-9a-f]{64}$"
DRAFT_TARGET_KINDS_SQL = (
    "'seed_lot', 'sowing', 'plant', 'plant_group', 'event', 'harvest', "
    "'supplier', 'vegetative_lot', 'propagation_attempt'"
)


def utc_now() -> datetime:
    return datetime.now(UTC)


class FieldCaptureIdempotency(Base):
    """Per-user 90-day idempotency record for ``POST /api/v1/field-captures`` and its photo step."""

    __tablename__ = "field_capture_idempotency"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "idempotency_key",
            name="uq_field_capture_idempotency_user_key",
        ),
        CheckConstraint(
            f"idempotency_key ~ '{IDEMPOTENCY_KEY_PATTERN}'",
            name="ck_field_capture_idempotency_key",
        ),
        CheckConstraint(
            f"request_hash ~ '{SHA256_HEX_PATTERN}'",
            name="ck_field_capture_idempotency_request_hash",
        ),
        CheckConstraint(
            "response_status BETWEEN 200 AND 299",
            name="ck_field_capture_idempotency_status",
        ),
        CheckConstraint(
            "record_kind IN ('seed_lot', 'vegetative_lot', 'plant', 'plant_group', 'draft')",
            name="ck_field_capture_idempotency_record_kind",
        ),
        CheckConstraint(
            f"photo_sha256 IS NULL OR photo_sha256 ~ '{SHA256_HEX_PATTERN}'",
            name="ck_field_capture_idempotency_photo_sha256",
        ),
        CheckConstraint(
            "expires_at > created_at",
            name="ck_field_capture_idempotency_expiry",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(
        Uuid(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    idempotency_key: Mapped[str] = mapped_column(String(IDEMPOTENCY_KEY_MAX), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    response_status: Mapped[int] = mapped_column(SmallInteger(), nullable=False)
    response_body: Mapped[dict[str, Any]] = mapped_column(JSONB(), nullable=False)
    record_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    record_id: Mapped[UUID] = mapped_column(Uuid(), nullable=False)
    photo_link_id: Mapped[UUID | None] = mapped_column(Uuid(), nullable=True)
    photo_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    photo_response_body: Mapped[dict[str, Any] | None] = mapped_column(JSONB(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


Index("ix_field_capture_idempotency_expires_at", FieldCaptureIdempotency.expires_at)


class FieldCaptureDraft(Base):
    """Saved "save for later" field capture awaiting completion or attachment."""

    __tablename__ = "field_capture_drafts"
    __table_args__ = (
        CheckConstraint(
            "captured_on_precision = 'day' AND captured_on_year BETWEEN 1 AND 9999 "
            "AND captured_on_month BETWEEN 1 AND 12 AND captured_on_day BETWEEN 1 AND 31 "
            "AND make_date(captured_on_year, captured_on_month, captured_on_day) IS NOT NULL",
            name="ck_field_capture_drafts_captured_on",
        ),
        CheckConstraint(
            "(latitude IS NULL AND longitude IS NULL) OR "
            "(latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180) IS TRUE",
            name="ck_field_capture_drafts_coordinates",
        ),
        CheckConstraint(
            "coordinate_accuracy_m IS NULL OR "
            "(latitude IS NOT NULL AND longitude IS NOT NULL AND coordinate_accuracy_m >= 0)",
            name="ck_field_capture_drafts_accuracy",
        ),
        CheckConstraint(
            "notes IS NULL OR (char_length(notes) BETWEEN 1 AND 20000 AND notes = btrim(notes) "
            "AND regexp_replace(notes, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')",
            name="ck_field_capture_drafts_notes",
        ),
        CheckConstraint(
            "status IN ('open', 'completed', 'discarded')",
            name="ck_field_capture_drafts_status",
        ),
        CheckConstraint(
            f"completed_record_kind IS NULL OR completed_record_kind IN ({DRAFT_TARGET_KINDS_SQL})",
            name="ck_field_capture_drafts_completed_kind",
        ),
        CheckConstraint(
            "(status = 'completed' AND completed_record_kind IS NOT NULL "
            "AND completed_record_id IS NOT NULL) OR "
            "(status IN ('open', 'discarded') AND completed_record_kind IS NULL "
            "AND completed_record_id IS NULL)",
            name="ck_field_capture_drafts_completed_state",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    created_by_user_id: Mapped[UUID] = mapped_column(
        Uuid(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    captured_on_precision: Mapped[str] = mapped_column(String(16), nullable=False)
    captured_on_year: Mapped[int] = mapped_column(SmallInteger(), nullable=False)
    captured_on_month: Mapped[int] = mapped_column(SmallInteger(), nullable=False)
    captured_on_day: Mapped[int] = mapped_column(SmallInteger(), nullable=False)
    latitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6), nullable=True)
    longitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6), nullable=True)
    coordinate_accuracy_m: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text(), nullable=True)
    photo_attachment_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("attachments.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="open")
    completed_record_kind: Mapped[str | None] = mapped_column(String(32), nullable=True)
    completed_record_id: Mapped[UUID | None] = mapped_column(Uuid(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )


Index(
    "ix_field_capture_drafts_user_status",
    FieldCaptureDraft.created_by_user_id,
    FieldCaptureDraft.status,
    FieldCaptureDraft.created_at,
)
