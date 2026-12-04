import { useEffect, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { OriginRecords } from "../provenance-map/OriginInspector";
import "../provenance-map/origins.css";
import {
  getCollectionProvenanceMap,
  type ProvenanceMapRecord,
} from "../provenance-map/api";
import { getT } from "../i18n";
import { geographyCatalog } from "../i18n/catalogs/geography";
const t = getT(geographyCatalog);

export function SiteSourceRecords({
  siteId,
  hasCoordinates,
}: {
  siteId: string;
  hasCoordinates: boolean;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [records, setRecords] = useState<ProvenanceMapRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized || !hasCoordinates) return;
    const controller = new AbortController();
    void getCollectionProvenanceMap(capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setRecords(
            data.sites.find((site) => site.id === siteId)?.records ?? [],
          );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setFailed(true);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, siteId, hasCoordinates, sessionExpired, attempt]);
  return (
    <section
      className="record-section"
      aria-label={t("siteSourceRecords.linkedSourceRecords")}
    >
      <h4>{t("siteSourceRecords.linkedSourceRecords")}</h4>
      {!hasCoordinates ? (
        <p>{t("siteSourceRecords.exactRecordLinksAreCurrently")}</p>
      ) : failed ? (
        <div role="alert">
          <p>{t("siteSourceRecords.couldNotLoadSourceRecords")}</p>
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setFailed(false);
              setAttempt(attempt + 1);
            }}
          >
            {t("siteSourceRecords.retrySourceRecords")}
          </button>
        </div>
      ) : records === null ? (
        <p role="status">{t("siteSourceRecords.loadingSourceRecords")}</p>
      ) : records.length ? (
        <OriginRecords records={records} />
      ) : (
        <p>{t("siteSourceRecords.noDirectlyLinkedSourceRecords")}</p>
      )}
      <a href="#/map">{t("siteSourceRecords.exploreCollectionOrigins")}</a>
    </section>
  );
}
