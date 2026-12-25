import "../geography/geography.css";
import { PageFrame } from "../components/PageFrame";
import { geographyPageMeta } from "../geography/routes";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { DirectoryTools } from "../components/DirectoryTools";
import { DirectorySearch } from "../components/ReferenceUI";
import { MapFrame, MapMessage } from "../maps/MapFrame";
import { MapMetrics } from "../maps/MapMetrics";
import { MapSwitch } from "../maps/MapSwitch";
import { MapWorkspace } from "../maps/MapWorkspace";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { getCollectionProvenanceMap, type ProvenanceMapResponse } from "./api";
import { filterMapSites } from "./filter";
import { identityGroups, uniqueRecords } from "./model";
import { OriginBreakdown, type Breakdown } from "./OriginBreakdown";
import { OriginInspector } from "./OriginInspector";
import { ProvenanceMap } from "./ProvenanceMap";
import { HoverPhotoStrip, HoverPhotosToggle } from "../maps/HoverPhotos";
import { useHoverPhotos } from "../maps/useHoverPhotos";
import { getT } from "../i18n";
import { provenanceMapCatalog } from "../i18n/catalogs/provenanceMap";
const t = getT(provenanceMapCatalog);

type MapState =
  | { status: "loading" }
  | { status: "ready"; dataset: ProvenanceMapResponse }
  | { status: "error" };

export function ProvenanceMapScreen() {
  const [hoverPhotos, setHoverPhotos] = useHoverPhotos("collection-origins");
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState<MapState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const resetInspection = useCallback(() => {
    setSelectedId(null);
    setBreakdown(null);
  }, []);
  const view = useDirectoryView("provenance_map", resetInspection);
  const filters = useMemo(
    () => ({
      seedLots: view.state.seed_lots,
      plants: view.state.plants,
      cuttings: view.state.cuttings,
      identityQuery: view.state.q,
      identities: view.state.identity,
    }),
    [view.state],
  );
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getCollectionProvenanceMap(capability, controller.signal)
      .then((dataset) => {
        if (!controller.signal.aborted) setState({ status: "ready", dataset });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setState({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [attempt, authorized, capability, sessionExpired]);
  const visibleSites = useMemo(
    () =>
      state.status === "ready"
        ? filterMapSites(state.dataset.sites, filters)
        : [],
    [filters, state],
  );
  const selected = visibleSites.find(({ id }) => id === selectedId) ?? null;
  // Clear excluded selection permanently; relaxing filters must not resurrect it.
  if (selectedId && !selected) setSelectedId(null);
  const records = uniqueRecords(visibleSites);
  const identities = identityGroups(records);
  const filtered = Boolean(
    view.state.q.trim() ||
    view.state.identity.length ||
    !view.state.seed_lots ||
    !view.state.plants ||
    !view.state.cuttings,
  );
  // Every filter off but the species: then the species, not a filter, explains an empty map.
  const speciesWithoutOrigin =
    state.status === "ready" &&
    view.state.identity.length > 0 &&
    !filterMapSites(state.dataset.sites, {
      seedLots: true,
      plants: true,
      cuttings: true,
      identityQuery: "",
      identities: view.state.identity,
    }).length;
  const clearFilters = () => {
    view.replace({
      q: "",
      identity: [],
      seed_lots: true,
      plants: true,
      cuttings: true,
    });
  };
  const dataset = state.status === "ready" ? state.dataset : undefined;
  const mapLabel = t("provenanceMapScreen.collectionOriginsMap");
  const breakdownAction = (kind: Breakdown) =>
    dataset &&
    (() => {
      setBreakdown(kind);
    });
  return (
    <section
      className="workspace geography-map collection-origins"
      aria-labelledby="geography-origins-title"
    >
      <PageFrame
        {...geographyPageMeta("origins")}
        directory
        description={t(
          "provenanceMapScreen.recordedOriginsOfPhysicalCollection",
        )}
        siblings={
          <MapSwitch
            current="origins"
            species={view.state.identity}
            onClearSpecies={() => {
              view.update("identity", []);
            }}
          />
        }
        tools={
          <DirectoryTools
            name={t("provenanceMapScreen.collectionOrigins")}
            search={
              <DirectorySearch
                id="origins-query"
                label={t("provenanceMapScreen.botanicalIdentity")}
                placeholder={t("provenanceMapScreen.searchBotanicalIdentities")}
                value={view.state.q}
                onChange={(q) => {
                  view.update("q", q);
                }}
                hideLabel
              />
            }
            savedViews={
              <SavedViews surface="provenance_map" state={view.savedState} />
            }
            actions={
              <a
                className="button-link button--secondary"
                href="#/geography?mode=sites"
              >
                {t("provenanceMapScreen.manageProvenanceSites")}
              </a>
            }
            filters={
              <fieldset className="origins-categories">
                <legend>
                  {t("provenanceMapScreen.directlyLinkedRecordCategories")}
                </legend>
                <label>
                  <input
                    type="checkbox"
                    checked={view.state.seed_lots}
                    onChange={(event) => {
                      view.update("seed_lots", event.currentTarget.checked);
                    }}
                  />
                  <span>{t("provenanceMapScreen.seedLots")}</span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={view.state.plants}
                    onChange={(event) => {
                      view.update("plants", event.currentTarget.checked);
                    }}
                  />
                  <span>{t("provenanceMapScreen.plantsAndPlantGroups")}</span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={view.state.cuttings}
                    onChange={(event) => {
                      view.update("cuttings", event.currentTarget.checked);
                    }}
                  />
                  <span>{t("provenanceMapScreen.vegetativeLots")}</span>
                </label>
                <p className="field-help">
                  {t(
                    "provenanceMapScreen.includesRetainedHistoricalRecordsBotanical",
                  )}
                </p>
              </fieldset>
            }
            activeFilters={[
              ...(!view.state.seed_lots
                ? [
                    {
                      label: t("provenanceMapScreen.seedlots"),
                      value: t("provenanceMapScreen.excluded"),
                      onRemove: () => {
                        view.update("seed_lots", true);
                      },
                    },
                  ]
                : []),
              ...(!view.state.cuttings
                ? [
                    {
                      label: t("provenanceMapScreen.vegetativeLots"),
                      value: t("provenanceMapScreen.excluded"),
                      onRemove: () => {
                        view.update("cuttings", true);
                      },
                    },
                  ]
                : []),
              ...(!view.state.plants
                ? [
                    {
                      label: t("provenanceMapScreen.plantsAndPlantgroups"),
                      value: t("provenanceMapScreen.excluded"),
                      onRemove: () => {
                        view.update("plants", true);
                      },
                    },
                  ]
                : []),
            ]}
            onReset={() => {
              view.replace({
                ...view.state,
                seed_lots: true,
                plants: true,
                cuttings: true,
              });
            }}
          />
        }
      />
      <MapMetrics
        label={t("provenanceMapScreen.collectionOriginCounts")}
        failed={state.status === "error"}
        items={[
          {
            label: t("provenanceMapScreen.mappedSites"),
            value: dataset && visibleSites.length,
            context: filtered
              ? t("provenanceMapScreen.ofTotalFiltered", {
                  length: String(dataset?.sites.length ?? "…"),
                })
              : t("provenanceMapScreen.allMappedSites"),
            onClick: breakdownAction("sites"),
          },
          {
            label: t("provenanceMapScreen.directlyLinkedRecords"),
            value: dataset && records.length,
            context: filtered
              ? t("provenanceMapScreen.filteredMappedSites")
              : t("provenanceMapScreen.atMappedSites"),
            onClick: breakdownAction("records"),
          },
          {
            label: t("provenanceMapScreen.botanicalIdentities"),
            value: dataset && identities.length,
            context: filtered
              ? t("provenanceMapScreen.filteredMappedSites")
              : t("provenanceMapScreen.atMappedSites"),
            onClick: breakdownAction("identities"),
          },
          {
            label: t("provenanceMapScreen.withoutCoordinates"),
            value: dataset?.coordinate_less_sites,
            context: t("provenanceMapScreen.allSitesGeography"),
            href: "#/geography?mode=sites",
          },
        ]}
      />
      <MapWorkspace
        label={mapLabel}
        showStyleControl
        options={
          <HoverPhotosToggle checked={hoverPhotos} onChange={setHoverPhotos} />
        }
        browserLabel={t("provenanceMapScreen.inspector")}
        browser={
          dataset &&
          dataset.sites.length > 0 && (
            <OriginInspector
              key={visibleSites.map(({ id }) => id).join(",")}
              sites={visibleSites}
              selected={selected}
              onSelect={setSelectedId}
              onClear={() => {
                setSelectedId(null);
              }}
            />
          )
        }
      >
        {!dataset ? (
          <MapFrame label={mapLabel}>
            <MapMessage>
              {state.status === "error" ? (
                <div className="notice notice--error" role="alert">
                  <p>
                    {t("provenanceMapScreen.florabaseCouldNotLoadCollection")}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setState({ status: "loading" });
                      setAttempt(attempt + 1);
                    }}
                  >
                    {t("provenanceMapScreen.retry")}
                  </button>
                </div>
              ) : (
                <p role="status">
                  {t("provenanceMapScreen.loadingCollectionOrigins")}
                </p>
              )}
            </MapMessage>
          </MapFrame>
        ) : dataset.sites.length === 0 ? (
          <MapFrame label={mapLabel}>
            <MapMessage>
              <h3>
                {dataset.total_provenance_sites === 0
                  ? t("provenanceMapScreen.noProvenanceSitesRecorded")
                  : t("provenanceMapScreen.noProvenanceSitesHaveCoordinates")}
              </h3>
              <p>
                {dataset.total_provenance_sites === 0
                  ? t("provenanceMapScreen.addARecordedOriginThrough")
                  : t("provenanceMapScreen.sitesWithoutCoordinatesRemainValid")}
              </p>
              <a href="#/geography?mode=sites">
                {t("provenanceMapScreen.openProvenanceSitesInGeography")}
              </a>
            </MapMessage>
          </MapFrame>
        ) : (
          <div
            className="origins-canvas"
            onKeyDown={(event) => {
              if (event.key === "Escape" && selectedId) {
                // Clearing the selection uses this Escape; full screen stays.
                event.preventDefault();
                setSelectedId(null);
              }
            }}
          >
            {visibleSites.length === 0 && (
              <div className="origins-empty" role="status">
                <h3>
                  {speciesWithoutOrigin
                    ? t("provenanceMapScreen.noOriginsForChosenSpecies", {
                        count: view.state.identity.length,
                      })
                    : t("provenanceMapScreen.noProvenanceSitesMatchThe")}
                </h3>
                <button
                  type="button"
                  className="button--secondary"
                  onClick={clearFilters}
                >
                  {t("provenanceMapScreen.clearFilters")}
                </button>
              </div>
            )}
            <ProvenanceMap
              wheelZoom
              sites={visibleSites}
              selectedId={selected?.id ?? null}
              onSelect={setSelectedId}
              label={mapLabel}
              note={t("provenanceMapScreen.recordedDirectOriginsOnlyRecord")}
              hoverContent={
                hoverPhotos
                  ? (siteId) => {
                      const site = visibleSites.find(
                        (item) => item.id === siteId,
                      );
                      const groups = site ? identityGroups(site.records) : [];
                      return (
                        <HoverPhotoStrip
                          identities={groups.map((group) => group.identity)}
                        />
                      );
                    }
                  : undefined
              }
            />
          </div>
        )}
      </MapWorkspace>
      {selected && (
        <p className="sr-only" role="status">
          {t("provenanceMapScreen.selectedSiteDirectlyLinkedRecords", {
            name: selected.name,
            total: selected.usage.total,
          })}
        </p>
      )}
      {breakdown && (
        <OriginBreakdown
          kind={breakdown}
          sites={visibleSites}
          onClose={() => {
            setBreakdown(null);
          }}
          onSelect={setSelectedId}
        />
      )}
    </section>
  );
}
