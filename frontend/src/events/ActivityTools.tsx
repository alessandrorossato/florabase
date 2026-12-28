import { useId, type ReactNode } from "react";
import {
  DirectoryTools,
  DirectorySearch,
  type ActiveDirectoryFilter,
} from "../components/DirectoryTools";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
import { activityPageTitles } from "./activityPageMeta";

const t = getT(eventsCatalog);

/** Shared DirectoryTools composition for Activity screens (Journal, Schedule). */
export function ActivityTools({
  name,
  leading,
  query,
  onSearch,
  resetFilters,
  savedViews,
  primaryAction,
  activeFilters,
  children,
}: {
  name: "Journal" | "Schedule";
  leading?: ReactNode;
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
      leading={leading}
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
