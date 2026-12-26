import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from florabase import __version__
from florabase.api.router import api_router
from florabase.api.stability import install_stability_openapi
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.demo_readonly import (
    DEMO_STARTUP_WARNING,
    DemoReadOnlyMiddleware,
    verify_demo_marker,
)
from florabase.auth.http_safety import AuthSafetyMiddleware
from florabase.core.config import Environment, get_settings
from florabase.core.cors import NativeAppCorsMiddleware
from florabase.core.logging import configure_logging
from florabase.core.request_id import RequestIdMiddleware, UnhandledErrorMiddleware
from florabase.enrichment_sources.article_round import ArticleRound
from florabase.enrichment_sources.service import (
    default_background_session,
    schedule_unavailable_dataset_rerun,
    shutdown_online_worker,
)
from florabase.external_botany.legacy_cleanup import cleanup_legacy_tile_cache
from florabase.import_export.api import ImportApplyEnvelope
from florabase.native_range_enrichment.source import WcvpSource
from florabase.reference_setup.runner import ReferenceSetupCoordinator
from florabase.reference_setup.state import ReferenceIndexKey
from florabase.taxonomy.auto_refresh import run_auto_refresh
from florabase.taxonomy.source import WfoSource

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(application: FastAPI) -> AsyncIterator[None]:
    settings_provider = application.dependency_overrides.get(get_settings, get_settings)
    settings = settings_provider()
    configure_logging(settings)
    AttachmentStorage.from_settings(settings)
    cleanup_legacy_tile_cache(settings.attachment_storage_root)
    if settings.demo_readonly:
        verify_demo_marker(settings.attachment_storage_root)
        logger.warning(DEMO_STARTUP_WARNING)

    def on_reference_index_ready(index_key: ReferenceIndexKey) -> None:
        wfo_source = WfoSource.from_settings(settings)
        wcvp_source = WcvpSource.from_settings(settings, "16")
        if index_key == "wfo":
            run_auto_refresh(default_background_session, wfo_source, wcvp_source)
        schedule_unavailable_dataset_rerun(
            index_key,
            default_background_session,
            wfo_source,
            wcvp_source,
            settings=settings,
        )

    coordinator = ReferenceSetupCoordinator(
        settings,
        on_index_ready=None if settings.demo_readonly else on_reference_index_ready,
    )
    application.state.reference_setup = coordinator
    coordinator.start()
    article_round = ArticleRound(
        default_background_session,
        lambda: (WfoSource.from_settings(settings), WcvpSource.from_settings(settings, "16")),
    )
    if not settings.demo_readonly:
        article_round.start()
    try:
        yield
    finally:
        article_round.stop()
        shutdown_online_worker()
        await coordinator.stop()


def create_app() -> FastAPI:
    settings = get_settings()
    expose_docs = settings.environment is not Environment.PRODUCTION
    application = FastAPI(
        title="Florabase API",
        version=__version__,
        lifespan=lifespan,
        openapi_url="/openapi.json" if expose_docs else None,
        docs_url="/docs" if expose_docs else None,
        redoc_url="/redoc" if expose_docs else None,
    )
    application.add_middleware(AuthSafetyMiddleware)
    application.add_middleware(UnhandledErrorMiddleware)
    if settings.cors_origins:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Content-Type", "Idempotency-Key", "X-CSRF-Token", "X-Request-ID"],
            expose_headers=["Link", "X-Next-Cursor", "X-Request-ID", "X-Total-Count"],
        )
    application.add_middleware(NativeAppCorsMiddleware)
    if settings.demo_readonly:
        application.add_middleware(DemoReadOnlyMiddleware)
    application.add_middleware(RequestIdMiddleware)
    application.include_router(api_router)
    install_stability_openapi(
        application,
        extra_schemas={"ImportApplyEnvelope": ImportApplyEnvelope.model_json_schema()},
    )
    return application


app = create_app()
