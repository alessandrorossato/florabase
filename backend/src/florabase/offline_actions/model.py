"""Ledger of actions sent from a device, one row for each accepted key (OFFLINE-ACTIONS-001)."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid7

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base

IDEMPOTENCY_KEY_PATTERN = r"^[A-Za-z0-9._-]{16,128}$"
SHA256_HEX_PATTERN = r"^[0-9a-f]{64}$"
# The last three belong to the next stage: listing them now spares a migration then.
ACTION_TYPES_SQL = (
    "'journal_entry', 'care', 'schedule_complete', 'move', 'sowing_create', 'germination_add'"
)


def utc_now() -> datetime:
    return datetime.now(UTC)


class OfflineAction(Base):
    """The stored answer to one action, so that sending it again adds nothing."""

    __tablename__ = "offline_actions"
    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_offline_actions_user_key"),
        CheckConstraint(
            f"idempotency_key ~ '{IDEMPOTENCY_KEY_PATTERN}'", name="ck_offline_actions_key"
        ),
        CheckConstraint(
            f"request_hash ~ '{SHA256_HEX_PATTERN}'", name="ck_offline_actions_request_hash"
        ),
        CheckConstraint(f"action_type IN ({ACTION_TYPES_SQL})", name="ck_offline_actions_type"),
        CheckConstraint(
            f"photo_sha256 IS NULL OR photo_sha256 ~ '{SHA256_HEX_PATTERN}'",
            name="ck_offline_actions_photo_sha256",
        ),
        CheckConstraint("expires_at > created_at", name="ck_offline_actions_expiry"),
        Index("ix_offline_actions_expires_at", "expires_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    user_id: Mapped[UUID] = mapped_column(
        Uuid(), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    action_type: Mapped[str] = mapped_column(String(32), nullable=False)
    # The phone's own clock when the person saved the action; it can be wrong.
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    answer: Mapped[dict[str, Any]] = mapped_column(JSONB(), nullable=False)
    photo_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    photo_answer: Mapped[dict[str, Any] | None] = mapped_column(JSONB(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
