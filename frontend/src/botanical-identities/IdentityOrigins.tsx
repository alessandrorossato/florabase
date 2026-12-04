import { identityOriginSites } from "./identityGeography";
import { useEffect, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  getCollectionProvenanceMap,
  type ProvenanceMapSite,
} from "../provenance-map/api";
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
      <ProvenanceMap
        sites={sites}
        selectedId={selected}
        onSelect={setSelected}
      />
      <p className="field-help">
        {t("identityOrigins.mappedDirectLinksOnlyIncluding")}
      </p>
      <ul className="identity-origin-sites">
        {sites.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className="button--secondary"
              aria-pressed={s.id === selected}
              onClick={() => {
                setSelected(s.id);
              }}
            >
              {t("identityOrigins.linkedRecords", {
                name: s.name,
                length: String(s.records.length),
              })}
            </button>
          </li>
        ))}
      </ul>
      {site && (
        <div aria-live="polite">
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
      )}
    </section>
  );
}
