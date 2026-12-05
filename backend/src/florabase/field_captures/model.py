"""Idempotency ledger for field captures (FIELD-CAPTURE-001, ADR 0018)."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid7

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base

IDEMPOTENCY_KEY_MAX = 128
IDEMPOTENCY_KEY_PATTERN = r"^[A-Za-z0-9._-]{16,128}$"
SHA256_HEX_PATTERN = r"^[0-9a-f]{64}$"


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
            "record_kind IN ('seed_lot', 'vegetative_lot', 'plant', 'plant_group')",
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
