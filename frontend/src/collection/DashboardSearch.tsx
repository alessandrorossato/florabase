import { DirectorySearch } from "../components/ReferenceUI";
import { ActionButton } from "../components/Action";
import { saveSearchState } from "../saved-views/state";
import { useEffect, useRef, useState } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { TaskDialog } from "../components/TaskDialog";
import { listBotanicalIdentities } from "../botanical-identities/api";
import { botanicalIdentityChoice } from "../botanical-identities/names";
import { listGeographicPlaces } from "../geographic-places/api";
import { listLocations } from "../locations/api";
import { listProvenanceSites } from "../provenance-sites/api";
import {
  ReferencePicker,
  type ReferenceChoice,
} from "../seed-lots/ReferencePicker";
import { listSuppliers } from "../suppliers/api";
import {
  activeSearch,
  lifecycles,
  eventKinds,
  getSearch,
  readSearchState,
  searchHash,
  searchKindLabels,
  type SearchKind,
  type SearchResponse,
  type SearchState,
} from "./searchApi";
import { getT } from "../i18n";
import { collectionCatalog } from "../i18n/catalogs/collection";
const t = getT(collectionCatalog);

const labels: Record<SearchKind, string> = {
  seed_lot: t("dashboardSearch.seedLots"),
  sowing: t("dashboardSearch.sowings"),
  plant: t("dashboardSearch.plants"),
  plant_group: t("dashboardSearch.plantGroups"),
  harvest: t("dashboardSearch.harvests"),
  media_asset: t("dashboardSearch.media"),
  event: t("dashboardSearch.events"),
  botanical_identity: t("dashboardSearch.botanicalIdentities"),
  botanical_profile: t("dashboardSearch.referenceKnowledge"),
  supplier: t("dashboardSearch.suppliers"),
  order: t("dashboardSearch.orders"),
  acquisition: t("dashboardSearch.acquisitions"),
  location: t("dashboardSearch.locations"),
  geographic_place: t("dashboardSearch.geographicPlaces"),
  provenance_site: t("dashboardSearch.provenanceSites"),
};
const categories: { title: string; kinds: SearchKind[] }[] = [
  {
    title: t("dashboardSearch.collection"),
    kinds: ["seed_lot", "sowing", "plant", "plant_group", "harvest", "event"],
  },
  { title: t("dashboardSearch.media"), kinds: ["media_asset"] },
  {
    title: t("dashboardSearch.botany"),
    kinds: ["botanical_identity", "botanical_profile"],
  },
  {
    title: t("dashboardSearch.sourcing"),
    kinds: ["supplier", "order", "acquisition"],
  },
  {
    title: t("dashboardSearch.reference"),
    kinds: ["location", "geographic_place", "provenance_site"],
  },
];

interface References {
  identities: ReferenceChoice[];
  locations: ReferenceChoice[];
  suppliers: ReferenceChoice[];
  places: ReferenceChoice[];
  sites: ReferenceChoice[];
}

type ReferencesState =
  | { status: "idle" | "loading" | "error" }
  | { status: "ready"; value: References };

function mergeResults(
  previous: SearchResponse | null,
  next: SearchResponse,
): SearchResponse {
  if (!previous || next.offset === 0) return next;
  return {
    ...next,
    groups: previous.groups.map((group) => ({
      ...group,
      items: [
        ...group.items,
        ...(next.groups.find((part) => part.kind === group.kind)?.items ?? []),
      ],
    })),
  };
}

export function useDashboardSearch() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState<SearchState>(readSearchState);
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(activeSearch(readSearchState()));
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [offset, setOffset] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [references, setReferences] = useState<ReferencesState>({
    status: "idle",
  });
  const [referenceAttempt, setReferenceAttempt] = useState(0);
  const filterButton = useRef<HTMLButtonElement>(null);

  const active = activeSearch(state);
  const hasReferenceFilter = Boolean(
    state.identityId ||
    state.locationId ||
    state.supplierId ||
    state.provenancePlaceId ||
    state.provenanceSiteId,
  );

  useEffect(() => {
    const sync = () => {
      const next = readSearchState();
      setState(next);
      setOffset(0);
      setResponse(null);
      setError(false);
      setLoading(activeSearch(next));
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  useEffect(() => {
    if (!authorized || !active) return;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        void getSearch(state, offset, capability, controller.signal)
          .then((next) => {
            if (controller.signal.aborted) return;
            setResponse((current) => mergeResults(current, next));
            setLoading(false);
          })
          .catch((reason: unknown) => {
            if (controller.signal.aborted || isExpectedAuthCancellation(reason))
              return;
            if (reason instanceof ApiError && reason.status === 401)
              sessionExpired();
            else {
              setError(true);
              setLoading(false);
            }
          });
      },
      offset === 0 ? 280 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [authorized, capability, state, offset, attempt, active, sessionExpired]);

  useEffect(() => {
    if (
      !authorized ||
      (!filtersOpen && !hasReferenceFilter) ||
      references.status !== "idle"
    )
      return;
    const controller = new AbortController();
    void Promise.all([
      listBotanicalIdentities(capability, controller.signal),
      listLocations(capability, controller.signal),
      listSuppliers(capability, controller.signal),
      listGeographicPlaces(capability, controller.signal),
      listProvenanceSites(capability, controller.signal),
    ])
      .then(([identities, locations, suppliers, places, sites]) => {
        if (controller.signal.aborted) return;
        setReferences({
          status: "ready",
          value: {
            identities: identities.map((item) => botanicalIdentityChoice(item)),
            locations: locations.map((item) => ({
              id: item.id,
              label: item.display_path,
            })),
            suppliers: suppliers.map((item) => ({
              id: item.id,
              label: item.name,
            })),
            places: places.map((item) => ({
              id: item.id,
              label: item.display_path,
            })),
            sites: sites.map((item) => ({ id: item.id, label: item.name })),
          },
        });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(reason))
          return;
        if (reason instanceof ApiError && reason.status === 401)
          sessionExpired();
        else setReferences({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    filtersOpen,
    hasReferenceFilter,
    references.status,
    referenceAttempt,
    sessionExpired,
  ]);

  function apply(next: SearchState, typing = false) {
    const url = searchHash(next);
    if (url !== window.location.hash) {
      if (typing && active) window.history.replaceState(null, "", url);
      else window.history.pushState(null, "", url);
    }
    setState(next);
    setResponse(null);
    setOffset(0);
    setError(false);
    setLoading(activeSearch(next));
  }

  function update<Key extends keyof SearchState>(
    key: Key,
    value: SearchState[Key],
  ) {
    apply({ ...state, [key]: value });
  }

  function clear() {
    apply({
      ...state,
      q: "",
      kinds: [],
      identityId: "",
      lifecycle: "",
      locationId: "",
      supplierId: "",
      provenancePlaceId: "",
      provenanceSiteId: "",
      eventKind: "",
      year: "",
    });
    setFiltersOpen(false);
  }

  const singleKind = state.kinds.length === 1 ? state.kinds[0] : undefined;
  const lifecycleOptions = singleKind ? lifecycles[singleKind] : undefined;
  const filterCount =
    (state.kinds.length ? 1 : 0) +
    [
      state.identityId,
      state.lifecycle,
      state.locationId,
      state.supplierId,
      state.provenancePlaceId,
      state.provenanceSiteId,
      state.eventKind,
      state.year,
    ].filter(Boolean).length;
  const filterChips: { key: keyof SearchState; label: string }[] = [
    ...state.kinds.map((kind) => ({
      key: "kinds" as const,
      label: labels[kind],
    })),
    ...(
      [
        "identityId",
        "lifecycle",
        "locationId",
        "supplierId",
        "provenancePlaceId",
        "provenanceSiteId",
        "eventKind",
        "year",
      ] as const
    )
      .filter((key) => Boolean(state[key]))
      .map((key) => {
        const name = {
          identityId: t("dashboardSearch.identity"),
          lifecycle: t("dashboardSearch.lifecycle"),
          locationId: t("dashboardSearch.location"),
          supplierId: t("dashboardSearch.supplier"),
          provenancePlaceId: t("dashboardSearch.geographicPlace"),
          provenanceSiteId: t("dashboardSearch.provenanceSite"),
          eventKind: t("dashboardSearch.eventKind"),
          year: t("dashboardSearch.year"),
        }[key];
        const choices =
          references.status === "ready"
            ? {
                identityId: references.value.identities,
                locationId: references.value.locations,
                supplierId: references.value.suppliers,
                provenancePlaceId: references.value.places,
                provenanceSiteId: references.value.sites,
              }
            : null;
        const label =
          choices && key in choices
            ? (choices[key as keyof typeof choices].find(
                (item) => item.id === state[key],
              )?.label ?? state[key])
            : state[key];
        return { key, label: `${name}: ${label}` };
      }),
  ];

  return {
    active,
    savedState: saveSearchState(state),
    header: (
      <div className="dashboard-search-controls">
        <DirectorySearch
          id="dashboard-search"
          label={t("dashboardSearch.searchYourCollection")}
          placeholder={t("dashboardSearch.searchYourCollectionEllipsis")}
          value={state.q}
          onChange={(q) => {
            apply({ ...state, q }, true);
          }}
          hideLabel
          className="dashboard-search-field"
        />
        <ActionButton
          icon="filter"
          ref={filterButton}
          type="button"
          className="button--secondary"
          aria-expanded={filtersOpen}
          aria-haspopup="dialog"
          aria-controls={filtersOpen ? "dashboard-search-filters" : undefined}
          onClick={() => {
            setFiltersOpen((open) => !open);
          }}
        >
          {t("dashboardSearch.filters", {
            value: filterCount ? ` (${String(filterCount)})` : "",
          })}
        </ActionButton>
      </div>
    ),
    content: (
      <>
        {filtersOpen && (
          <TaskDialog
            id="dashboard-search-filters"
            title={t("dashboardSearch.searchFilters")}
            className="dashboard-filter-drawer"
            dismissOnBackdrop
            onClose={() => {
              setFiltersOpen(false);
            }}
          >
            <div className="section-heading">
              <h3>{t("dashboardSearch.filtersPlain")}</h3>
              <ActionButton
                icon="close"
                type="button"
                className="button--quiet"
                onClick={() => {
                  setFiltersOpen(false);
                  filterButton.current?.focus();
                }}
              >
                {t("dashboardSearch.close")}
              </ActionButton>
            </div>
            <div className="dashboard-drawer-fields">
              <fieldset className="dashboard-kind-filters">
                <legend>{t("dashboardSearch.recordType")}</legend>
                {categories.map((category) => (
                  <div key={category.title}>
                    <strong>{category.title}</strong>
                    {category.kinds.map((kind) => (
                      <label key={kind}>
                        <input
                          type="checkbox"
                          checked={state.kinds.includes(kind)}
                          onChange={(event) => {
                            const next = event.currentTarget.checked
                              ? [...state.kinds, kind]
                              : state.kinds.filter((item) => item !== kind);
                            apply({
                              ...state,
                              kinds: next,
                              lifecycle: "",
                              eventKind: "",
                              year: "",
                            });
                          }}
                        />
                        {labels[kind]}
                      </label>
                    ))}
                  </div>
                ))}
              </fieldset>
              <p className="dashboard-context">
                {t("dashboardSearch.filtersApplyAsYouChoose")}
              </p>
              {references.status === "idle" ||
              references.status === "loading" ? (
                <p role="status">{t("dashboardSearch.loadingFilterChoices")}</p>
              ) : null}
              {references.status === "error" && (
                <div className="notice notice--error" role="alert">
                  <p>{t("dashboardSearch.couldNotLoadFilterChoices")}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setReferences({ status: "idle" });
                      setReferenceAttempt((value) => value + 1);
                    }}
                  >
                    {t("dashboardSearch.retry")}
                  </button>
                </div>
              )}
              {references.status === "ready" && (
                <>
                  <fieldset className="dashboard-filter-group">
                    <legend>
                      {t("dashboardSearch.botanicalIdentitySourcing")}
                    </legend>
                    <ReferencePicker
                      label={t("dashboardSearch.botanicalIdentity")}
                      choices={references.value.identities}
                      value={state.identityId}
                      onChange={(id) => {
                        update("identityId", id);
                      }}
                    />
                    <ReferencePicker
                      label={t("dashboardSearch.supplier")}
                      choices={references.value.suppliers}
                      value={state.supplierId}
                      onChange={(id) => {
                        update("supplierId", id);
                      }}
                    />
                  </fieldset>
                  <fieldset className="dashboard-filter-group dashboard-filter-group--geography">
                    <legend>{t("dashboardSearch.locationGeography")}</legend>
                    <ReferencePicker
                      label={t("dashboardSearch.collectionLocation")}
                      choices={references.value.locations}
                      value={state.locationId}
                      onChange={(id) => {
                        update("locationId", id);
                      }}
                    />
                    <ReferencePicker
                      label={t("dashboardSearch.geographicProvenancePlace")}
                      choices={references.value.places}
                      value={state.provenancePlaceId}
                      onChange={(id) => {
                        update("provenancePlaceId", id);
                      }}
                    />
                    <ReferencePicker
                      label={t("dashboardSearch.provenanceSite")}
                      choices={references.value.sites}
                      value={state.provenanceSiteId}
                      onChange={(id) => {
                        update("provenanceSiteId", id);
                      }}
                    />
                    <p className="dashboard-context">
                      {t(
                        "dashboardSearch.collectionLocationIncludesDescendantsProvenance",
                      )}
                    </p>
                  </fieldset>
                </>
              )}
              <div className="dashboard-filter-details">
                {lifecycleOptions && (
                  <div className="field">
                    <label htmlFor="search-lifecycle">
                      {singleKind
                        ? labels[singleKind]
                        : t("dashboardSearch.record")}{" "}
                      {t("dashboardSearch.lifecycleLowercase")}
                    </label>
                    <select
                      id="search-lifecycle"
                      value={state.lifecycle}
                      onChange={(event) => {
                        update("lifecycle", event.currentTarget.value);
                      }}
                    >
                      <option value="">
                        {t("dashboardSearch.anyLifecycle")}
                      </option>
                      {lifecycleOptions.map((value) => (
                        <option value={value} key={value}>
                          {value.replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {singleKind === "event" && (
                  <div className="field">
                    <label htmlFor="search-event-kind">
                      {t("dashboardSearch.eventKind")}
                    </label>
                    <select
                      id="search-event-kind"
                      value={state.eventKind}
                      onChange={(event) => {
                        update("eventKind", event.currentTarget.value);
                      }}
                    >
                      <option value="">{t("dashboardSearch.anyKind")}</option>
                      {eventKinds.map((value) => (
                        <option value={value} key={value}>
                          {value.replaceAll("_", " ")}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {singleKind &&
                  [
                    "seed_lot",
                    "sowing",
                    "plant",
                    "plant_group",
                    "harvest",
                    "event",
                  ].includes(singleKind) && (
                    <div className="field">
                      <label htmlFor="search-year">
                        {singleKind === "seed_lot"
                          ? t("dashboardSearch.acquisition")
                          : singleKind === "sowing"
                            ? t("dashboardSearch.sowing")
                            : singleKind === "event" || singleKind === "harvest"
                              ? t("dashboardSearch.occurred")
                              : t("dashboardSearch.collectionEntry")}{" "}
                        {t("dashboardSearch.yearLowercase")}
                      </label>
                      <input
                        id="search-year"
                        type="number"
                        min="1"
                        max="9999"
                        value={state.year}
                        onChange={(event) => {
                          update("year", event.currentTarget.value);
                        }}
                      />
                      <small>
                        {t("dashboardSearch.recordedYearUnknownDatesDo")}
                      </small>
                    </div>
                  )}
              </div>
            </div>
            <p className="dashboard-context">
              {t("dashboardSearch.harvestFiltersUseTheExact")}
            </p>
            <div className="dashboard-drawer-actions">
              <button
                type="button"
                className="button--secondary"
                disabled={!filterCount}
                onClick={() => {
                  apply({
                    ...state,
                    kinds: [],
                    identityId: "",
                    lifecycle: "",
                    locationId: "",
                    supplierId: "",
                    provenancePlaceId: "",
                    provenanceSiteId: "",
                    eventKind: "",
                    year: "",
                  });
                }}
              >
                {t("dashboardSearch.resetFilters")}
              </button>
              <ActionButton
                variant="secondary"
                type="button"
                onClick={() => {
                  setFiltersOpen(false);
                }}
              >
                {t("dashboardSearch.done")}
              </ActionButton>
            </div>
          </TaskDialog>
        )}
        {active && (
          <section
            aria-labelledby="dashboard-search-results"
            className="dashboard-results"
          >
            <div className="dashboard-results-heading">
              <button
                type="button"
                className="dashboard-results-back"
                onClick={clear}
              >
                {t("dashboardSearch.backToDashboard")}
              </button>
              <h3 id="dashboard-search-results">
                {t("dashboardSearch.searchResults")}
              </h3>
              {!error && response && response.total > 0 && (
                <p role="status">
                  {t("dashboardSearch.matching", {
                    total: String(response.total),
                    value: t("dashboardSearch.records", {
                      count: response.total,
                    }),
                  })}
                </p>
              )}
            </div>
            {filterChips.length > 0 && (
              <div
                className="dashboard-filter-chips"
                aria-label={t("dashboardSearch.activeFilters")}
              >
                {filterChips.map((chip, index) => (
                  <button
                    type="button"
                    key={`${chip.key}-${String(index)}`}
                    onClick={() => {
                      if (chip.key === "kinds")
                        apply({
                          ...state,
                          kinds: state.kinds.filter((_, at) => at !== index),
                          lifecycle: "",
                          eventKind: "",
                          year: "",
                        });
                      else apply({ ...state, [chip.key]: "" });
                    }}
                  >
                    {t("dashboardSearch.remove", { label: chip.label })}
                  </button>
                ))}
                <button
                  type="button"
                  className="button--quiet"
                  onClick={() => {
                    apply({
                      ...state,
                      kinds: [],
                      identityId: "",
                      lifecycle: "",
                      locationId: "",
                      supplierId: "",
                      provenancePlaceId: "",
                      provenanceSiteId: "",
                      eventKind: "",
                      year: "",
                    });
                  }}
                >
                  {t("dashboardSearch.clearFilters")}
                </button>
              </div>
            )}
            {loading && !response && (
              <p role="status">
                {t("dashboardSearch.searchingYourCollection")}
              </p>
            )}
            {error && (
              <div className="notice notice--error" role="alert">
                <p>{t("dashboardSearch.searchCouldNotBeCompleted")}</p>
                <button
                  type="button"
                  onClick={() => {
                    setError(false);
                    setLoading(true);
                    setAttempt((value) => value + 1);
                  }}
                >
                  {t("dashboardSearch.retrySearch")}
                </button>
              </div>
            )}
            {!error && response?.total === 0 && (
              <div className="empty-state">
                <p>{t("dashboardSearch.noRecordsMatchThisSearch")}</p>
              </div>
            )}
            {!error && response && response.total > 0 && (
              <>
                {categories.map((category) => {
                  const groups = response.groups.filter((group) =>
                    category.kinds.includes(group.kind),
                  );
                  if (!groups.length) return null;
                  return (
                    <section
                      key={category.title}
                      className="dashboard-result-category"
                      aria-label={category.title}
                    >
                      <h4>{category.title}</h4>
                      {groups.map((group) => (
                        <section
                          key={group.kind}
                          className="dashboard-result-group"
                          aria-label={labels[group.kind]}
                        >
                          <h5>
                            {labels[group.kind]}{" "}
                            <span>
                              ·{" "}
                              {group.items.length === group.total
                                ? t("dashboardSearch.results", {
                                    count: group.total,
                                  })
                                : t("dashboardSearch.showingOf", {
                                    length: String(group.items.length),
                                    total: String(group.total),
                                  })}
                            </span>
                          </h5>
                          <ul>
                            {group.items.map((item) => {
                              const context = item.context.trim();
                              const showContext =
                                context &&
                                context.toLocaleLowerCase() !==
                                  item.title.trim().toLocaleLowerCase() &&
                                context !== searchKindLabels[item.kind] &&
                                context !== labels[item.kind] &&
                                context !== "Collection location";
                              const metadata =
                                item.kind === "botanical_identity" &&
                                showContext
                                  ? context
                                  : item.kind === "botanical_profile"
                                    ? t("dashboardSearch.botanicalProfile")
                                    : `${searchKindLabels[item.kind]}${showContext ? ` · ${context}` : ""}`;
                              return (
                                <li key={item.id}>
                                  <a
                                    href={item.href}
                                    aria-label={`${searchKindLabels[item.kind]}: ${item.title}${showContext ? `. ${context}` : ""}`}
                                  >
                                    <strong>{item.title}</strong>
                                    <span>{metadata}</span>
                                  </a>
                                </li>
                              );
                            })}
                          </ul>
                        </section>
                      ))}
                    </section>
                  );
                })}
                {response.groups.some(
                  (group) => group.items.length < group.total,
                ) && (
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={loading}
                    onClick={() => {
                      setOffset((value) => value + 20);
                      setLoading(true);
                    }}
                  >
                    {loading
                      ? t("dashboardSearch.loadingMore")
                      : t("dashboardSearch.showMoreResults")}
                  </button>
                )}
              </>
            )}
          </section>
        )}
      </>
    ),
  };
}
