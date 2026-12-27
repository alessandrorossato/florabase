from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.application_settings.model import ApplicationSettings
from florabase.application_settings.schemas import ApplicationSettingsValue
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.db.session import get_database_session

router = APIRouter(prefix="/application-settings", tags=["application-settings"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]


@router.get("", response_model=ApplicationSettingsValue, operation_id="getApplicationSettings")
def read(actor: Reader, database: Database) -> ApplicationSettingsValue:
    row = database.get(ApplicationSettings, 1)
    return ApplicationSettingsValue.model_validate(
        {
            "public_qr_base_url": row.public_qr_base_url if row else None,
            "default_label_preset": row.default_label_preset if row else "medium",
            "media_save_local_copy_default": (row.media_save_local_copy_default if row else True),
            "media_default_attribution": row.media_default_attribution if row else None,
            "media_default_licence_label": row.media_default_licence_label if row else None,
            "media_default_licence_url": row.media_default_licence_url if row else None,
            "accession_template": row.accession_template if row else None,
            "default_currency": row.default_currency if row else None,
            "schedule_done_records_journal": (row.schedule_done_records_journal if row else True),
            "growing_season_months": (
                list(row.growing_season_months) if row else [3, 4, 5, 6, 7, 8, 9, 10]
            ),
        }
    )


@router.put("", response_model=ApplicationSettingsValue, operation_id="saveApplicationSettings")
def save(
    payload: ApplicationSettingsValue, actor: Writer, database: Database
) -> ApplicationSettingsValue:
    require_owner(actor)
    # Atomic singleton upsert handles concurrent first saves. The session dependency commits.
    values = payload.model_dump()
    updates = dict(values)
    if "accession_template" not in payload.model_fields_set:
        # A client that predates the accession template keeps the saved one.
        del updates["accession_template"]
    if "default_currency" not in payload.model_fields_set:
        del updates["default_currency"]
    if "schedule_done_records_journal" not in payload.model_fields_set:
        del updates["schedule_done_records_journal"]
    if "growing_season_months" not in payload.model_fields_set:
        del updates["growing_season_months"]
    database.execute(
        insert(ApplicationSettings)
        .values(id=1, **values)
        .on_conflict_do_update(index_elements=[ApplicationSettings.id], set_=updates)
    )
    return read(actor, database)
