import { extractApiConflictDetail } from "./deleteRefusal";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";

const t = getT(componentsCatalog);

/**
 * Central 409 conflict code mapper (UI-POLISH-008).
 * Maps known backend conflict codes to catalog strings instead of displaying
 * raw English server messages verbatim; falls back to the server message only
 * for unknown codes.
 */
export function mapConflictCodeToMessage(
  code: string | undefined,
  serverMessage: string | undefined,
  fallback: string,
): string {
  switch (code) {
    case "record_has_dependents":
      return t("conflict.recordHasDependents");
    case "location_in_use":
    case "location_has_children":
    case "location_has_records":
      return t("conflict.locationInUse");
    case "harvest_event_owned":
      return t("conflict.harvestEventOwned");
    case "operation_event_requires_undo":
      return t("conflict.operationEventRequiresUndo");
    case "event_retained_by_schedule":
      return t("conflict.eventRetainedBySchedule");
    case "event_has_photos":
      return t("conflict.eventHasPhotos");
    case "botanical_identity_referenced":
      return t("conflict.botanicalIdentityReferenced");
    case "botanical_identity_has_cover":
      return t("conflict.botanicalIdentityHasCover");
    case "botanical_identity_merged":
      return t("conflict.botanicalIdentityMerged");
    case "order_has_seed_lots":
    case "order_in_use":
      return t("conflict.orderHasSeedLots");
    case "supplier_in_use":
      return t("conflict.supplierInUse");
    case "saved_view_name_conflict":
      return t("conflict.savedViewNameConflict");
    default:
      return serverMessage ?? fallback;
  }
}

/** Extract and map a 409 conflict error to a localized user-facing message. */
export function conflictMessageForError(
  error: unknown,
  fallback: string,
): string | null {
  const conflict = extractApiConflictDetail(error);
  if (!conflict) return null;
  return mapConflictCodeToMessage(conflict.code, conflict.message, fallback);
}
