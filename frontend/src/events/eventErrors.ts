import { extractApiConflictDetail } from "../components/deleteRefusal";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";

const t = getT(eventsCatalog);

export function eventDeleteErrorMessage(error: unknown): string {
  const conflict = extractApiConflictDetail(error);
  if (!conflict) return t("eventJournal.florabaseCouldNotDeleteThis");
  if (conflict.code === "harvest_event_owned")
    return t("eventJournal.thisEntryCannotBeDeletedHarvest");
  if (conflict.code === "operation_event_requires_undo")
    return t("eventJournal.thisEntryCannotBeDeletedOperation");
  if (conflict.code === "event_retained_by_schedule")
    return t("eventJournal.thisEntryCannotBeDeletedSchedule");
  if (conflict.code === "event_has_photos")
    return (
      conflict.message ?? t("eventJournal.thisEntryCannotBeDeletedPhotos")
    );
  return conflict.message ?? t("eventJournal.thisEntryCannotBeDeleted");
}
