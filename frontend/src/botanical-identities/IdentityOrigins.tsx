import { identityOriginSites } from "./identityGeography";
import { useEffect, useId, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  getCollectionProvenanceMap,
  type ProvenanceMapSite,
} from "../provenance-map/api";
import { MapWorkspace } from "../maps/MapWorkspace";
import { OriginRecords } from "../provenance-map/OriginInspector";
import { ProvenanceMap } from "../provenance-map/ProvenanceMap";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

export function IdentityOrigins({
  id,
  initialSites,
}: {
  id: string;
  initialSites?: ProvenanceMapSite[];
}) {
  const headingId = useId();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    sites?: ProvenanceMapSite[];
    failed?: boolean;
  } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    if (initialSites || !authorized) return;
    void getCollectionProvenanceMap(capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted)
          setResult({ sites: identityOriginSites(value.sites, id) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setResult({ failed: true });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, id, initialSites, attempt, sessionExpired]);
  if (result?.failed)
    return (
      <div role="alert">
        <p>{t("identityOrigins.couldNotLoadRecordedCollection")}</p>
        <button
          type="button"
          onClick={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        >
          {t("identityOrigins.retryCollectionOrigins")}
        </button>
      </div>
    );
  const sites = initialSites ?? result?.sites;
  if (!sites)
    return (
      <p role="status">
        {t("identityOrigins.loadingRecordedCollectionOrigins")}
      </p>
    );
  if (!sites.length)
    return <p>{t("identityOrigins.noDirectlyLinkedProvenanceSites")}</p>;
  const site = sites.find((s) => s.id === selected);
  return (
    <section
      className="identity-origins-view"
      aria-label={t("identityOrigins.identityCollectionOrigins")}
    >
      <MapWorkspace
        label={t("identityOrigins.identityCollectionOrigins")}
        browserLabel={t("identityOrigins.sites")}
        browser={
          <aside className="identity-origins-panel" aria-labelledby={headingId}>
            <h4 id={headingId}>
              {t("identityOrigins.sitesGroup", { count: sites.length })}
            </h4>
            <ul className="map-panel-list">
              {sites.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="map-panel-row"
                    aria-pressed={s.id === selected}
                    onClick={() => {
                      setSelected(s.id);
                    }}
                  >
                    <span className="map-panel-row__name">{s.name}</span>
                    <span className="map-panel-row__meta">
                      {t("identityOrigins.linkedItemsCount", {
                        length: s.records.length,
                      })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {site ? (
              <div className="map-panel-selected" aria-live="polite">
                <h4>{site.name}</h4>
                <p>
                  {site.geographic_place_path ??
                    t("identityOrigins.noNamedAreaRecorded")}
                </p>
                <p>
                  {t("identityOrigins.recordedCoordinatesAccuracy", {
                    latitude: site.latitude,
                    longitude: site.longitude,
                  })}{" "}
                  {site.coordinate_accuracy_m
                    ? `${site.coordinate_accuracy_m} m`
                    : t("identityOrigins.notRecorded")}
                  .
                </p>
                <OriginRecords records={site.records} />
              </div>
            ) : (
              <p className="field-help">
                {t("identityOrigins.chooseASiteToInspect")}
              </p>
            )}
          </aside>
        }
      >
        <ProvenanceMap
          sites={sites}
          selectedId={selected}
          onSelect={setSelected}
          wheelZoom
          note={t("identityOrigins.mappedDirectLinksOnlyIncluding")}
        />
      </MapWorkspace>
    </section>
  );
}
