import { getT } from "../i18n";
import { mapsCatalog } from "../i18n/catalogs/maps";
const t = getT(mapsCatalog);

/** Shown when Satellite imagery is offline or several tiles fail; plain map stays underneath. */
export function SatelliteNotice({
  unavailable,
  onRetry,
}: {
  unavailable: boolean;
  onRetry: () => void;
}) {
  if (!unavailable) return null;
  return (
    <div className="notice map-satellite-notice" role="status">
      <p>{t("mapStyle.satelliteUnavailable")}</p>
      <button type="button" className="button--secondary" onClick={onRetry}>
        {t("mapStyle.retry")}
      </button>
    </div>
  );
}
