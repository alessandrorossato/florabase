import { useCanWrite } from "../../auth/useCanWrite";
import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "../Icon";
import { OverflowMenu } from "../ReferenceUI";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import "./detail-redesign.css";

const t = getT(componentsCatalog);

export interface RecordTableColumn<T> {
  id: string;
  header: string;
  render: (row: T) => ReactNode;
}

export interface RecordTableRowAction<T> {
  id: string;
  label: string;
  onSelect: (row: T) => void;
  danger?: boolean;
  hidden?: (row: T) => boolean;
}

export interface StatusFilterOption {
  value: string;
  label: string;
}

/**
 * Compact table/rows replacing 320px cards inside record detail list tabs
 * (Sowings, Rooting attempts, Harvests, Converted lots, Seed lots, Collection).
 */
export function RecordTable<T extends { id: string }>({
  rows,
  columns,
  summary,
  statusOptions,
  getStatus,
  rowActions: editingActions,
  emptyMessage = t("detail.tableEmpty"),
  toolbarExtra,
}: {
  rows: T[];
  columns: RecordTableColumn<T>[];
  summary?: ReactNode;
  statusOptions?: StatusFilterOption[];
  getStatus?: (row: T) => string;
  rowActions?: RecordTableRowAction<T>[];
  emptyMessage?: string;
  toolbarExtra?: ReactNode;
}) {
  // Every row action changes the record.
  const rowActions = useCanWrite() ? editingActions : undefined;
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const filtered = useMemo(() => {
    if (statusFilter === "all" || !getStatus) return rows;
    return rows.filter((row) => getStatus(row) === statusFilter);
  }, [rows, statusFilter, getStatus]);

  return (
    <div className="record-table-panel">
      {(Boolean(summary) ||
        Boolean(statusOptions) ||
        Boolean(toolbarExtra)) && (
        <div className="record-table-panel__bar">
          {summary && <p className="record-table-panel__summary">{summary}</p>}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "var(--space-2)",
              alignItems: "center",
            }}
          >
            {statusOptions && statusOptions.length > 0 && (
              <div className="activity-timeline__filters" role="group">
                <button
                  type="button"
                  className="activity-chip"
                  aria-pressed={statusFilter === "all"}
                  onClick={() => {
                    setStatusFilter("all");
                  }}
                >
                  {t("detail.tableFilterAll")}
                </button>
                {statusOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className="activity-chip"
                    aria-pressed={statusFilter === opt.value}
                    onClick={() => {
                      setStatusFilter(opt.value);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            {toolbarExtra}
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <p className="facts-list__hint">{emptyMessage}</p>
      ) : (
        <div className="record-table-wrap">
          <table className="record-table">
            <thead>
              <tr>
                {columns.map((col) => (
                  <th key={col.id} scope="col">
                    {col.header}
                  </th>
                ))}
                {rowActions && rowActions.length > 0 && (
                  <th scope="col">
                    <span className="sr-only">{t("detail.rowActions")}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const visibleActions = (rowActions ?? []).filter(
                  (act) => !act.hidden?.(row),
                );
                return (
                  <tr key={row.id}>
                    {columns.map((col) => (
                      <td key={col.id}>{col.render(row)}</td>
                    ))}
                    {rowActions && rowActions.length > 0 && (
                      <td>
                        {visibleActions.length > 0 && (
                          <OverflowMenu
                            label={t("detail.rowActions")}
                            ariaLabel={t("detail.rowActions")}
                            triggerContent={<Icon name="more" />}
                          >
                            <div
                              className="record-actions__menu-list"
                              role="menu"
                            >
                              {visibleActions.map((act) => (
                                <button
                                  key={act.id}
                                  type="button"
                                  role="menuitem"
                                  className={`record-actions__item${act.danger ? " record-actions__item--danger" : ""}`}
                                  onClick={() => {
                                    act.onSelect(row);
                                  }}
                                >
                                  {act.label}
                                </button>
                              ))}
                            </div>
                          </OverflowMenu>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
