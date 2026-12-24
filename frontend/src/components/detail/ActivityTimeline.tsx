import { useCanWrite } from "../../auth/useCanWrite";
import { useMemo, useState, type ReactNode } from "react";
import { OverflowMenu } from "../ReferenceUI";
import { Icon } from "../Icon";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import "./detail-redesign.css";

const t = getT(componentsCatalog);

export type ActivityCategory =
  | "all"
  | "care"
  | "observations"
  | "phenology"
  | "cultivation"
  | "moves"
  | "status";

export interface ActivityRowAction {
  id: string;
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

export interface ActivityEntry {
  id: string;
  /** ISO date or YYYY-MM-DD used for descending sort & month grouping. */
  sortDate: string;
  /** Display date string (preserves partial-date precision). */
  dateLabel: string;
  category: Exclude<ActivityCategory, "all">;
  typeLabel: string;
  summary: ReactNode;
  link?: { label: string; href: string };
  actions?: ActivityRowAction[];
}

export interface PlannedActivityItem {
  id: string;
  dateLabel: string;
  title: string;
  href?: string;
}

const DEFAULT_PAGE_SIZE = 50;

function monthKey(sortDate: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(sortDate);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  try {
    return new Intl.DateTimeFormat("en", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(year, month, 1)));
  } catch {
    return `${match[1]}-${match[2]}`;
  }
}

/**
 * Unified Activity timeline (UI-POLISH-008):
 * - Planned strip on top ("Nothing planned · Plan activity" or upcoming tasks)
 * - Optional category filter chips (All / Care / Observations / Phenology / Cultivation / Moves / Status)
 * - Chronological list grouped by month (or flat compact list for Overview)
 * - Client-side paging: renders first 50 entries + "Show more"
 */
export function ActivityTimeline({
  entries,
  planned = [],
  onPlanActivity,
  planHref,
  onAddEntry,
  compact = false,
  compactLimit = 5,
  onViewAll,
  viewAllHref,
  showFilters = !compact,
  pageSize = DEFAULT_PAGE_SIZE,
  headingId,
  footerHint,
}: {
  entries: ActivityEntry[];
  planned?: PlannedActivityItem[];
  onPlanActivity?: () => void;
  planHref?: string;
  onAddEntry?: () => void;
  compact?: boolean;
  compactLimit?: number;
  onViewAll?: () => void;
  viewAllHref?: string;
  showFilters?: boolean;
  pageSize?: number;
  headingId?: string;
  footerHint?: ReactNode;
}) {
  const canWrite = useCanWrite();
  const [filter, setFilter] = useState<ActivityCategory>("all");
  const [visibleCount, setVisibleCount] = useState(
    compact ? compactLimit : pageSize,
  );

  const sorted = useMemo(
    () => [...entries].sort((a, b) => b.sortDate.localeCompare(a.sortDate)),
    [entries],
  );

  const filtered = useMemo(
    () =>
      filter === "all"
        ? sorted
        : sorted.filter((entry) => entry.category === filter),
    [sorted, filter],
  );

  const shown = filtered.slice(0, compact ? compactLimit : visibleCount);
  const remaining = filtered.length - shown.length;

  const grouped = useMemo(() => {
    if (compact) return [{ month: "", items: shown }];
    const map = new Map<string, ActivityEntry[]>();
    for (const item of shown) {
      const key = monthKey(item.sortDate);
      const bucket = map.get(key);
      if (bucket) bucket.push(item);
      else map.set(key, [item]);
    }
    return Array.from(map.entries()).map(([month, items]) => ({
      month,
      items,
    }));
  }, [compact, shown]);

  const filterChips: { id: ActivityCategory; label: string }[] = [
    { id: "all", label: t("detail.activityAll") },
    { id: "care", label: t("detail.activityCare") },
    { id: "observations", label: t("detail.activityObservations") },
    { id: "phenology", label: t("detail.activityPhenology") },
    { id: "cultivation", label: t("detail.activityCultivation") },
    { id: "moves", label: t("detail.activityMoves") },
    { id: "status", label: t("detail.activityStatus") },
  ];

  return (
    <section className="activity-timeline" aria-labelledby={headingId}>
      <div className="activity-timeline__header">
        <h2 id={headingId}>{t("detail.activity")}</h2>
        <div
          style={{
            display: "flex",
            gap: "var(--space-2)",
            alignItems: "center",
          }}
        >
          {canWrite && onAddEntry && (
            <button
              type="button"
              className="button--secondary"
              onClick={onAddEntry}
            >
              {t("detail.addEntry")}
            </button>
          )}
          {compact &&
            (viewAllHref ? (
              <a href={viewAllHref} onClick={onViewAll}>
                {t("detail.activityViewAll")}
              </a>
            ) : onViewAll ? (
              <button
                type="button"
                className="facts-list__inline-action"
                onClick={onViewAll}
              >
                {t("detail.activityViewAll")}
              </button>
            ) : null)}
        </div>
      </div>

      {showFilters && (
        <div
          className="activity-timeline__filters"
          role="group"
          aria-label={t("detail.activityFilters")}
        >
          {filterChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className="activity-chip"
              aria-pressed={filter === chip.id}
              onClick={() => {
                setFilter(chip.id);
                setVisibleCount(pageSize);
              }}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      <div className="activity-timeline__box">
        <div className="activity-timeline__planned">
          <span>
            <strong>{t("detail.activityPlanned")}</strong>
            {" · "}
            {planned.length === 0 ? (
              t("detail.activityNothingPlanned")
            ) : (
              <>
                {planned[0].dateLabel} — {planned[0].title}
              </>
            )}
          </span>
          {!canWrite ? null : planHref ? (
            <a href={planHref} onClick={onPlanActivity}>
              {t("detail.activityPlanAction")}
            </a>
          ) : onPlanActivity ? (
            <button
              type="button"
              className="facts-list__inline-action"
              onClick={onPlanActivity}
            >
              {t("detail.activityPlanAction")}
            </button>
          ) : null}
        </div>

        {shown.length === 0 ? (
          <p
            className="facts-list__hint"
            style={{ padding: "var(--space-3) var(--space-4)", margin: 0 }}
          >
            {t("detail.activityEmpty")}
          </p>
        ) : (
          grouped.map((group) => (
            <div key={group.month || "recent"}>
              {group.month && (
                <h3 className="activity-timeline__month">{group.month}</h3>
              )}
              <ol className="activity-timeline__list">
                {group.items.map((item) => (
                  <li key={item.id} className="activity-timeline__item">
                    <span className="activity-timeline__date">
                      {item.dateLabel}
                    </span>
                    <div className="activity-timeline__body">
                      {!compact && (
                        <span className="activity-timeline__type">
                          {item.typeLabel}
                        </span>
                      )}
                      <span>{item.summary}</span>
                      {item.link && (
                        <a href={item.link.href}>{item.link.label}</a>
                      )}
                    </div>
                    {canWrite && item.actions && item.actions.length > 0 && (
                      <OverflowMenu
                        label={t("detail.rowActions")}
                        ariaLabel={t("detail.rowActions")}
                        triggerContent={<Icon name="more" />}
                      >
                        <div className="record-actions__menu-list" role="menu">
                          {item.actions.map((act) => (
                            <button
                              key={act.id}
                              type="button"
                              role="menuitem"
                              className={`record-actions__item${act.danger ? " record-actions__item--danger" : ""}`}
                              onClick={act.onSelect}
                            >
                              {act.label}
                            </button>
                          ))}
                        </div>
                      </OverflowMenu>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          ))
        )}

        {!compact && remaining > 0 && (
          <div className="activity-timeline__more">
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setVisibleCount((prev) => prev + pageSize);
              }}
            >
              {t("detail.activityShowMore", { remaining })}
            </button>
          </div>
        )}
      </div>

      <p className="facts-list__hint">
        {footerHint ?? t("detail.activityHistoryHint")}
      </p>
    </section>
  );
}
