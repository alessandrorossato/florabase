from datetime import UTC, datetime
from typing import Literal
from uuid import UUID, uuid7

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    Uuid,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base

ProfileFieldName = Literal[
    "description",
    "origin_distribution",
    "cultivation",
    "uses",
    "warnings",
]
ProfileFieldProvider = Literal["wcvp", "wikipedia"]
ProfileFieldAction = Literal["apply", "replace"]

PROFILE_FIELDS: tuple[ProfileFieldName, ...] = (
    "description",
    "origin_distribution",
    "cultivation",
    "uses",
    "warnings",
)
MAX_PROFILE_SECTION_LENGTH = 20_000
MAX_ATTRIBUTION_TEXT_LENGTH = 2_000
MAX_LICENCE_LABEL_LENGTH = 120
MAX_PROVENANCE_URL_LENGTH = 2_048

_FIELD_CHECK_SQL = (
    "field IN ('description', 'origin_distribution', 'cultivation', 'uses', 'warnings')"
)


class BotanicalProfile(Base):
    __tablename__ = "botanical_profiles"
    __table_args__ = tuple(
        constraint
        for field in PROFILE_FIELDS
        for constraint in (
            CheckConstraint(
                f"{field} IS NULL OR char_length({field}) BETWEEN 1 AND "
                f"{MAX_PROFILE_SECTION_LENGTH}",
                name=f"ck_botanical_profiles_{field}_length",
            ),
            CheckConstraint(
                f"{field} IS NULL OR {field} !~ '^[[:space:]]|[[:space:]]$'",
                name=f"ck_botanical_profiles_{field}_trimmed",
            ),
            CheckConstraint(
                f"{field} IS NULL OR "
                f"regexp_replace({field}, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]'",
                name=f"ck_botanical_profiles_{field}_no_control",
            ),
        )
    )

    botanical_identity_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "botanical_identities.id",
            name="fk_botanical_profiles_identity",
            ondelete="CASCADE",
        ),
        primary_key=True,
    )
    description: Mapped[str | None] = mapped_column(Text(), nullable=True)
    origin_distribution: Mapped[str | None] = mapped_column(Text(), nullable=True)
    cultivation: Mapped[str | None] = mapped_column(Text(), nullable=True)
    uses: Mapped[str | None] = mapped_column(Text(), nullable=True)
    warnings: Mapped[str | None] = mapped_column(Text(), nullable=True)


def utc_now() -> datetime:
    return datetime.now(UTC)


class BotanicalProfileNativeRange(Base):
    __tablename__ = "botanical_profile_native_ranges"

    botanical_profile_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "botanical_profiles.botanical_identity_id",
            name="fk_botanical_profile_native_ranges_profile",
            ondelete="CASCADE",
        ),
        primary_key=True,
    )
    geographic_place_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "geographic_places.id",
            name="fk_botanical_profile_native_ranges_place",
            ondelete="RESTRICT",
        ),
        primary_key=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class BotanicalProfileFieldApplication(Base):
    """Immutable provenance record for every applied or replaced profile text field."""

    __tablename__ = "botanical_profile_field_applications"
    __table_args__ = (
        CheckConstraint(_FIELD_CHECK_SQL, name="ck_bpfa_field"),
        CheckConstraint("provider IN ('wcvp', 'wikipedia')", name="ck_bpfa_provider"),
        CheckConstraint(
            "char_length(source_record_id) BETWEEN 1 AND 255 "
            "AND source_record_id = btrim(source_record_id) "
            "AND source_record_id !~ '[[:cntrl:]]'",
            name="ck_bpfa_source_record_id",
        ),
        CheckConstraint(
            "char_length(source_version) BETWEEN 1 AND 64 "
            "AND source_version = btrim(source_version) "
            "AND source_version !~ '[[:cntrl:]]'",
            name="ck_bpfa_source_version",
        ),
        CheckConstraint(
            "source_checksum IS NULL OR source_checksum ~ '^[0-9a-f]{64}$'",
            name="ck_bpfa_source_checksum",
        ),
        CheckConstraint(
            "applied_value_hash ~ '^[0-9a-f]{64}$'",
            name="ck_bpfa_applied_value_hash",
        ),
        CheckConstraint(
            "previous_value_hash IS NULL OR previous_value_hash ~ '^[0-9a-f]{64}$'",
            name="ck_bpfa_previous_value_hash",
        ),
        CheckConstraint(
            "(action = 'apply' AND previous_value_hash IS NULL) OR "
            "(action = 'replace' AND previous_value_hash IS NOT NULL)",
            name="ck_bpfa_action_previous_hash",
        ),
        CheckConstraint(
            "char_length(licence_label) BETWEEN 1 AND 120 "
            "AND licence_label = btrim(licence_label) "
            "AND licence_label !~ '[[:cntrl:]]'",
            name="ck_bpfa_licence_label",
        ),
        CheckConstraint(
            "char_length(licence_url) BETWEEN 1 AND 2048 "
            "AND licence_url = btrim(licence_url) "
            "AND licence_url !~ '[[:cntrl:]]'",
            name="ck_bpfa_licence_url",
        ),
        CheckConstraint(
            "char_length(attribution_text) BETWEEN 1 AND 2000 "
            "AND attribution_text = btrim(attribution_text) "
            "AND regexp_replace(attribution_text, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]'",
            name="ck_bpfa_attribution_text",
        ),
        CheckConstraint(
            "source_url IS NULL OR ("
            "char_length(source_url) BETWEEN 1 AND 2048 "
            "AND source_url = btrim(source_url) "
            "AND source_url !~ '[[:cntrl:]]')",
            name="ck_bpfa_source_url",
        ),
        CheckConstraint(
            "language IS NULL OR ("
            "char_length(language) BETWEEN 1 AND 16 "
            "AND language = btrim(language) "
            "AND language !~ '[[:cntrl:]]')",
            name="ck_bpfa_language",
        ),
        Index(
            "ix_bpfa_identity_field_applied",
            "botanical_identity_id",
            "field",
            "applied_at",
            "id",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    botanical_identity_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "botanical_identities.id",
            name="fk_bpfa_identity",
            ondelete="RESTRICT",
        ),
        nullable=False,
    )
    field: Mapped[str] = mapped_column(String(32), nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    source_record_id: Mapped[str] = mapped_column(String(255), nullable=False)
    source_version: Mapped[str] = mapped_column(String(64), nullable=False)
    source_checksum: Mapped[str | None] = mapped_column(String(64), nullable=True)
    retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    applied_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    applied_value_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    previous_value_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    licence_label: Mapped[str] = mapped_column(String(120), nullable=False)
    licence_url: Mapped[str] = mapped_column(String(2048), nullable=False)
    attribution_text: Mapped[str] = mapped_column(Text(), nullable=False)
    source_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    language: Mapped[str | None] = mapped_column(String(16), nullable=True)
    applied_by_user_id: Mapped[UUID | None] = mapped_column(
        Uuid(),
        ForeignKey(
            "users.id",
            name="fk_bpfa_applied_by_user",
            ondelete="RESTRICT",
        ),
        nullable=True,
    )


class BotanicalProfileFieldAttribution(Base):
    """Current active attribution pointer per profile text field (at most one per profile+field)."""

    __tablename__ = "botanical_profile_field_attributions"
    __table_args__ = (
        CheckConstraint(_FIELD_CHECK_SQL, name="ck_bpfa_attr_field"),
        Index("ix_bpfa_attr_application_id", "application_id"),
    )

    botanical_identity_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "botanical_profiles.botanical_identity_id",
            name="fk_bpfa_attr_profile",
            ondelete="CASCADE",
        ),
        primary_key=True,
    )
    field: Mapped[str] = mapped_column(String(32), primary_key=True)
    application_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "botanical_profile_field_applications.id",
            name="fk_bpfa_attr_application",
            ondelete="RESTRICT",
        ),
        nullable=False,
    )
    modified: Mapped[bool] = mapped_column(
        Boolean(), nullable=False, default=False, server_default=false()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
