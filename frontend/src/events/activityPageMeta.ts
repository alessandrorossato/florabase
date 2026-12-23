import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";

const t = getT(eventsCatalog);

export const activityPageTitles = {
  Journal: t("activityPageHeader.journal"),
  Schedule: t("activityPageHeader.schedule"),
} as const;

export const activityEyebrow = t("activityPageHeader.activity");
