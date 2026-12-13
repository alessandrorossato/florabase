import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import "./detail-redesign.css";

const t = getT(componentsCatalog);

/**
 * Fixed-width numeric KPI slot with tabular figures. While loading (`value === null`)
 * it keeps the same width and baseline as a loaded number without flashing "…", and
 * exposes `aria-busy` plus an accessible loading label.
 */
export function CountSlot({
  value,
  loadingLabel = t("detail.loadingCount"),
}: {
  value: number | null;
  loadingLabel?: string;
}) {
  const loading = value === null;
  return (
    <span
      className={`record-stat__count${loading ? " record-stat__count--loading" : ""}`}
      aria-busy={loading || undefined}
    >
      {loading ? (
        <>
          <span aria-hidden="true">{"\u00a0"}</span>
          <span className="sr-only">{loadingLabel}</span>
        </>
      ) : (
        String(value)
      )}
    </span>
  );
}
