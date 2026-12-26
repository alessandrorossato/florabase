import { useEffect, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { getNativeSelection, type SelectedRanges } from "../native-ranges/api";
import { MapWorkspace } from "../maps/MapWorkspace";
import { loadGeometry } from "../native-ranges/geometry";
import {
  NativeCoverageMap,
  type GeometryState,
} from "../native-ranges/NativeCoverageMap";
import {
  getWcvpKewData,
  type KewIdentityDataResponse,
} from "../botanical-profiles/enrichment-api";
import { recordCategories } from "../saved-views/state";
import "../native-ranges/native-ranges.css";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

export function IdentityNativeRange({ id }: { id: string }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    data?: SelectedRanges;
    missing?: boolean;
    failed?: boolean;
  } | null>(null);
  const [geometry, setGeometry] = useState<GeometryState>({
    status: "loading",
  });
  const [kewData, setKewData] = useState<KewIdentityDataResponse | null>(null);
  const [introducedExpandedId, setIntroducedExpandedId] = useState<
    string | null
  >(null);
  const introducedExpanded = introducedExpandedId === id;
  useEffect(() => {
    const controller = new AbortController();
    if (authorized) {
      void getNativeSelection(
        id,
        {
          q: "",
          scope: "all",
          withRange: false,
          record: [...recordCategories],
        },
        0,
        capability,
        controller.signal,
      )
        .then((data) => {
          if (!controller.signal.aborted) setResult({ data });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(error))
            return;
          if (error instanceof ApiError && error.status === 401)
            sessionExpired();
          else
            setResult(
              error instanceof ApiError && error.status === 404
                ? { missing: true }
                : { failed: true },
            );
        });
    }
    void loadGeometry()
      .then((data) => {
        if (!controller.signal.aborted) setGeometry({ status: "ready", data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setGeometry({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, id, attempt, sessionExpired]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getWcvpKewData(id, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setKewData(data);
      })
      .catch(() => {
        // Failure here never hides the recorded native range.
        if (!controller.signal.aborted) setKewData(null);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, id, attempt]);
  function retry() {
    setResult(null);
    setGeometry({ status: "loading" });
    setAttempt((n) => n + 1);
  }
  if (result?.missing)
    return <p>{t("identityNativeRange.theNativeRangeMapCurrently")}</p>;
  if (result?.failed)
    return (
      <div role="alert">
        <p>{t("identityNativeRange.couldNotLoadStructuredNative")}</p>
        <button type="button" onClick={retry}>
          {t("identityNativeRange.retryNativeRangeEvidence")}
        </button>
      </div>
    );
  if (!result?.data || !Array.isArray(result.data.territories))
    return (
      <p role="status">{t("identityNativeRange.loadingNativeRangeEvidence")}</p>
    );
  const data = result.data;
  const introducedCountries = kewData?.available
    ? (kewData.introduced_countries ?? [])
    : [];
  const unplacedIntroduced = kewData?.available
    ? (kewData.unplaced_introduced_areas ?? [])
    : [];
  const hasAnyCoverage =
    data.total > 0 ||
    introducedCountries.length > 0 ||
    unplacedIntroduced.length > 0;
  return (
    <section
      className="native-ranges identity-native-preview"
      aria-label={t("identityNativeRange.identityNativeRangeEvidence")}
    >
      {!hasAnyCoverage ? (
        <p>{t("identityNativeRange.noStructuredNativeRangeIs")}</p>
      ) : (
        <>
          <MapWorkspace
            label={t("identityNativeRange.nativeRangeMap")}
            browserLabel={t("identityNativeRange.inspector")}
          >
            <NativeCoverageMap
              territories={data.territories.map((territory) => ({
                ...territory,
                identity_ids: [id],
              }))}
              introducedTerritories={introducedCountries.map((country) => ({
                source_code: country.source_code,
                name: country.geographic_place_name,
                areas: country.source_areas ?? [],
              }))}
              identities={[data.identity]}
              comparisonIds={[id]}
              scopeLabel={t("identityNativeRange.currentBotanicalIdentity")}
              geometry={geometry}
              selected
              retry={retry}
            />
          </MapWorkspace>
          {data.total === 0 ? (
            <p>{t("identityNativeRange.noStructuredNativeRangeIs")}</p>
          ) : (
            <>
              <h4>{t("identityNativeRange.recordedAreas")}</h4>
              <ul>
                {data.ranges.map((range) => (
                  <li key={range.id}>{range.display_path}</li>
                ))}
              </ul>
              {data.total > data.ranges.length && (
                <p>
                  {t("identityNativeRange.showingOfRecordedAreasOpen", {
                    length: data.ranges.length,
                    total: data.total,
                  })}
                </p>
              )}
            </>
          )}
          {(introducedCountries.length > 0 ||
            unplacedIntroduced.length > 0) && (
            <div className="introduced-range">
              <h4>
                {t("identityNativeRange.introducedIn", {
                  count: introducedCountries.length,
                })}
              </h4>
              {introducedCountries.length > 0 && (
                <>
                  <ul>
                    {(introducedExpanded
                      ? introducedCountries
                      : introducedCountries.slice(0, 12)
                    ).map((country) => (
                      <li key={country.geographic_place_id}>
                        {country.geographic_place_path}
                        {country.coverage === "part" &&
                          (country.source_areas ?? []).length > 0 && (
                            <>
                              {" "}
                              <small>
                                ({(country.source_areas ?? []).join(", ")})
                              </small>
                            </>
                          )}
                      </li>
                    ))}
                  </ul>
                  {introducedCountries.length > 12 && (
                    <button
                      type="button"
                      className="ghost small"
                      aria-expanded={introducedExpanded}
                      onClick={() => {
                        setIntroducedExpandedId((prev) =>
                          prev === id ? null : id,
                        );
                      }}
                    >
                      {introducedExpanded
                        ? t("identityNativeRange.showFewerIntroduced")
                        : t("identityNativeRange.showAllIntroduced", {
                            count: introducedCountries.length,
                          })}
                    </button>
                  )}
                </>
              )}
              {unplacedIntroduced.length > 0 && (
                <p className="field-help">
                  {t("identityNativeRange.introducedUnplaced", {
                    areas: unplacedIntroduced.map((a) => a.name).join(", "),
                  })}
                </p>
              )}
              {kewData?.source?.version && (
                <p className="field-help">
                  {t("identityNativeRange.kewAttribution", {
                    version: kewData.source.version,
                  })}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
