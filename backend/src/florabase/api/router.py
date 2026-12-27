from fastapi import APIRouter

from florabase.acquisitions.api import router as acquisitions_router
from florabase.api.health import router as health_router
from florabase.api.stability import router as stability_router
from florabase.api.system import router as system_router
from florabase.application_settings.api import router as application_settings_router
from florabase.attachments.api import router as attachments_router
from florabase.auth.api import router as auth_router
from florabase.botanical_identities.api import router as botanical_identities_router
from florabase.botanical_profiles.api import router as botanical_profiles_router
from florabase.bulk.api import router as bulk_router
from florabase.bulk.care_api import router as bulk_care_router
from florabase.collection_photos.api import router as collection_photos_router
from florabase.collection_views.api import router as collection_views_router
from florabase.core.request_id import InternalErrorResponse
from florabase.crosses.api import external_router as external_parents_router
from florabase.crosses.api import pedigree_routers
from florabase.crosses.api import router as crosses_router
from florabase.cuttings.api import router as cuttings_router
from florabase.enrichment_sources.api import router as enrichment_sources_router
from florabase.entry.api import router as entry_router
from florabase.events.api import events_router, plant_groups_events_router, plants_events_router
from florabase.explore.api import router as explore_router
from florabase.external_botany.api import router as external_botany_router
from florabase.field_captures.api import router as field_captures_router
from florabase.geographic_places.api import router as geographic_places_router
from florabase.harvests.api import router as harvests_router
from florabase.harvests.conversion_api import router as harvest_conversion_router
from florabase.harvests.inventory_api import router as harvest_inventory_router
from florabase.history.api import router as history_router
from florabase.identifications.api import (
    plant_groups_identifications_router,
    plants_identifications_router,
    seed_lots_identifications_router,
    vegetative_lots_identifications_router,
)
from florabase.import_export.api import router as import_export_router
from florabase.lineage.api import router as lineage_router
from florabase.locations.api import router as locations_router
from florabase.media.api import router as media_router
from florabase.moves.api import history_routers as move_history_routers
from florabase.moves.api import router as moves_router
from florabase.native_range_enrichment.api import router as enrichment_router
from florabase.offline_actions.api import router as offline_actions_router
from florabase.offline_details.api import router as offline_details_router
from florabase.orders.api import router as orders_router
from florabase.plants.api import plant_groups_router, plants_router
from florabase.propagation.api import router as propagation_router
from florabase.provenance_sites.api import router as provenance_sites_router
from florabase.quick_add.api import router as quick_add_router
from florabase.reference_catalog.api import router as reference_catalog_router
from florabase.saved_views.api import router as saved_views_router
from florabase.schedule.api import router as schedule_router
from florabase.search.api import router as search_router
from florabase.seed_lots.api import router as seed_lots_router
from florabase.sourcing.api import router as sourcing_router
from florabase.sowings.api import router as sowings_router
from florabase.species_articles.api import router as species_articles_router
from florabase.species_articles.api import taxa_router
from florabase.suppliers.api import router as suppliers_router
from florabase.taxonomy.api import router as taxonomy_router
from florabase.town_search.api import router as town_search_router

api_router = APIRouter(
    prefix="/api/v1",
    responses={500: {"model": InternalErrorResponse}},
)
api_router.include_router(health_router)
api_router.include_router(stability_router)
api_router.include_router(system_router)
api_router.include_router(auth_router)
api_router.include_router(application_settings_router)
api_router.include_router(attachments_router)
api_router.include_router(collection_photos_router)
api_router.include_router(media_router)
api_router.include_router(harvests_router)
api_router.include_router(harvest_inventory_router)
api_router.include_router(harvest_conversion_router)
api_router.include_router(botanical_identities_router)
api_router.include_router(botanical_profiles_router)
api_router.include_router(species_articles_router)
api_router.include_router(enrichment_router)
api_router.include_router(enrichment_sources_router)
api_router.include_router(external_botany_router)
api_router.include_router(collection_views_router)
api_router.include_router(search_router)
api_router.include_router(suppliers_router)
api_router.include_router(locations_router)
api_router.include_router(geographic_places_router)
api_router.include_router(town_search_router)
api_router.include_router(import_export_router)
api_router.include_router(provenance_sites_router)
api_router.include_router(seed_lots_router)
api_router.include_router(sowings_router)
api_router.include_router(plants_router)
api_router.include_router(plant_groups_router)
api_router.include_router(plants_identifications_router)
api_router.include_router(plant_groups_identifications_router)
api_router.include_router(seed_lots_identifications_router)
api_router.include_router(vegetative_lots_identifications_router)
api_router.include_router(quick_add_router)
api_router.include_router(entry_router)
api_router.include_router(field_captures_router)
api_router.include_router(offline_actions_router)
api_router.include_router(offline_details_router)
api_router.include_router(plants_events_router)
api_router.include_router(plant_groups_events_router)
api_router.include_router(events_router)

api_router.include_router(propagation_router)
api_router.include_router(cuttings_router)

api_router.include_router(saved_views_router)

api_router.include_router(crosses_router)
api_router.include_router(acquisitions_router)
api_router.include_router(external_parents_router)
for _pedigree_router in pedigree_routers:
    api_router.include_router(_pedigree_router)
api_router.include_router(moves_router)
for _move_history_router in move_history_routers:
    api_router.include_router(_move_history_router)
api_router.include_router(bulk_router)
api_router.include_router(bulk_care_router)

api_router.include_router(history_router)

api_router.include_router(lineage_router)

api_router.include_router(orders_router)
api_router.include_router(sourcing_router)

api_router.include_router(explore_router)

api_router.include_router(taxonomy_router)
api_router.include_router(taxa_router)
api_router.include_router(reference_catalog_router)

api_router.include_router(schedule_router)
