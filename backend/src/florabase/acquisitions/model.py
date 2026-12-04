"""One acquisition groups the materials received together (ACQUISITION-001, ADR 0014).

Supplier, order, place, site and origin stay on each material (model A). The acquisition adds
only what was missing: an accession number, the ITF2 provenance type and wild-collection data.
"""

from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID, uuid7

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


class ProvenanceType(StrEnum):
    """International Transfer Format for Botanic Garden Plant Records (ITF2) provenance type."""

    WILD = "W"
    PROPAGATED_FROM_WILD = "Z"
    GARDEN = "G"
    UNKNOWN = "U"


ACCESSION_MAX = 64
COLLECTOR_MAX = 200
COLLECTOR_NUMBER_MAX = 64
PERMIT_MAX = 255
NOTES_MAX = 20000


def single_line_check(column: str, length: int) -> str:
    return (
        f"{column} IS NULL OR (char_length({column}) BETWEEN 1 AND {length} "
        f"AND {column} = regexp_replace(btrim({column}), '[[:space:]]+', ' ', 'g') "
        f"AND {column} !~ '[[:cntrl:]]')"
    )


NOTES_CHECK = (
    f"notes IS NULL OR (char_length(notes) BETWEEN 1 AND {NOTES_MAX} AND notes = btrim(notes) "
    "AND regexp_replace(notes, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')"
)

RECEIVED_ON_CHECK = (
    "(received_on_precision IS NULL AND received_on_year IS NULL "
    "AND received_on_month IS NULL AND received_on_day IS NULL) OR ("
    "received_on_year BETWEEN 1 AND 9999 AND ("
    "(received_on_precision = 'year' AND received_on_month IS NULL "
    "AND received_on_day IS NULL) OR "
    "(received_on_precision = 'month' AND received_on_month BETWEEN 1 AND 12 "
    "AND received_on_day IS NULL) OR "
    "(received_on_precision = 'day' AND received_on_month BETWEEN 1 AND 12 "
    "AND received_on_day BETWEEN 1 AND 31 "
    "AND make_date(received_on_year, received_on_month, received_on_day) "
    "IS NOT NULL))) IS TRUE"
)

# The template is literal text with exactly one {seq} or {seq:0N} and at most one {year}.
TEMPLATE_PATTERN = r"^[^{}]*(\{year\}[^{}]*)?\{seq(\u003a0[1-9])?\}[^{}]*(\{year\}[^{}]*)?$"
TEMPLATE_CHECK = (
    "accession_template IS NULL OR ((char_length(accession_template) BETWEEN 1 AND 64 "
    "AND accession_template = regexp_replace(btrim(accession_template), '[[:space:]]+', ' ', 'g') "
    "AND accession_template !~ '[[:cntrl:]]') "
    f"AND accession_template ~ '{TEMPLATE_PATTERN}' "
    "AND accession_template !~ '\\{year\\}.*\\{year\\}')"
)


class Acquisition(Base):
    __tablename__ = "acquisitions"
    __table_args__ = (
        CheckConstraint(
            single_line_check("accession_number", ACCESSION_MAX),
            name="ck_acquisitions_accession_number",
        ),
        CheckConstraint(
            "provenance_type IN ('W', 'Z', 'G', 'U')", name="ck_acquisitions_provenance_type"
        ),
        CheckConstraint(RECEIVED_ON_CHECK, name="ck_acquisitions_received_on"),
        CheckConstraint(
            single_line_check("collector", COLLECTOR_MAX), name="ck_acquisitions_collector"
        ),
        CheckConstraint(
            single_line_check("collector_number", COLLECTOR_NUMBER_MAX),
            name="ck_acquisitions_collector_number",
        ),
        CheckConstraint(
            single_line_check("permit_reference", PERMIT_MAX),
            name="ck_acquisitions_permit_reference",
        ),
        CheckConstraint(NOTES_CHECK, name="ck_acquisitions_notes"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    accession_number: Mapped[str | None] = mapped_column(String(ACCESSION_MAX), nullable=True)
    provenance_type: Mapped[str] = mapped_column(
        String(1), nullable=False, default=ProvenanceType.UNKNOWN.value, server_default="U"
    )
    received_on_precision: Mapped[str | None] = mapped_column(String(8), nullable=True)
    received_on_year: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    received_on_month: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    received_on_day: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    collector: Mapped[str | None] = mapped_column(String(COLLECTOR_MAX), nullable=True)
    collector_number: Mapped[str | None] = mapped_column(
        String(COLLECTOR_NUMBER_MAX), nullable=True
    )
    permit_reference: Mapped[str | None] = mapped_column(String(PERMIT_MAX), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )
    created_by_user_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )


Index(
    "uq_acquisitions_accession_number",
    func.lower(Acquisition.accession_number),
    unique=True,
    postgresql_where=text("accession_number IS NOT NULL"),
)
Index("ix_acquisitions_collector", func.lower(Acquisition.collector))


class AccessionSequence(Base):
    """Per-year allocation counter for the accession template (scope_year 0 = no {year})."""

    __tablename__ = "accession_sequences"
    __table_args__ = (
        CheckConstraint("scope_year BETWEEN 0 AND 9999", name="ck_accession_sequences_year"),
        CheckConstraint("last_value > 0", name="ck_accession_sequences_last_value"),
    )

    scope_year: Mapped[int] = mapped_column(SmallInteger(), primary_key=True, autoincrement=False)
    last_value: Mapped[int] = mapped_column(Integer(), nullable=False)


def derived_record_check(table: str) -> str:
    """Records created from a parent show the ancestor's acquisition and hold none themselves."""
    parents = {
        "plants": (
            "originating_sowing_id, originating_propagation_attempt_id, originating_plant_group_id"
        ),
        "plant_groups": "originating_sowing_id, originating_propagation_attempt_id",
        "seed_lots": "producer_plant_id, producer_plant_group_id",
        "vegetative_lots": "mother_plant_id, mother_plant_group_id",
    }[table]
    return f"acquisition_id IS NULL OR num_nonnulls({parents}) = 0"
