import { useId, type ReactNode } from "react";
import {
  DirectoryTools,
  DirectorySearch,
  type ActiveDirectoryFilter,
} from "../components/DirectoryTools";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";

const t = getT(eventsCatalog);

export const activityPageTitles = {
  Journal: t("activityPageHeader.journal"),
  History: t("activityPageHeader.history"),
  Schedule: t("activityPageHeader.schedule"),
} as const;

export const activityEyebrow = t("activityPageHeader.activity");

/** Shared DirectoryTools composition for Activity screens (Journal, History, Schedule). */
export function ActivityTools({
  name,
  query,
  onSearch,
  resetFilters,
  savedViews,
  primaryAction,
  activeFilters,
  children,
}: {
  name: "Journal" | "History" | "Schedule";
  query: string;
  onSearch: (value: string) => void;
  resetFilters: () => void;
  savedViews?: ReactNode;
  primaryAction?: ReactNode;
  activeFilters: ActiveDirectoryFilter[];
  children: ReactNode;
}) {
  const id = useId();
  return (
    <DirectoryTools
      name={activityPageTitles[name]}
      search={
        <DirectorySearch
          id={`${id}-search`}
          label={t("activityPageHeader.search", { name })}
          placeholder={t("activityPageHeader.searchLowerCase", {
            lowerCase: name.toLowerCase(),
          })}
          value={query}
          onChange={onSearch}
          maxLength={200}
          hideLabel
        />
      }
      context={
        activeFilters.length > 0 && (
          <button
            type="button"
            className="button--quiet"
            onClick={resetFilters}
          >
            {t("activityPageHeader.clearFilters")}
          </button>
        )
      }
      filters={<div className="activity-filter-fields">{children}</div>}
      activeFilters={activeFilters}
      onReset={resetFilters}
      savedViews={savedViews}
      actions={primaryAction}
    />
  );
}
