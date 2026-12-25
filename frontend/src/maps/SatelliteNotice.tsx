import { getT } from "../i18n";
import { mapsCatalog } from "../i18n/catalogs/maps";
import type { SatelliteStatus } from "./basemap";
const t = getT(mapsCatalog);

/** Says why the plain map shows although Satellite is chosen: failed images, or too close. */
export function SatelliteNotice({
  status,
  onRetry,
}: {
  status: SatelliteStatus;
  onRetry: () => void;
}) {
  if (status === "ok") return null;
  return (
    <div className="notice map-satellite-notice" role="status">
      {status === "zoomed-in" ? (
        <p>{t("mapStyle.satelliteZoomedIn")}</p>
      ) : (
        <>
          <p>{t("mapStyle.satelliteUnavailable")}</p>
          <button type="button" className="button--secondary" onClick={onRetry}>
            {t("mapStyle.retry")}
          </button>
        </>
      )}
    </div>
  );
}
