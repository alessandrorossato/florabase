from logging.config import fileConfig

from alembic.runtime.migration import MigrationContext
from sqlalchemy import Connection, engine_from_config, pool, text

from alembic import context
from florabase.acquisitions.model import AccessionSequence, Acquisition
from florabase.application_settings.model import ApplicationSettings
from florabase.attachments.model import Attachment
from florabase.auth.model import AuthSession, LoginThrottle, PersonalAccessToken, User
from florabase.botanical_identities.model import (
    BotanicalIdentity,
    BotanicalIdentityCommonName,
    BotanicalIdentityName,
    BotanicalIdentityReconciliation,
)
from florabase.botanical_profiles.model import (
    BotanicalProfile,
    BotanicalProfileFieldApplication,
    BotanicalProfileFieldAttribution,
    BotanicalProfileNativeRange,
)
from florabase.collection_photos.model import (
    BotanicalIdentityCoverImage,
    CollectionPrimaryPhoto,
    ExternalImageReference,
    LocalCollectionPhoto,
    MediaAsset,
    RecordMediaLink,
)
from florabase.core.config import get_settings
from florabase.crosses.model import Cross, ExternalParent
from florabase.cuttings.model import PropagationAttempt, RootingObservation, VegetativeLot
from florabase.db.base import Base, include_alembic_object
from florabase.db.session import database_connect_args
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.events.model import Event, MeasurementCorrection
from florabase.external_botany.model import (
    ExternalProviderCache,
    ExternalTaxonLink,
    OccurrenceDensityGrid,
)
from florabase.field_captures.model import FieldCaptureDraft, FieldCaptureIdempotency
from florabase.geographic_places.model import GeographicPlace
from florabase.harvests.conversion_model import HarvestSeedLotConversion
from florabase.harvests.inventory_model import HarvestMaterialDisposition, HarvestMaterialInventory
from florabase.harvests.model import Harvest, HarvestItem
from florabase.identifications.model import Identification
from florabase.locations.model import Location
from florabase.moves.model import MaterialMovement
from florabase.native_range_enrichment.model import (
    NativeRangeApplication,
    NativeRangeProposal,
    NativeRangeRevision,
    WcvpLink,
)
from florabase.offline_actions.model import OfflineAction
from florabase.orders.model import Order
from florabase.plants.model import Plant, PlantGroup
from florabase.provenance_sites.model import ProvenanceSite
from florabase.reversals.model import OperationReceipt
from florabase.saved_views.model import SavedView
from florabase.schedule.model import ScheduledActivity, ScheduleRoutine
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import GerminationObservation, Sowing
from florabase.species_articles.model import (
    IdentityArticle,
    IdentityNotes,
    SpeciesArticle,
    TaxonArticle,
    TaxonSummary,
)
from florabase.suppliers.model import Supplier
from florabase.taxonomy.model import WfoLink

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

config.set_main_option("sqlalchemy.url", get_settings().database_url)
target_metadata = Base.metadata

# Preserve the named CHECK detection enabled by default in Alembic 1.19.1.
# Florabase declares explicit names for all model CHECK constraints.
autogenerate_plugins = ["alembic.autogenerate.*", "alembic.ext.checkconstraint_byname"]

# Importing the mapping registers it with the shared metadata used by Alembic.
assert all(
    model.__table__.metadata is target_metadata
    for model in (
        BotanicalIdentity,
        BotanicalIdentityCommonName,
        BotanicalIdentityName,
        BotanicalIdentityReconciliation,
    )
)
assert ApplicationSettings.__table__.metadata is target_metadata
assert Attachment.__table__.metadata is target_metadata
assert MediaAsset.__table__.metadata is target_metadata
assert RecordMediaLink.__table__.metadata is target_metadata
assert LocalCollectionPhoto.__table__.metadata is target_metadata
assert ExternalImageReference.__table__.metadata is target_metadata
assert CollectionPrimaryPhoto.__table__.metadata is target_metadata
assert BotanicalIdentityCoverImage.__table__.metadata is target_metadata
assert BotanicalProfile.__table__.metadata is target_metadata
assert BotanicalProfileNativeRange.__table__.metadata is target_metadata
assert BotanicalProfileFieldApplication.__table__.metadata is target_metadata
assert BotanicalProfileFieldAttribution.__table__.metadata is target_metadata
assert all(
    model.__table__.metadata is target_metadata
    for model in (WcvpLink, NativeRangeRevision, NativeRangeProposal, NativeRangeApplication)
)
assert WfoLink.__table__.metadata is target_metadata
assert all(
    model.__table__.metadata is target_metadata
    for model in (SpeciesArticle, IdentityArticle, TaxonSummary, TaxonArticle, IdentityNotes)
)
assert EnrichmentSourceState.__table__.metadata is target_metadata
assert MaterialMovement.__table__.metadata is target_metadata
assert Acquisition.__table__.metadata is target_metadata
assert AccessionSequence.__table__.metadata is target_metadata
assert FieldCaptureIdempotency.__table__.metadata is target_metadata
assert FieldCaptureDraft.__table__.metadata is target_metadata
assert OfflineAction.__table__.metadata is target_metadata
assert Cross.__table__.metadata is target_metadata
assert ExternalParent.__table__.metadata is target_metadata
assert ExternalTaxonLink.__table__.metadata is target_metadata
assert ExternalProviderCache.__table__.metadata is target_metadata
assert OccurrenceDensityGrid.__table__.metadata is target_metadata
assert Order.__table__.metadata is target_metadata
assert Supplier.__table__.metadata is target_metadata
assert Location.__table__.metadata is target_metadata
assert GeographicPlace.__table__.metadata is target_metadata
assert ProvenanceSite.__table__.metadata is target_metadata
assert all(
    model.__table__.metadata is target_metadata
    for model in (VegetativeLot, PropagationAttempt, RootingObservation)
)
assert SeedLot.__table__.metadata is target_metadata
assert Sowing.__table__.metadata is target_metadata
assert GerminationObservation.__table__.metadata is target_metadata
assert Plant.__table__.metadata is target_metadata
assert PlantGroup.__table__.metadata is target_metadata
assert Identification.__table__.metadata is target_metadata
assert Event.__table__.metadata is target_metadata
assert MeasurementCorrection.__table__.metadata is target_metadata
assert OperationReceipt.__table__.metadata is target_metadata
assert HarvestSeedLotConversion.__table__.metadata is target_metadata
assert ScheduleRoutine.__table__.metadata is target_metadata
assert ScheduledActivity.__table__.metadata is target_metadata
assert SavedView.__table__.metadata is target_metadata
assert Harvest.__table__.metadata is target_metadata
assert HarvestItem.__table__.metadata is target_metadata
assert HarvestMaterialInventory.__table__.metadata is target_metadata
assert HarvestMaterialDisposition.__table__.metadata is target_metadata
assert all(
    model.__table__.metadata is target_metadata
    for model in (User, AuthSession, LoginThrottle, PersonalAccessToken)
)


def run_migrations_offline() -> None:
    context.configure(
        url=config.get_main_option("sqlalchemy.url"),
        target_metadata=target_metadata,
        autogenerate_plugins=autogenerate_plugins,
        include_object=include_alembic_object,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def _settle_deferred_constraints(
    ctx: MigrationContext,
    step: object,
    heads: object,
    run_args: object,
) -> None:
    del step, heads, run_args
    if ctx.connection is not None:
        ctx.connection.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
        ctx.connection.execute(text("SET CONSTRAINTS ALL DEFERRED"))


def migrate_connection(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        autogenerate_plugins=autogenerate_plugins,
        on_version_apply=_settle_deferred_constraints,
        include_object=include_alembic_object,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connection = config.attributes.get("connection")
    if connection is not None:
        migrate_connection(connection)
        return
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
        connect_args=database_connect_args(get_settings().database_url),
    )
    with connectable.connect() as connection:
        migrate_connection(connection)


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
