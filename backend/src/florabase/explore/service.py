"""Bounded local projection; never imports or calls a botanical provider."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import Row, Select, case, func, literal, or_, select, union_all
from sqlalchemy.orm import Session
from sqlalchemy.sql.selectable import Subquery

from florabase.botanical_identities.model import (
    BotanicalIdentity,
    BotanicalIdentityCommonName,
)
from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.cuttings.model import PropagationAttempt, VegetativeLot
from florabase.explore.schemas import (
    CollectionIdentity,
    CollectionRecordCategory,
    RepresentationScope,
    RepresentedIdentity,
    RepresentedIdentityPage,
)
from florabase.external_botany.model import ExternalTaxonLink
from florabase.harvests.inventory_model import HarvestMaterialInventory
from florabase.harvests.model import Harvest
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import Sowing


def collection_records() -> Subquery:
    return union_all(
        *[
            select(
                model.botanical_identity_id.label("identity_id"),
                literal(category).label("category"),
                case((model.lifecycle == "active", 1), else_=0).label("current"),
                case((model.lifecycle == "active", 1 if living else 0), else_=0).label("living"),
            )
            for model, living, category in (
                (SeedLot, False, "seed_lot"),
                (Plant, True, "plant"),
                (PlantGroup, True, "plant_group"),
            )
        ],
        select(
            VegetativeLot.botanical_identity_id,
            literal("vegetative_lot"),
            case((VegetativeLot.lifecycle == "active", 1), else_=0),
            literal(0),
        ).where(VegetativeLot.lifecycle != "reversed"),
        select(
            VegetativeLot.botanical_identity_id,
            literal("propagation_attempt"),
            case((PropagationAttempt.lifecycle == "active", 1), else_=0),
            literal(0),
        )
        .join(VegetativeLot, VegetativeLot.id == PropagationAttempt.vegetative_lot_id)
        .where(PropagationAttempt.lifecycle != "reversed"),
        select(
            SeedLot.botanical_identity_id,
            literal("sowing"),
            case((Sowing.lifecycle == "active", 1), else_=0),
            literal(0),
        ).join(SeedLot, SeedLot.id == Sowing.seed_lot_id),
        select(
            func.coalesce(Plant.botanical_identity_id, PlantGroup.botanical_identity_id),
            literal("stored_material"),
            case((HarvestMaterialInventory.state == "active", 1), else_=0),
            literal(0),
        )
        .select_from(HarvestMaterialInventory)
        .join(Harvest, Harvest.id == HarvestMaterialInventory.harvest_id)
        .outerjoin(Plant, Plant.id == Harvest.plant_id)
        .outerjoin(PlantGroup, PlantGroup.id == Harvest.plant_group_id),
    ).subquery()


def projection() -> Select[tuple[BotanicalIdentity, int, int, int, str | None, str | None, int]]:
    records = collection_records()
    counts = (
        select(
            records.c.identity_id,
            func.count().label("retained"),
            func.sum(records.c.current).label("current"),
            func.sum(records.c.living).label("living"),
        )
        .group_by(records.c.identity_id)
        .subquery()
    )
    links = (
        select(
            ExternalTaxonLink.botanical_identity_id.label("identity_id"),
            func.max(
                case((ExternalTaxonLink.provider == "gbif", ExternalTaxonLink.external_id))
            ).label("gbif_id"),
            func.max(
                case(
                    (
                        ExternalTaxonLink.provider == "gbif",
                        ExternalTaxonLink.identity_scientific_name,
                    )
                )
            ).label("gbif_name"),
            func.max(
                case((ExternalTaxonLink.provider == "gbif", ExternalTaxonLink.canonical_name))
            ).label("gbif_canonical_name"),
            func.count().label("links"),
        )
        .group_by(ExternalTaxonLink.botanical_identity_id)
        .subquery()
    )
    return (
        select(
            BotanicalIdentity,
            counts.c.retained,
            counts.c.current,
            counts.c.living,
            # Only a link that is still right, like ``link_outdated``: a former name's needs review.
            case(
                (
                    func.lower(BotanicalIdentity.scientific_name).in_(
                        [func.lower(links.c.gbif_name), func.lower(links.c.gbif_canonical_name)]
                    ),
                    links.c.gbif_id,
                )
            ).label("gbif_id"),
            links.c.gbif_name,
            func.coalesce(links.c.links, 0),
        )
        .join(counts, counts.c.identity_id == BotanicalIdentity.id)
        .outerjoin(links, links.c.identity_id == BotanicalIdentity.id)
        .where(BotanicalIdentity.merged_into_id.is_(None))
    )


def _matches(scope: RepresentationScope, current: int, living: int) -> bool:
    return (
        scope == "all"
        or (scope == "living" and living > 0)
        or (scope == "current" and current > 0)
        or (scope == "historical" and current == 0)
    )


def response(
    row: Row[tuple[BotanicalIdentity, int, int, int, str | None, str | None, int]],
    scope: RepresentationScope,
) -> RepresentedIdentity:
    identity, retained, current, living, gbif_id, gbif_name, links = row
    return RepresentedIdentity(
        **collection_response(identity, retained, current, living, scope).model_dump(),
        occurrence_eligibility="available"
        if gbif_id is not None
        else "needs_review"
        if gbif_name is not None
        else "incompatible"
        if links
        else "not_linked",
        external_taxon_id=gbif_id,
    )


def collection_response(
    identity: BotanicalIdentity,
    retained: int,
    current: int,
    living: int,
    scope: RepresentationScope,
) -> CollectionIdentity:
    label = format_identity_display_label(
        identity.scientific_name, identity.cultivar_name, identity.cultivar_group
    )
    return CollectionIdentity(
        id=identity.id,
        display_label=label,
        scientific_name=identity.scientific_name,
        cultivar_name=identity.cultivar_name,
        common_name=identity.common_name,
        representation="living" if living else "current" if current else "historical",
        retained_records=retained,
        current_records=current,
        living_records=living,
        matches_scope=_matches(scope, current, living),
    )


def filtered_projection(
    scope: RepresentationScope = "all",
    q: str = "",
    record: Sequence[CollectionRecordCategory] = (),
) -> Select[tuple[BotanicalIdentity, int, int, int, str | None, str | None, int]]:
    statement = projection()
    columns = statement.selected_columns
    if scope == "living":
        statement = statement.where(columns["living"] > 0)
    elif scope == "current":
        statement = statement.where(columns["current"] > 0)
    elif scope == "historical":
        statement = statement.where(columns["current"] == 0)
    if record:
        records = collection_records()
        qualifying = select(records.c.identity_id).where(
            records.c.identity_id == BotanicalIdentity.id,
            records.c.category.in_(record),
        )
        if scope == "current":
            qualifying = qualifying.where(records.c.current > 0)
        elif scope == "living":
            qualifying = qualifying.where(records.c.living > 0)
        statement = statement.where(qualifying.exists())
    if q.strip():
        needle = q.strip()
        label = func.concat(
            BotanicalIdentity.scientific_name, " \u2018", BotanicalIdentity.cultivar_name, "\u2019"
        )
        statement = statement.where(
            or_(
                *[
                    field.icontains(needle, autoescape=True)
                    for field in (
                        BotanicalIdentity.scientific_name,
                        BotanicalIdentity.cultivar_name,
                        BotanicalIdentity.common_name,
                        BotanicalIdentity.trade_name,
                        BotanicalIdentity.cultivar_group,
                        label,
                    )
                ],
                select(BotanicalIdentityCommonName.id)
                .where(
                    BotanicalIdentityCommonName.botanical_identity_id == BotanicalIdentity.id,
                    BotanicalIdentityCommonName.name.icontains(needle, autoescape=True),
                )
                .exists(),
            )
        )
    return statement


def list_identities(
    database: Session,
    *,
    q: str = "",
    scope: RepresentationScope = "all",
    offset: int = 0,
    limit: int = 50,
) -> RepresentedIdentityPage:
    statement = filtered_projection(scope, q)
    filtered = statement.subquery()
    total, ready = database.execute(
        select(func.count(), func.count(filtered.c.gbif_id)).select_from(filtered)
    ).one()
    rows = database.execute(
        statement.order_by(
            func.lower(BotanicalIdentity.scientific_name),
            func.lower(BotanicalIdentity.cultivar_name).nulls_first(),
            BotanicalIdentity.id,
        )
        .offset(offset)
        .limit(limit)
    ).all()
    return RepresentedIdentityPage(
        items=[response(row, scope) for row in rows],
        total=total,
        occurrence_ready=ready,
        offset=offset,
        limit=limit,
    )


def get_identity(
    database: Session, identity_id: UUID, scope: RepresentationScope
) -> RepresentedIdentity | None:
    row = database.execute(projection().where(BotanicalIdentity.id == identity_id)).one_or_none()
    return response(row, scope) if row else None
