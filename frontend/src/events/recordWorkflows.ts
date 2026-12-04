import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";

const t = getT(eventsCatalog);
// Add a delivered canonical route here when another recording workflow is ready.
// Target-dependent workflows reuse their own detail route, never a small copy of their form.
export const recordWorkflows = [
  {
    label: t("recordWorkflows.recordHarvest"),
    href: "#/harvests?action=create",
  },
  { label: t("recordWorkflows.recordSowing"), href: "#/sowings?action=create" },
  { label: t("recordWorkflows.takeOrAddCuttings"), href: "#/cuttings/new" },
  { label: t("recordWorkflows.movePlantsGroups"), href: "#/plants" },
  { label: t("recordWorkflows.completeScheduledWork"), href: "#/schedule" },
] as const;
