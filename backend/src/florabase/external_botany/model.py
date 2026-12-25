from datetime import UTC, datetime
from uuid import UUID, uuid7

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


class ExternalTaxonLink(Base):
    __tablename__ = "external_taxon_links"
    __table_args__ = (
        UniqueConstraint(
            "botanical_identity_id", "provider", name="uq_external_taxon_links_identity_provider"
        ),
        CheckConstraint(
            "provider = lower(provider) AND char_length(provider) BETWEEN 1 AND 32",
            name="ck_external_taxon_links_provider",
        ),
        CheckConstraint(
            "char_length(external_id) BETWEEN 1 AND 255", name="ck_external_taxon_links_external_id"
        ),
        Index("ix_external_taxon_links_identity", "botanical_identity_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    botanical_identity_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "botanical_identities.id", name="fk_external_taxon_links_identity", ondelete="CASCADE"
        ),
        nullable=False,
    )
    # The identity's name when the link was confirmed: after a rename the link needs another look.
    identity_scientific_name: Mapped[str] = mapped_column(String(255), nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    external_id: Mapped[str] = mapped_column(String(255), nullable=False)
    scientific_name: Mapped[str] = mapped_column(String(500), nullable=False)
    canonical_name: Mapped[str | None] = mapped_column(String(500))
    authorship: Mapped[str | None] = mapped_column(String(255))
    rank: Mapped[str | None] = mapped_column(String(64))
    taxonomic_status: Mapped[str | None] = mapped_column(String(64))
    accepted_external_id: Mapped[str | None] = mapped_column(String(255))
    accepted_name: Mapped[str | None] = mapped_column(String(500))
    kingdom: Mapped[str | None] = mapped_column(String(255))
    phylum: Mapped[str | None] = mapped_column(String(255))
    class_name: Mapped[str | None] = mapped_column(String(255))
    order_name: Mapped[str | None] = mapped_column(String(255))
    family: Mapped[str | None] = mapped_column(String(255))
    genus: Mapped[str | None] = mapped_column(String(255))
    linked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
    last_refreshed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_refresh_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    refresh_error: Mapped[str | None] = mapped_column(Text())


class ExternalProviderCache(Base):
    __tablename__ = "external_provider_cache"
    __table_args__ = (
        CheckConstraint(
            "provider = lower(provider) AND char_length(provider) BETWEEN 1 AND 32",
            name="ck_external_provider_cache_provider",
        ),
        CheckConstraint(
            "char_length(resource_key) BETWEEN 1 AND 255",
            name="ck_external_provider_cache_resource_key",
        ),
    )

    provider: Mapped[str] = mapped_column(String(32), primary_key=True)
    resource_key: Mapped[str] = mapped_column(String(255), primary_key=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    payload: Mapped[dict[str, object]] = mapped_column(JSONB(), nullable=False)


class OccurrenceDensityGrid(Base):
    __tablename__ = "occurrence_density_grids"
    __table_args__ = (
        UniqueConstraint(
            "provider",
            "external_taxon_id",
            name="uq_occurrence_density_grids_provider_taxon",
        ),
        CheckConstraint(
            "provider = lower(provider) AND char_length(provider) BETWEEN 1 AND 32",
            name="ck_occurrence_density_grids_provider",
        ),
        CheckConstraint(
            "char_length(external_taxon_id) BETWEEN 1 AND 255",
            name="ck_occurrence_density_grids_external_taxon_id",
        ),
        CheckConstraint(
            "total_matching_records >= 0",
            name="ck_occurrence_density_grids_total_records",
        ),
        CheckConstraint(
            "eligible_mapped_records >= 0",
            name="ck_occurrence_density_grids_eligible_records",
        ),
        CheckConstraint(
            "projection = 'EPSG:3857'",
            name="ck_occurrence_density_grids_projection",
        ),
        CheckConstraint(
            "grid_resolution IN (256, 512, 1024)",
            name="ck_occurrence_density_grids_resolution",
        ),
        CheckConstraint(
            "cell_count BETWEEN 0 AND 30000",
            name="ck_occurrence_density_grids_cell_count",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    external_taxon_id: Mapped[str] = mapped_column(String(255), nullable=False)
    checklist_key: Mapped[str] = mapped_column(String(64), nullable=False)
    taxon_scientific_name: Mapped[str] = mapped_column(String(500), nullable=False)
    total_matching_records: Mapped[int] = mapped_column(Integer(), nullable=False)
    eligible_mapped_records: Mapped[int] = mapped_column(Integer(), nullable=False)
    projection: Mapped[str] = mapped_column(String(32), nullable=False)
    grid_resolution: Mapped[int] = mapped_column(Integer(), nullable=False)
    cell_count: Mapped[int] = mapped_column(Integer(), nullable=False)
    bucket_thresholds: Mapped[list[int]] = mapped_column(JSONB(), nullable=False)
    bounds: Mapped[list[float] | None] = mapped_column(JSONB(), nullable=True)
    cells: Mapped[dict[str, list[int]]] = mapped_column(JSONB(), nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_refresh_attempt_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    refresh_error: Mapped[str | None] = mapped_column(Text(), nullable=True)
