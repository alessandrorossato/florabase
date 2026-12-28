import { Icon } from "./Icon";
import { ActionButton, IconButton } from "./Action";
import { useId, useState, type ReactNode } from "react";
import { DirectorySearch } from "./ReferenceUI";
import { BottomSheet } from "./BottomSheet";
import { TaskDialog } from "./TaskDialog";
import { useLookOnly } from "./lookOnly";
import { usePhoneWidth } from "./usePhoneWidth";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

export interface ActiveDirectoryFilter {
  label: string;
  value: string;
  onRemove: () => void;
}

/** Existing directory state stays with the page; this owns only the filter surface. */
export function DirectoryTools({
  name,
  leading,
  search,
  presentation,
  sort,
  savedViews,
  actions,
  offlineActions,
  filters,
  onReset,
  activeFilters = [],
  context,
  surfaces,
  stableFilterSummary = false,
}: {
  name: string;
  /** Optional leading control at the start of the toolbar row (e.g. Agenda/Month or Diary/Everything). */
  leading?: ReactNode;
  search?: ReactNode;
  presentation?: ReactNode;
  sort?: ReactNode;
  /** The row of saved views (`SavedViews`), above the results on every width. */
  savedViews?: ReactNode;
  actions?: ReactNode;
  /** What can also be done without the server; `actions` are left out then. */
  offlineActions?: ReactNode;
  filters?: ReactNode;
  onReset?: () => void;
  activeFilters?: ActiveDirectoryFilter[];
  context?: ReactNode;
  /** Record-type switch (Cuttings, Harvests): always directly under the toolbar. */
  surfaces?: ReactNode;
  stableFilterSummary?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // MOBILE-UX-001: on a phone the toolbar is one row (search and Filter & sort); view, sort
  // and filters move into a bottom sheet.
  const lookOnly = useLookOnly();
  const phone = usePhoneWidth();
  const phoneSheet = phone && [presentation, sort, filters].some(Boolean);
  const filterCount = activeFilters.length
    ? ` (${String(activeFilters.length)})`
    : "";
  return (
    <>
      <div
        className={`directory-tools${phoneSheet ? " directory-tools--phone" : ""}`}
        role="group"
        aria-label={t("directoryTools.toolbar", { name })}
      >
        {leading}
        {search}
        {phoneSheet && (
          <ActionButton
            icon="filter"
            type="button"
            className="button--secondary directory-tools__phone-filter"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => {
              setOpen(true);
            }}
          >
            {t("directoryTools.filterAndSort", { value: filterCount })}
          </ActionButton>
        )}
        {!phoneSheet && presentation}
        {!phoneSheet && sort}
        {filters && !phoneSheet && (
          <ActionButton
            icon="filter"
            type="button"
            className="button--secondary"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => {
              setOpen(true);
            }}
          >
            {t("directoryTools.filters", { value: filterCount })}
          </ActionButton>
        )}
        {lookOnly ? offlineActions : actions}
      </div>
      {surfaces}
      {savedViews}
      {context && <div className="directory-context">{context}</div>}
      {(activeFilters.length > 0 || stableFilterSummary) && (
        <div
          className="directory-filter-summary"
          role={activeFilters.length ? "group" : undefined}
          aria-label={
            activeFilters.length ? t("directoryTools.activeFilters") : undefined
          }
          aria-hidden={activeFilters.length ? undefined : true}
        >
          {activeFilters.map((filter) => (
            <button
              type="button"
              className="button--quiet control-action"
              key={filter.label}
              aria-label={t("directoryTools.removeFilter", {
                lowerCase: filter.label.toLowerCase(),
              })}
              onClick={filter.onRemove}
            >
              <span>
                {filter.label}: {filter.value}
              </span>
              <Icon name="close" />
            </button>
          ))}
        </div>
      )}
      {open && phoneSheet && (
        <BottomSheet
          id={id}
          title={t("directoryTools.filterAndSortPlain")}
          className="directory-filter-sheet"
          onClose={() => {
            setOpen(false);
          }}
          footer={
            <>
              {activeFilters.length > 0 && onReset && (
                <button
                  type="button"
                  className="button--secondary"
                  onClick={onReset}
                >
                  {t("directoryTools.resetFilters")}
                </button>
              )}
              <button
                className="button--primary"
                type="button"
                onClick={() => {
                  setOpen(false);
                }}
              >
                {t("directoryTools.done")}
              </button>
            </>
          }
        >
          <div className="directory-filter-fields">
            {presentation}
            {sort}
            {filters}
          </div>
          <p className="field-help">
            {t("directoryTools.filtersApplyAsYouChoose")}
          </p>
        </BottomSheet>
      )}
      {open && !phoneSheet && (
        <TaskDialog
          id={id}
          title={t("directoryTools.nameFilters", { name })}
          className="directory-filter-drawer"
          dismissOnBackdrop
          onClose={() => {
            setOpen(false);
          }}
        >
          <div className="section-heading">
            <h3>{t("directoryTools.filtersPlain")}</h3>
            <IconButton
              icon="close"
              label={t("directoryTools.close")}
              tooltip={t("directoryTools.closeFilters", { name })}
              visibleLabel={t("directoryTools.close")}
              className="button--quiet"
              onClick={() => {
                setOpen(false);
              }}
            />
          </div>
          <div className="directory-filter-fields">{filters}</div>
          <p className="field-help">
            {t("directoryTools.filtersApplyAsYouChoose")}
          </p>
          <div className="actions">
            {activeFilters.length > 0 && onReset && (
              <button
                type="button"
                className="button--secondary"
                onClick={onReset}
              >
                {t("directoryTools.resetFilters")}
              </button>
            )}
            <ActionButton
              variant="secondary"
              type="button"
              onClick={() => {
                setOpen(false);
              }}
            >
              {t("directoryTools.done")}
            </ActionButton>
          </div>
        </TaskDialog>
      )}
    </>
  );
}

export function DirectoryFilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value as T);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// Re-export the established search grammar for directory consumers.
export { DirectorySearch };
