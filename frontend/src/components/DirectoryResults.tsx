import { IconButton } from "./Action";
/** Quiet metadata for the current filtered list, using only already-known counts. */
import type { ReactNode } from "react";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
const t = getT(componentsCatalog);

export function DirectoryResults({
  count,
  total,
  loadedOnly = false,
  actions,
  pagination,
}: {
  count: number;
  total?: number;
  loadedOnly?: boolean;
  actions?: ReactNode;
  pagination?: {
    page: number;
    pages: number;
    size: string;
    from: number;
    to: number;
    setPage: (page: number) => void;
    setSize: (size: string) => void;
  };
}) {
  const summary = (
    <p
      className="directory-results"
      aria-label={t("directoryResults.directoryResults")}
    >
      {pagination
        ? t("directoryResults.matchingTotalShown", {
            count: String(count),
            value: t("directoryResults.records", { count: count }),
            value2: String(total ?? count),
            from: String(pagination.from),
            to: String(pagination.to),
          })
        : total !== undefined && total !== count
          ? t("directoryResults.ofRecords", {
              count: String(count),
              total: String(total),
            })
          : loadedOnly
            ? t("directoryResults.shown", { count: String(count) })
            : t("directoryResults.countRecordsCount", { count: count })}
    </p>
  );
  if (pagination)
    return (
      <div className="directory-pagination">
        <p
          className="directory-results"
          aria-label={t("directoryResults.directoryResults")}
        >
          {t.rich("directoryResults.of", {
            from: String(pagination.from),
            to: String(pagination.to),
            count: String(count),
            value: t("directoryResults.records", { count: count }),
            strong: (chunks) => <strong>{chunks}</strong>,
          })}
          <span className="directory-pagination-total">
            {" "}
            {t("directoryResults.total", { value: String(total ?? count) })}
          </span>
        </p>
        <div className="directory-pagination-controls">
          <label className="directory-pagination-size">
            <span>{t("directoryResults.perPage")}</span>
            <select
              aria-label={t("directoryResults.recordsPerPage")}
              value={pagination.size}
              onChange={(event) => {
                pagination.setSize(event.target.value);
              }}
            >
              {["20", "50", "100", "all"].map((size) => (
                <option key={size} value={size}>
                  {size === "all" ? t("directoryResults.all") : size}
                </option>
              ))}
            </select>
          </label>
          <nav
            aria-label={t("directoryResults.pagination")}
            className="directory-pagination-nav"
          >
            <IconButton
              icon="chevron-down"
              label={t("directoryResults.previousPage")}
              tooltip={t("directoryResults.previousPage")}
              className="directory-pagination-back"
              disabled={pagination.page === 0}
              onClick={() => {
                pagination.setPage(pagination.page - 1);
              }}
            />
            <span
              className="directory-pagination-position"
              aria-label={t("directoryResults.pageOf", {
                value: String(pagination.page + 1),
                pages: String(pagination.pages),
              })}
            >
              {pagination.page + 1}
              <span aria-hidden="true"> / </span>
              <span className="sr-only"> {t("directoryResults.ofPlain")} </span>
              {pagination.pages}
            </span>
            <IconButton
              icon="chevron-down"
              label={t("directoryResults.nextPage")}
              tooltip={t("directoryResults.nextPage")}
              className="directory-pagination-forward"
              disabled={pagination.page + 1 >= pagination.pages}
              onClick={() => {
                pagination.setPage(pagination.page + 1);
              }}
            />
          </nav>
          {actions}
        </div>
      </div>
    );
  return actions ? (
    <div className="directory-status">
      {summary}
      {actions}
    </div>
  ) : (
    summary
  );
}
