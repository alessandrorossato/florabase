import { useEffect, useId, useState, type ReactNode } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import {
  listTerritoryIdentities,
  type Filters,
  type TerritoryIdentityPage,
  type Territory,
  type RangeIdentity,
} from "./api";
import { matchingContributors } from "./comparison";
import { RecordVisual } from "../photos/RecordVisual";
import { getT } from "../i18n";
import { nativeRangesCatalog } from "../i18n/catalogs/nativeRanges";
const t = getT(nativeRangesCatalog);

export type InspectedTerritory = Territory & {
  identity_ids?: string[];
  /** Shown instead of the number of identities, such as "Introduced (Kew WCVP)". */
  coverage_label?: string;
};

export function TerritoryInspector({
  territories,
  codes,
  toggle,
  clear,
  filters,
  identities,
  comparisonIds,
  evidence,
  unavailableCodes = [],
  scopeLabel,
  species,
}: {
  /** The chosen species (legend, Places, remove), shown at the top of the plants section. */
  species?: ReactNode;
  unavailableCodes?: string[];
  scopeLabel?: string;
  territories: InspectedTerritory[];
  codes: string[];
  toggle: (code: string) => void;
  clear: () => void;
  filters?: Filters;
  identities?: RangeIdentity[];
  comparisonIds?: string[];
  evidence?: (id: string) => void;
}) {
  const headingId = useId();
  const [search, setSearch] = useState("");
  const [territorySearch, setTerritorySearch] = useState("");
  const [match, setMatch] = useState<"any" | "all">("any");
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    data?: TerritoryIdentityPage;
    failed?: boolean;
  } | null>(null);
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const key = JSON.stringify({
    codes,
    filters,
    comparisonIds,
    match,
    offset,
    attempt,
  });
  useEffect(() => {
    const request = JSON.parse(key) as {
      codes: string[];
      filters?: Filters;
      comparisonIds?: string[];
      match: "any" | "all";
      offset: number;
    };
    const requestFilters = request.filters;
    if (!authorized || !request.codes.length || !requestFilters) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void listTerritoryIdentities(
        requestFilters,
        request.codes,
        request.match,
        request.comparisonIds,
        request.offset,
        capability,
        abort.signal,
      ).then(
        (data) => {
          if (!abort.signal.aborted) setResult({ key, data });
        },
        (error: unknown) => {
          if (abort.signal.aborted || isExpectedAuthCancellation(error)) return;
          if (error instanceof ApiError && error.status === 401)
            sessionExpired();
          else setResult({ key, failed: true });
        },
      );
    }, 150);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [authorized, capability, key, sessionExpired]);
  const current = result?.key === key ? result : null;
  const selected = territories.filter((unit) =>
    codes.includes(unit.source_code),
  );
  const matchingIds = matchingContributors(territories, codes, match);
  const local =
    identities?.filter((identity) => matchingIds.includes(identity.id)) ?? [];
  const data = current?.data;
  const items = filters ? data?.items : local;
  const visible = items?.filter((identity) =>
    `${identity.display_label} ${identity.common_name ?? ""}`
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase()),
  );
  function changeSelection(code: string) {
    setOffset(0);
    toggle(code);
  }
  return (
    <aside
      className="native-territory-inspector"
      aria-label={t("territoryInspector.territoryInspector")}
    >
      <h3>
        {scopeLabel ??
          (comparisonIds
            ? t("territoryInspector.comparedSpecies")
            : t("territoryInspector.showMyPlantsNativeTo"))}
      </h3>
      <p className="field-help">
        {scopeLabel
          ? t("territoryInspector.onlyThisIdentitySRecorded")
          : comparisonIds
            ? t("territoryInspector.withinTheChosenComparisonAnd")
            : t("territoryInspector.withinTheActiveCollectionScope")}
      </p>
      {/* One mask for both modes: places first in a fixed, scrolling list, then the plants
          (By place) or the chosen species (By species), so neither pushes the other away. */}
      <section
        className="native-inspector-section"
        aria-labelledby={`${headingId}-places`}
      >
        <h4 id={`${headingId}-places`}>{t("territoryInspector.places")}</h4>
        <label className="map-panel-search">
          {t("territoryInspector.findATerritory")}
          <input
            type="search"
            value={territorySearch}
            onChange={(event) => {
              setTerritorySearch(event.currentTarget.value);
            }}
          />
        </label>
        <ul
          className="native-territory-options map-panel-list map-panel-list--scroll"
          aria-label={t("territoryInspector.territoryChooser")}
        >
          {territories
            .filter((unit) =>
              unit.name
                .toLocaleLowerCase()
                .includes(territorySearch.toLocaleLowerCase()),
            )
            .map((unit) => (
              <li key={unit.source_code}>
                <button
                  type="button"
                  className="map-panel-row"
                  aria-pressed={codes.includes(unit.source_code)}
                  onClick={() => {
                    changeSelection(unit.source_code);
                  }}
                >
                  <span className="map-panel-row__name">{unit.name}</span>
                  <span className="map-panel-row__meta">
                    {unit.coverage_label ??
                      t("territoryInspector.identities", {
                        count: unit.identity_count,
                      })}
                  </span>
                  {unavailableCodes.includes(unit.source_code) && (
                    <span className="map-panel-row__detail">
                      {t("territoryInspector.boundaryUnavailable")}
                    </span>
                  )}
                </button>
              </li>
            ))}
        </ul>
        {selected.length > 0 && (
          <>
            <div
              className="native-territory-chips"
              aria-label={t("territoryInspector.selectedTerritories")}
            >
              {selected.map((unit) => (
                <button
                  className="button--secondary"
                  type="button"
                  key={unit.source_code}
                  aria-label={t("territoryInspector.removeTerritory", {
                    name: unit.name,
                  })}
                  onClick={() => {
                    changeSelection(unit.source_code);
                  }}
                >
                  {unit.name} ×
                </button>
              ))}
              <button
                type="button"
                className="button--quiet"
                onClick={() => {
                  setOffset(0);
                  clear();
                }}
              >
                {t("territoryInspector.clearTerritories")}
              </button>
            </div>
            {codes.length > 1 && (
              <label className="native-match">
                {t("territoryInspector.matchTerritories")}
                <select
                  aria-label={t("territoryInspector.matchTerritories")}
                  value={match}
                  onChange={(event) => {
                    setMatch(event.currentTarget.value as "any" | "all");
                    setOffset(0);
                  }}
                >
                  <option value="any">
                    {t("territoryInspector.presentInAnySelectedTerritory")}
                  </option>
                  <option value="all">
                    {t("territoryInspector.presentInAllSelectedTerritories")}
                  </option>
                </select>
              </label>
            )}
          </>
        )}
      </section>
      <section
        className="native-inspector-section native-inspector-section--plants"
        aria-labelledby={`${headingId}-plants`}
      >
        <h4 id={`${headingId}-plants`}>
          {comparisonIds || scopeLabel
            ? t("territoryInspector.species")
            : t("territoryInspector.plantsNativeThere")}
        </h4>
        {species}
        {selected.length ? (
          <>
            <p role="status" aria-live="polite">
              {selected.map((unit) => unit.name).join(", ")} ·{" "}
              {filters && !data
                ? t("territoryInspector.checkingIdentities")
                : t("territoryInspector.distinctBotanicalIdentities", {
                    value: data?.total ?? local.length,
                  })}{" "}
              ·{" "}
              {match === "any"
                ? t("territoryInspector.union")
                : t("territoryInspector.intersection")}
            </p>
            <p className="field-help">
              {t("territoryInspector.drawingCoverageMayDeriveFrom")}
            </p>
            <DirectorySearch
              id="native-inspector-search"
              label={t("territoryInspector.findMatchingIdentitiesOnThis")}
              value={search}
              onChange={setSearch}
              placeholder={t("territoryInspector.filterTheseResults")}
            />
            {current?.failed ? (
              <div role="alert">
                <p>{t("territoryInspector.couldNotLoadTerritoryIdentities")}</p>
                <button
                  type="button"
                  onClick={() => {
                    setAttempt((value) => value + 1);
                  }}
                >
                  {t("territoryInspector.retryTerritoryIdentities")}
                </button>
              </div>
            ) : !items ? (
              <p>{t("territoryInspector.loadingMatchingIdentities")}</p>
            ) : (
              <ul className="native-inspector-identities">
                {visible?.map((identity) => (
                  <li key={identity.id}>
                    <RecordVisual
                      kind="identity"
                      compact
                      identity={identity}
                      label={identity.display_label}
                      className="native-inspector-identity__photo"
                    />
                    <a href={`#/identities/${identity.id}?tab=reference`}>
                      <BotanicalName
                        label={identity.display_label}
                        scientificName={identity.scientific_name}
                      />
                    </a>
                    {identity.common_name && (
                      <span>{identity.common_name}</span>
                    )}
                    <small>
                      {identity.representation === "living"
                        ? t("territoryInspector.living")
                        : identity.representation === "current"
                          ? t("territoryInspector.current")
                          : t("territoryInspector.historical")}{" "}
                      {t("territoryInspector.collectionRecords")}
                    </small>
                    {data ? (
                      (
                        data.items.find((item) => item.id === identity.id)
                          ?.matching_territories ?? []
                      ).map((unit) => (
                        <small key={unit.source_code}>
                          {unit.name}:{" "}
                          {unit.exact_recorded
                            ? t(
                                "territoryInspector.explicitCountryTerritoryRecord",
                              )
                            : t("territoryInspector.drawingCoverageOnly")}
                          {unit.broad_recorded_places.length > 0 &&
                            t("territoryInspector.broadRecord", {
                              join: unit.broad_recorded_places.join(", "),
                            })}
                        </small>
                      ))
                    ) : (
                      <small>
                        {t("territoryInspector.drawingCoverage", {
                          join: selected
                            .filter((unit) =>
                              unit.identity_ids?.includes(identity.id),
                            )
                            .map((unit) => unit.name)
                            .join(", "),
                        })}
                      </small>
                    )}
                    {evidence && (
                      <button
                        type="button"
                        className="button--quiet"
                        onClick={() => {
                          evidence(identity.id);
                        }}
                      >
                        {t("territoryInspector.recordedPlacesFor", {
                          display_label: identity.display_label,
                        })}
                      </button>
                    )}
                  </li>
                ))}
                {visible?.length === 0 && (
                  <li>{t("territoryInspector.noMatchingIdentitiesInThese")}</li>
                )}
              </ul>
            )}
            {data && data.total > 50 && (
              <nav
                className="actions"
                aria-label={t("territoryInspector.territoryIdentityPages")}
              >
                <button
                  type="button"
                  disabled={!offset}
                  onClick={() => {
                    setOffset(offset - 50);
                  }}
                >
                  {t("territoryInspector.previous")}
                </button>
                <span>
                  {t("territoryInspector.page", {
                    value: String(offset / 50 + 1),
                  })}
                </span>
                <button
                  type="button"
                  disabled={offset + 50 >= data.total || offset >= 100000}
                  onClick={() => {
                    setOffset(offset + 50);
                  }}
                >
                  {t("territoryInspector.next")}
                </button>
              </nav>
            )}
          </>
        ) : (
          <p className="field-help">
            {comparisonIds || scopeLabel
              ? t("territoryInspector.choosePlacesAboveOrOn")
              : t("territoryInspector.clickShadedTerritoriesOnThe")}
          </p>
        )}
      </section>
    </aside>
  );
}
