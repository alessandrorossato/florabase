import { useEffect, useId, useState } from "react";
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
  const headingId = useId();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [attempt, setAttempt] = useState(0);
  const [territorySearch, setTerritorySearch] = useState("");
  const [result, setResult] = useState<{
    data?: SelectedRanges;
    missing?: boolean;
    failed?: boolean;
  } | null>(null);
  const [geometry, setGeometry] = useState<GeometryState>({
    status: "loading",
  });
  const [kewData, setKewData] = useState<KewIdentityDataResponse | null>(null);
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
  const introducedCodeSet = new Set(
    introducedCountries.map((country) => country.source_code),
  );
  const nativeCodeSet = new Set(
    data.territories.map((territory) => territory.source_code),
  );
  const extraRecordedRanges = data.ranges.filter(
    (range) =>
      range.place_kind !== "canonical" ||
      range.source_code_type !== "iso_3166_1_alpha_2" ||
      !range.source_code ||
      !nativeCodeSet.has(range.source_code),
  );
  // The server lists the first 50 areas but every country, so the panel is often complete anyway.
  const unlistedRanges =
    data.total > data.ranges.length &&
    data.territories.length + extraRecordedRanges.length < data.total;
  const query = territorySearch.trim().toLocaleLowerCase();
  const filteredNative = data.territories.filter((unit) =>
    unit.name.toLocaleLowerCase().includes(query),
  );
  const filteredExtraRanges = extraRecordedRanges.filter((range) =>
    range.display_path.toLocaleLowerCase().includes(query),
  );
  const filteredIntroduced = introducedCountries.filter((country) => {
    const haystack = [
      country.geographic_place_name,
      country.geographic_place_path,
      ...(country.source_areas ?? []),
    ]
      .join(" ")
      .toLocaleLowerCase();
    return haystack.includes(query);
  });
  const nativeCount =
    data.territories.length > 0 ? data.territories.length : data.total;
  const noMatches =
    query.length > 0 &&
    filteredNative.length === 0 &&
    filteredExtraRanges.length === 0 &&
    filteredIntroduced.length === 0;

  return (
    <section
      className="native-ranges identity-native-preview"
      aria-label={t("identityNativeRange.identityNativeRangeEvidence")}
    >
      {!hasAnyCoverage ? (
        <p>{t("identityNativeRange.noStructuredNativeRangeIs")}</p>
      ) : (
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
            geometry={geometry}
            selected
            wheelZoom
            retry={retry}
            renderPanel={({
              territories,
              unavailableCodes,
              codes,
              toggle,
              clear,
            }) => {
              const selectedTerritories = territories.filter((unit) =>
                codes.includes(unit.source_code),
              );
              return (
                <aside
                  className="identity-native-panel"
                  aria-label={t("identityNativeRange.inspector")}
                >
                  <label className="map-panel-search">
                    {t("identityNativeRange.findATerritory")}
                    <input
                      type="search"
                      value={territorySearch}
                      onChange={(event) => {
                        setTerritorySearch(event.currentTarget.value);
                      }}
                    />
                  </label>
                  {selectedTerritories.length > 0 && (
                    <div
                      className="native-territory-chips"
                      aria-label={t("identityNativeRange.selectedTerritories")}
                    >
                      {selectedTerritories.map((unit) => (
                        <button
                          className="button--secondary"
                          type="button"
                          key={unit.source_code}
                          aria-label={t("identityNativeRange.removeTerritory", {
                            name: unit.name,
                          })}
                          onClick={() => {
                            toggle(unit.source_code);
                          }}
                        >
                          {unit.name} ×
                        </button>
                      ))}
                      <button
                        type="button"
                        className="button--quiet"
                        onClick={clear}
                      >
                        {t("identityNativeRange.clearTerritories")}
                      </button>
                    </div>
                  )}
                  {noMatches ? (
                    <p className="field-help">
                      {t("identityNativeRange.noMatchingTerritories")}
                    </p>
                  ) : (
                    <>
                      {(query.length === 0 ||
                        filteredNative.length > 0 ||
                        filteredExtraRanges.length > 0) && (
                        <section
                          className="identity-native-panel__group"
                          aria-labelledby={`${headingId}-native`}
                        >
                          <h4 id={`${headingId}-native`}>
                            {t("identityNativeRange.nativeGroup", {
                              count: nativeCount,
                            })}
                          </h4>
                          {data.total === 0 ? (
                            <p className="field-help">
                              {t(
                                "identityNativeRange.noStructuredNativeRangeIs",
                              )}
                            </p>
                          ) : (
                            <>
                              {filteredNative.length > 0 && (
                                <ul className="map-panel-list">
                                  {filteredNative.map((unit) => {
                                    const overlap = introducedCodeSet.has(
                                      unit.source_code,
                                    );
                                    const missingBoundary =
                                      unavailableCodes.includes(
                                        unit.source_code,
                                      );
                                    return (
                                      <li key={unit.source_code}>
                                        <button
                                          type="button"
                                          className="map-panel-row"
                                          aria-pressed={codes.includes(
                                            unit.source_code,
                                          )}
                                          onClick={() => {
                                            toggle(unit.source_code);
                                          }}
                                        >
                                          <span className="map-panel-row__name">
                                            {unit.name}
                                          </span>
                                          {overlap && (
                                            <span className="map-panel-row__meta">
                                              {t(
                                                "identityNativeRange.nativeAndIntroduced",
                                              )}
                                            </span>
                                          )}
                                          {missingBoundary && (
                                            <span className="map-panel-row__detail">
                                              {t(
                                                "identityNativeRange.boundaryUnavailable",
                                              )}
                                            </span>
                                          )}
                                        </button>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                              {filteredExtraRanges.length > 0 && (
                                <ul className="identity-native-panel__areas">
                                  {filteredExtraRanges.map((range) => (
                                    <li key={range.id}>{range.display_path}</li>
                                  ))}
                                </ul>
                              )}
                              {unlistedRanges && (
                                <p className="field-help">
                                  {t(
                                    "identityNativeRange.showingOfRecordedAreasOpen",
                                    {
                                      length: data.ranges.length,
                                      total: data.total,
                                    },
                                  )}
                                </p>
                              )}
                            </>
                          )}
                        </section>
                      )}
                      {(introducedCountries.length > 0 ||
                        unplacedIntroduced.length > 0) &&
                        (query.length === 0 ||
                          filteredIntroduced.length > 0) && (
                          <section
                            className="identity-native-panel__group"
                            aria-labelledby={`${headingId}-introduced`}
                          >
                            <h4 id={`${headingId}-introduced`}>
                              {t("identityNativeRange.introducedKewGroup", {
                                count: introducedCountries.length,
                              })}
                            </h4>
                            {filteredIntroduced.length > 0 && (
                              <ul className="map-panel-list">
                                {filteredIntroduced.map((country) => {
                                  const partialAreas =
                                    country.coverage === "part" &&
                                    (country.source_areas ?? []).length > 0
                                      ? (country.source_areas ?? [])
                                      : [];
                                  const missingBoundary =
                                    unavailableCodes.includes(
                                      country.source_code,
                                    );
                                  return (
                                    <li key={country.geographic_place_id}>
                                      <button
                                        type="button"
                                        className="map-panel-row"
                                        aria-pressed={codes.includes(
                                          country.source_code,
                                        )}
                                        onClick={() => {
                                          toggle(country.source_code);
                                        }}
                                      >
                                        <span className="map-panel-row__name">
                                          {country.geographic_place_name}
                                          {partialAreas.length > 0 && (
                                            <>
                                              {" "}
                                              <small className="identity-native-panel__part">
                                                ({partialAreas.join(", ")})
                                              </small>
                                            </>
                                          )}
                                        </span>
                                        {missingBoundary && (
                                          <span className="map-panel-row__detail">
                                            {t(
                                              "identityNativeRange.boundaryUnavailable",
                                            )}
                                          </span>
                                        )}
                                      </button>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                            {unplacedIntroduced.length > 0 && (
                              <p className="field-help">
                                {t("identityNativeRange.introducedUnplaced", {
                                  areas: unplacedIntroduced
                                    .map((a) => a.name)
                                    .join(", "),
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
                          </section>
                        )}
                    </>
                  )}
                </aside>
              );
            }}
          />
        </MapWorkspace>
      )}
    </section>
  );
}
