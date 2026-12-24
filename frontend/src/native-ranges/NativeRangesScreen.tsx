import { WriteOnly } from "../components/WriteOnly";
import "../geography/geography.css";
import { PageFrame } from "../components/PageFrame";
import { geographyPageMeta } from "../geography/routes";
import { ActionLink, ActionButton } from "../components/Action";
import {
  DirectoryFilterSelect,
  DirectoryTools,
} from "../components/DirectoryTools";
import { TaskDialog } from "../components/TaskDialog";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import {
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import { SavedViews } from "../saved-views/SavedViews";
import {
  directoryState,
  recordCategories,
  type RecordCategory,
} from "../saved-views/state";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import {
  getNativeOverview,
  getNativeComparison,
  getNativeSelection,
  listNativeIdentities,
  listTerritoryIdentities,
  type Overview,
  type SelectedRanges,
  type Filters,
  type PlaceCoverage,
  type RangeIdentity,
  type RangePlace,
} from "./api";
import { loadGeometry, mapCoverage, rangeGeometry } from "./geometry";
import {
  NativeCoverageMap,
  type GeometryState,
  type TerritorySelection,
} from "./NativeCoverageMap";
import { reconcileColors } from "./comparison";
import { MapFrame, MapMessage, MapPanel } from "../maps/MapFrame";
import { MapMetrics } from "../maps/MapMetrics";
import { MapSwitch } from "../maps/MapSwitch";
import { MapWorkspace } from "../maps/MapWorkspace";
import { HoverPhotoStrip, HoverPhotosToggle } from "../maps/HoverPhotos";
import { useHoverPhotos } from "../maps/useHoverPhotos";
import "./native-ranges.css";
import { getT } from "../i18n";
import { nativeRangesCatalog } from "../i18n/catalogs/nativeRanges";
const t = getT(nativeRangesCatalog);

const scopes = [
  { value: "all", label: t("nativeRangesScreen.allRepresented") },
  { value: "living", label: t("nativeRangesScreen.living") },
  { value: "current", label: t("nativeRangesScreen.current") },
  { value: "historical", label: t("nativeRangesScreen.historical") },
] as const;

function useLocalRead<T>(
  read: (
    signal: AbortSignal,
    capability: ProtectedRequestCapability,
  ) => Promise<T>,
) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    read: typeof read;
    attempt: number;
    data?: T;
    error?: "missing" | "failed";
  } | null>(null);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void read(controller.signal, capability)
        .then((data) => {
          if (!controller.signal.aborted) setResult({ read, attempt, data });
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || isExpectedAuthCancellation(error))
            return;
          if (error instanceof ApiError && error.status === 401)
            sessionExpired();
          else
            setResult({
              read,
              attempt,
              error:
                error instanceof ApiError && error.status === 404
                  ? "missing"
                  : "failed",
            });
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [authorized, capability, read, attempt, sessionExpired]);
  const current =
    result?.read === read && result.attempt === attempt ? result : null;
  return {
    data: current?.data,
    error: current?.error,
    retry: () => {
      setAttempt((value) => value + 1);
    },
  };
}

function ReadError({ retry, label }: { retry: () => void; label: string }) {
  return (
    <div role="alert" className="notice notice--error">
      <p>{t("nativeRangesScreen.couldNotLoad", { label })}</p>
      <button type="button" onClick={retry}>
        {t("nativeRangesScreen.retry", { label })}
      </button>
    </div>
  );
}

function Pages({
  offset,
  total,
  onChange,
  label,
}: {
  offset: number;
  total: number;
  onChange: (offset: number) => void;
  label: string;
}) {
  if (offset === 0 && total <= 50) return null;
  return (
    <nav className="actions native-pages" aria-label={label}>
      <button
        type="button"
        className="button--secondary"
        disabled={offset === 0}
        onClick={() => {
          onChange(Math.max(0, offset - 50));
        }}
      >
        {t("nativeRangesScreen.previous")}
      </button>
      <span>
        {t("nativeRangesScreen.page", {
          value: String(Math.floor(offset / 50) + 1),
        })}
      </span>
      <button
        type="button"
        className="button--secondary"
        disabled={offset + 50 >= total || offset >= 100000}
        onClick={() => {
          onChange(offset + 50);
        }}
      >
        {t("nativeRangesScreen.next")}
      </button>
    </nav>
  );
}

function Representation({
  identity,
  compact = false,
}: {
  identity: RangeIdentity;
  compact?: boolean;
}) {
  return (
    <span className="native-representation">
      <strong>
        {identity.representation === "living"
          ? t("nativeRangesScreen.living")
          : identity.representation === "current"
            ? t("nativeRangesScreen.current")
            : t("nativeRangesScreen.historical")}
      </strong>
      {!compact && (
        <span>
          {t("nativeRangesScreen.currentRetainedRecords", {
            current_records: String(identity.current_records),
            retained_records: identity.retained_records,
          })}
        </span>
      )}
    </span>
  );
}

function IdentityBrowser({
  filters,
  selectedIds,
  select,
}: {
  filters: Filters;
  selectedIds: string[];
  select: (id: string) => void;
}) {
  const [offset, setOffset] = useState(0);
  const read = useCallback(
    (signal: AbortSignal, capability: ProtectedRequestCapability) =>
      listNativeIdentities(filters, offset, capability, signal),
    [filters, offset],
  );
  const query = useLocalRead(read);
  return (
    <section
      className="native-browser"
      aria-labelledby="native-identities-title"
    >
      <h3 id="native-identities-title" className="sr-only">
        {t("nativeRangesScreen.representedSpecies")}
      </h3>
      {selectedIds.length >= 5 && (
        <p role="status" className="field-help">
          {t("nativeRangesScreen.selectionLimitReachedRemoveA")}
        </p>
      )}
      {query.error ? (
        <ReadError
          retry={query.retry}
          label={t("nativeRangesScreen.representedSpeciesLowercase")}
        />
      ) : !query.data ? (
        <p role="status">{t("nativeRangesScreen.loadingRepresentedSpecies")}</p>
      ) : (
        <>
          <p className="directory-results" role="status">
            {t("nativeRangesScreen.representedIdentities", {
              total: query.data.total,
            })}
          </p>
          {!query.data.items.length ? (
            <p className="empty-state">
              {t("nativeRangesScreen.noRepresentedIdentitiesMatchThese")}
            </p>
          ) : (
            <ul className="native-identities">
              {query.data.items.map((identity) => (
                <li key={identity.id}>
                  <label className="native-identity">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(identity.id)}
                      disabled={
                        selectedIds.length >= 5 &&
                        !selectedIds.includes(identity.id)
                      }
                      onChange={() => {
                        select(identity.id);
                      }}
                    />
                    <span className="native-identity-content">
                      <strong>
                        <BotanicalName
                          label={identity.display_label}
                          scientificName={identity.scientific_name}
                        />
                      </strong>
                      {identity.common_name && (
                        <span>{identity.common_name}</span>
                      )}
                      <Representation identity={identity} compact />
                      <small>
                        {identity.native_range_count
                          ? t("nativeRangesScreen.recordedNativeRangePlaces", {
                              count: identity.native_range_count,
                            })
                          : t(
                              "nativeRangesScreen.noStructuredNativeRangeRecorded",
                            )}
                        {selectedIds.includes(identity.id)
                          ? t("nativeRangesScreen.selected")
                          : ""}
                      </small>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <Pages
            offset={offset}
            total={query.data.total}
            onChange={setOffset}
            label={t("nativeRangesScreen.representedSpeciesPages")}
          />
        </>
      )}
    </section>
  );
}

function RangeList({
  places,
  geometry,
  overview = false,
}: {
  places: (RangePlace | PlaceCoverage)[];
  geometry: GeometryState;
  overview?: boolean;
}) {
  return (
    <ul className="native-recorded-places">
      {places.map((place) => {
        const broad =
          place.place_kind === "canonical" &&
          place.source_code_type === "un_m49";
        const mapping =
          "data" in geometry ? rangeGeometry(place, geometry.data) : null;
        const unavailable =
          place.place_kind === "custom" ||
          !["un_m49", "iso_3166_1_alpha_2"].includes(
            place.source_code_type ?? "",
          );
        return (
          <li key={place.id}>
            <div className="native-place-heading">
              <strong>{place.name}</strong>
              {overview && "identity_count" in place && (
                <span>
                  {t("nativeRangesScreen.identities", {
                    count: place.identity_count,
                  })}
                </span>
              )}
            </div>
            <small>{place.display_path}</small>
            <span className="field-help">
              {place.place_kind === "custom"
                ? t("nativeRangesScreen.customRecordedPlace")
                : broad
                  ? t("nativeRangesScreen.broadRecordedRange")
                  : t("nativeRangesScreen.recordedTerritoryNamedArea")}{" "}
              ·{" "}
              {unavailable || (mapping && !mapping.codes.length)
                ? t("nativeRangesScreen.mapBoundaryUnavailable")
                : mapping
                  ? mapping.missing.length
                    ? t("nativeRangesScreen.partialMapOfTerritoryBoundaries", {
                        length: mapping.codes.length,
                        value: mapping.codes.length + mapping.missing.length,
                      })
                    : t("nativeRangesScreen.mapBoundaryAvailable")
                  : geometry.status === "error"
                    ? t("nativeRangesScreen.mapBoundariesUnavailableWhileThe")
                    : t("nativeRangesScreen.checkingLocalMapBoundaries")}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

interface MapProps {
  territorySelection?: TerritorySelection;
  geometry: GeometryState;
  retryGeometry: () => void;
  hoverPhotos?: boolean;
}

/** Covers of the identities native to one hovered territory (first page, debounced). */
function TerritoryPhotos({
  code,
  filters,
}: {
  code: string;
  filters: Filters;
}) {
  const read = useCallback(
    (signal: AbortSignal, capability: ProtectedRequestCapability) =>
      listTerritoryIdentities(
        filters,
        [code],
        "any",
        undefined,
        0,
        capability,
        signal,
      ),
    [code, filters],
  );
  const query = useLocalRead(read);
  if (query.error) return null;
  if (!query.data)
    return <small>{t("nativeRangesScreen.loadingPhotos")}</small>;
  return (
    <HoverPhotoStrip identities={query.data.items} total={query.data.total} />
  );
}
function revealDetails(element: HTMLElement | null) {
  if (!element) return;
  element.focus();
  element.scrollIntoView({ block: "start" });
}

/** The map's place while there is no map to draw. */
function RangeMessage({ children }: { children: ReactNode }) {
  return (
    <MapFrame label={t("nativeRangesScreen.nativeRangeMap")}>
      <MapMessage>{children}</MapMessage>
    </MapFrame>
  );
}

function RecordedEvidence({
  filters,
  geometry,
  id,
}: {
  filters: Filters;
  geometry: GeometryState;
  id?: string;
}) {
  const [offset, setOffset] = useState(0);
  const read = useCallback(
    (
      signal: AbortSignal,
      capability: ProtectedRequestCapability,
    ): Promise<Overview | SelectedRanges> =>
      id
        ? getNativeSelection(id, filters, offset, capability, signal)
        : getNativeOverview(filters, offset, capability, signal),
    [id, filters, offset],
  );
  const query = useLocalRead<Overview | SelectedRanges>(read);
  if (query.error)
    return (
      <ReadError
        retry={query.retry}
        label={t("nativeRangesScreen.recordedPlacesLowercase")}
      />
    );
  if (!query.data)
    return <p role="status">{t("nativeRangesScreen.loadingRecordedPlaces")}</p>;
  const places = "ranges" in query.data ? query.data.ranges : query.data.places;
  const total =
    "total" in query.data ? query.data.total : query.data.places_total;
  return (
    <>
      <h4>
        {id
          ? t("nativeRangesScreen.recordedNativeRange")
          : t("nativeRangesScreen.exactRecordedPlaces")}{" "}
        · {total} {id ? t("nativeRangesScreen.places", { count: total }) : ""}
      </h4>
      <p className="field-help">
        {t("nativeRangesScreen.explicitBroadPreciseAndCustom")}
      </p>
      <RangeList places={places} geometry={geometry} overview={!id} />
      <Pages
        offset={offset}
        total={total}
        onChange={setOffset}
        label={
          id
            ? t("nativeRangesScreen.selectedNativeRangePages")
            : t("nativeRangesScreen.recordedPlacePages")
        }
      />
    </>
  );
}

type OverviewQuery = ReturnType<typeof useLocalRead<Overview>>;

/** The collection's key numbers; they describe the filtered collection in both modes. */
function OverviewMetrics({
  overview,
  failed,
  geometry,
  choose,
  showCoverage,
  showPlaces,
}: {
  overview?: Overview;
  failed: boolean;
  geometry: GeometryState;
  choose: (withRange?: boolean) => void;
  /** Only By place shows the whole collection's territories and recorded places. */
  showCoverage?: () => void;
  showPlaces?: () => void;
}) {
  const mapped =
    overview && "data" in geometry
      ? mapCoverage(overview.territories, geometry.data)
      : null;
  return (
    <MapMetrics
      label={t("nativeRangesScreen.nativeRangeCoverageSummary")}
      failed={failed}
      items={[
        {
          label: t("nativeRangesScreen.representedIdentitiesPlain"),
          value: overview?.represented,
          context: t("nativeRangesScreen.browseSpecies"),
          onClick: () => {
            choose();
          },
        },
        {
          label: t("nativeRangesScreen.withNativeRange"),
          value: overview?.with_range,
          context: t("nativeRangesScreen.browseRangedSpecies"),
          onClick: () => {
            choose(true);
          },
        },
        {
          label: t("nativeRangesScreen.withoutNativeRange"),
          value: overview?.without_range,
          context: t("nativeRangesScreen.notRecorded"),
        },
        {
          label: t("nativeRangesScreen.mappedTerritories"),
          value: mapped
            ? mapped.available.length
            : geometry.status === "error"
              ? "—"
              : undefined,
          context: mapped
            ? t("nativeRangesScreen.territoriesWithoutBoundary", {
                count: mapped.unavailable.length,
              })
            : geometry.status === "error"
              ? t("nativeRangesScreen.boundariesUnavailable")
              : failed
                ? t("nativeRangesScreen.unavailable")
                : t("nativeRangesScreen.checkingBoundaries"),
          onClick: mapped?.available.length ? showCoverage : undefined,
        },
        {
          label: t("nativeRangesScreen.exactRecordedPlaces"),
          value: overview?.places_total,
          context: overview
            ? overview.places_total
              ? t("nativeRangesScreen.broadPreciseAndCustom")
              : t("nativeRangesScreen.noRecordedPlaces")
            : failed
              ? t("nativeRangesScreen.unavailable")
              : "…",
          onClick: overview?.places_total ? showPlaces : undefined,
        },
      ]}
    />
  );
}

function OverviewPanel({
  territorySelection,
  filters,
  geometry,
  retryGeometry,
  query,
  coverageRef,
  placesRef,
  hoverPhotos = false,
}: MapProps & {
  filters: Filters;
  query: OverviewQuery;
  coverageRef: RefObject<HTMLDivElement | null>;
  placesRef: RefObject<HTMLButtonElement | null>;
}) {
  const overview = query.data;
  if (query.error)
    return (
      <RangeMessage>
        <ReadError
          retry={query.retry}
          label={t("nativeRangesScreen.collectionOverview")}
        />
      </RangeMessage>
    );
  if (!overview)
    return (
      <RangeMessage>
        <p role="status">{t("nativeRangesScreen.loadingCollectionOverview")}</p>
      </RangeMessage>
    );
  if (overview.represented === 0 || overview.with_range === 0)
    return (
      <RangeMessage>
        <p role="status">
          {overview.represented === 0
            ? t("nativeRangesScreen.noRepresentedIdentitiesMatchThis")
            : t("nativeRangesScreen.noneOfTheseRepresentedIdentities")}
        </p>
      </RangeMessage>
    );
  return (
    <>
      <h3 className="sr-only">
        {t("nativeRangesScreen.collectionOverviewCapitalized")}
      </h3>
      <NativeCoverageMap
        hoverPhotos={hoverPhotos}
        territoryPhotos={(code) => (
          <TerritoryPhotos code={code} filters={filters} />
        )}
        territorySelection={territorySelection}
        territories={overview.territories}
        geometry={geometry}
        retry={retryGeometry}
        coverageRef={coverageRef}
        filters={filters}
        evidenceRef={placesRef}
        evidence={<RecordedEvidence filters={filters} geometry={geometry} />}
      />
    </>
  );
}

function SelectedPanel({
  territorySelection,
  id,
  filters,
  geometry,
  retryGeometry,
  colors,
  remove,
  evidenceOnly = false,
  hoverPhotos = false,
}: MapProps & {
  id: string;
  filters: Filters;
  colors?: Record<string, string>;
  remove?: (id: string) => void;
  evidenceOnly?: boolean;
}) {
  const read = useCallback(
    (signal: AbortSignal, capability: ProtectedRequestCapability) =>
      getNativeSelection(id, filters, 0, capability, signal),
    [id, filters],
  );
  const query = useLocalRead(read);
  const place = (content: ReactNode) =>
    evidenceOnly ? content : <RangeMessage>{content}</RangeMessage>;
  if (query.error === "missing")
    return place(
      <div role="alert" className="notice">
        <p>{t("nativeRangesScreen.theSelectedIdentityIsMissing")}</p>
        <p className="field-help">
          {t("nativeRangesScreen.selectedIdentity", { id })}
        </p>
      </div>,
    );
  if (query.error)
    return place(
      <ReadError
        retry={query.retry}
        label={t("nativeRangesScreen.selectedSpecies")}
      />,
    );
  if (!query.data)
    return place(
      <p role="status">{t("nativeRangesScreen.loadingSelectedSpecies")}</p>,
    );
  const { identity, territories, total } = query.data;
  const recorded = (
    <RecordedEvidence filters={filters} geometry={geometry} id={id} />
  );
  if (evidenceOnly)
    return (
      <section>
        <h3>
          <BotanicalName
            label={identity.display_label}
            scientificName={identity.scientific_name}
          />
        </h3>
        {recorded}
        <WriteOnly>
          <ActionLink icon="edit" href={`#/identities/${id}?tab=native-range`}>
            {t("nativeRangesScreen.editRecordedRange")}
          </ActionLink>
        </WriteOnly>
      </section>
    );
  return (
    <>
      {!identity.matches_scope || !identity.matches_filters ? (
        <RangeMessage>
          <p role="status">
            {t("nativeRangesScreen.theSelectedIdentityNoLonger")}
          </p>
        </RangeMessage>
      ) : total === 0 ? (
        <RangeMessage>
          <div role="status">
            <h4>{t("nativeRangesScreen.noStructuredNativeRangeRecorded")}</h4>
            <p>{t("nativeRangesScreen.useEditRecordedRangeTo")}</p>
          </div>
        </RangeMessage>
      ) : (
        <NativeCoverageMap
          hoverPhotos={hoverPhotos}
          territorySelection={territorySelection}
          territories={territories}
          geometry={geometry}
          selected
          retry={retryGeometry}
          filters={filters}
          identities={[identity]}
          comparisonIds={[id]}
          colors={colors}
          remove={remove}
          evidence={recorded}
        />
      )}
      <MapPanel selection>
        <section
          className="map-panel-selected"
          aria-label={t("nativeRangesScreen.selectedSpeciesCapitalized")}
        >
          <p className="map-panel-selected__eyebrow">
            {t("nativeRangesScreen.selectedSpeciesCapitalized")}
          </p>
          <h3>
            <BotanicalName
              label={identity.display_label}
              scientificName={identity.scientific_name}
            />
          </h3>
          {identity.common_name && <p>{identity.common_name}</p>}
          <Representation identity={identity} />
          <div className="actions native-links">
            <a href={`#/identities/${id}?tab=reference`}>
              {t("nativeRangesScreen.botanicalIdentityDetails")}
            </a>
            <WriteOnly>
              <ActionLink
                icon="edit"
                href={`#/identities/${id}?tab=native-range`}
              >
                {t("nativeRangesScreen.editRecordedRange")}
              </ActionLink>
            </WriteOnly>
            <a href={`#/species-distribution?identity=${id}`}>
              {t("nativeRangesScreen.viewOccurrenceDistribution")}
            </a>
          </div>
        </section>
      </MapPanel>
    </>
  );
}

function ComparisonPanel({
  territorySelection,
  ids,
  filters,
  geometry,
  retryGeometry,
  remove,
  only,
  colors,
  hoverPhotos = false,
}: MapProps & {
  ids: string[];
  filters: Filters;
  remove: (id: string) => void;
  only: (id: string) => void;
  colors?: Record<string, string>;
}) {
  const read = useCallback(
    (signal: AbortSignal, capability: ProtectedRequestCapability) =>
      getNativeComparison(ids, filters, capability, signal),
    [ids, filters],
  );
  const query = useLocalRead(read);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  if (query.error)
    return (
      <RangeMessage>
        <ReadError
          retry={query.retry}
          label={t("nativeRangesScreen.selectedSpeciesComparison")}
        />
      </RangeMessage>
    );
  if (!query.data)
    return (
      <RangeMessage>
        <p role="status">
          {t("nativeRangesScreen.loadingSelectedSpeciesComparison")}
        </p>
      </RangeMessage>
    );
  const { identities, missing_ids, territories } = query.data;
  const labels = new Map(
    identities.map((identity) => [identity.id, identity.display_label]),
  );
  const contributors = Object.fromEntries(
    territories.map((unit) => [
      unit.id,
      unit.identity_ids.map((id) => labels.get(id) ?? id),
    ]),
  );
  return (
    <>
      <h3 className="sr-only">
        {t("nativeRangesScreen.selectedSpeciesComparisonCapitalized")}
      </h3>
      <NativeCoverageMap
        hoverPhotos={hoverPhotos}
        territorySelection={territorySelection}
        territories={territories}
        contributors={contributors}
        geometry={geometry}
        retry={retryGeometry}
        filters={filters}
        identities={identities}
        comparisonIds={ids}
        colors={ids.length <= 5 ? colors : undefined}
        remove={remove}
        showEvidence={setEvidenceId}
      />
      <MapPanel selection>
        <section className="map-panel-selected">
          {ids.length > 5 && (
            <p role="status" className="notice">
              {t("nativeRangesScreen.thisSavedSelectionContainsIdentities", {
                length: ids.length,
              })}
            </p>
          )}
          <p className="field-help">
            {t("nativeRangesScreen.eachTerritoryCountsDistinctSelected")}
          </p>
          {missing_ids.map((id) => (
            <p key={id}>
              {t("nativeRangesScreen.missingOrNoLongerRepresented", { id })}{" "}
              <button
                type="button"
                onClick={() => {
                  remove(id);
                }}
              >
                {t("nativeRangesScreen.remove", { id })}
              </button>
            </p>
          ))}
          {identities.length === 1 && (
            <button
              type="button"
              className="button--quiet"
              onClick={() => {
                only(identities[0].id);
              }}
            >
              {t("nativeRangesScreen.viewOnly", {
                display_label: identities[0].display_label,
              })}
            </button>
          )}
        </section>
      </MapPanel>
      {evidenceId && (
        <TaskDialog
          title={t("nativeRangesScreen.recordedNativeRangeEvidence")}
          className="native-evidence-dialog"
          dismissOnBackdrop
          onClose={() => {
            setEvidenceId(null);
          }}
        >
          <ActionButton
            variant="secondary"
            type="button"
            onClick={() => {
              setEvidenceId(null);
            }}
          >
            {t("nativeRangesScreen.done")}
          </ActionButton>
          <SelectedPanel
            id={evidenceId}
            filters={filters}
            geometry={geometry}
            retryGeometry={retryGeometry}
            evidenceOnly
          />
        </TaskDialog>
      )}
    </>
  );
}

const categoryLabels: Record<RecordCategory, string> = {
  seed_lot: t("nativeRangesScreen.seeds"),
  sowing: t("nativeRangesScreen.sowings"),
  plant: t("nativeRangesScreen.plants"),
  plant_group: t("nativeRangesScreen.plantGroups"),
  stored_material: t("nativeRangesScreen.storedMaterial"),
  vegetative_lot: t("nativeRangesScreen.vegetativeLots"),
  propagation_attempt: t("nativeRangesScreen.rootingAttempts"),
};

export function NativeRangesScreen() {
  const [territoryCodes, setTerritoryCodes] = useState<string[]>([]);
  const territorySelection = {
    codes: territoryCodes,
    onChange: setTerritoryCodes,
  };
  const [navigation, setNavigation] = useState(0);
  const reset = useCallback(() => {
    setNavigation((value) => value + 1);
    setTerritoryCodes([]);
  }, []);
  const view = useDirectoryView("native_ranges", reset);
  const {
    q,
    scope,
    mode,
    identity: selectedIds,
    withRange,
    record,
  } = view.state;
  const [colorState, setColorState] = useState<{
    ids: string;
    colors: Record<string, string>;
  }>({ ids: "", colors: {} });
  const colorKey = selectedIds.join(",");
  if (colorState.ids !== colorKey)
    setColorState({
      ids: colorKey,
      colors: reconcileColors(selectedIds, colorState.colors),
    });
  const colors = colorState.colors;
  const filters = useMemo(
    () => ({ q, scope, withRange, record }),
    [q, scope, withRange, record],
  );
  const [geometryAttempt, setGeometryAttempt] = useState(0);
  const [geometryResult, setGeometryResult] = useState<{
    attempt: number;
    state: GeometryState;
  } | null>(null);
  const geometry: GeometryState =
    geometryResult?.attempt === geometryAttempt
      ? geometryResult.state
      : { status: "loading" };
  const speciesMode = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    void loadGeometry()
      .then((data) => {
        if (active)
          setGeometryResult({
            attempt: geometryAttempt,
            state: { status: "ready", data },
          });
      })
      .catch(() => {
        if (active)
          setGeometryResult({
            attempt: geometryAttempt,
            state: { status: "error" },
          });
      });
    return () => {
      active = false;
    };
  }, [geometryAttempt]);
  const retryGeometry = () => {
    setGeometryAttempt((value) => value + 1);
  };
  const queryKey = JSON.stringify([q, scope, withRange, record, navigation]);
  const rawIds = new URLSearchParams(
    window.location.hash.split("?", 2)[1],
  ).getAll("identity");
  const invalidSelection =
    rawIds.length > 0 && !directoryState("native_ranges", { identity: rawIds });
  const remove = (id: string) => {
    view.update(
      "identity",
      selectedIds.filter((value) => value !== id),
    );
    speciesMode.current?.focus();
  };
  const [chooserOpen, setChooserOpen] = useState(false);
  const chooserTrigger = useRef<HTMLButtonElement>(null);
  const chooserInvoker = useRef<HTMLElement | null>(null);
  const closeChooser = () => {
    setChooserOpen(false);
    // A filter or selection can replace the KPI that opened the dialog.
    requestAnimationFrame(() => {
      if (chooserInvoker.current?.isConnected) return;
      // In full screen the page header cannot take focus; the map's own bar can.
      const trigger = chooserTrigger.current;
      (trigger?.closest("[inert]") ? speciesMode.current : trigger)?.focus();
    });
  };
  const choose = (ranged = false) => {
    chooserInvoker.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (ranged) view.update("withRange", true);
    setChooserOpen(true);
  };
  const resetFilters = () => {
    view.replace({ ...view.state, scope: "all", record: [], withRange: false });
  };
  const [hoverPhotos, setHoverPhotos] = useHoverPhotos("native-ranges");
  const readOverview = useCallback(
    (signal: AbortSignal, capability: ProtectedRequestCapability) =>
      getNativeOverview(filters, 0, capability, signal),
    [filters],
  );
  const overviewQuery = useLocalRead<Overview>(readOverview);
  const coverageRef = useRef<HTMLDivElement>(null);
  const [panelRequest, setPanelRequest] = useState(0);
  const placesRef = useRef<HTMLButtonElement>(null);
  return (
    <section
      className="workspace geography-map native-ranges"
      aria-labelledby="geography-native-ranges-title"
    >
      <PageFrame
        {...geographyPageMeta("native-ranges")}
        directory
        description={t(
          "nativeRangesScreen.structuredBotanicalRangesDistinctFrom",
        )}
        siblings={<MapSwitch current="native-ranges" />}
        tools={
          <DirectoryTools
            name={t("nativeRangesScreen.nativeRanges")}
            search={
              <DirectorySearch
                id="native-species-search"
                label={t("nativeRangesScreen.searchSpecies")}
                hideLabel
                placeholder={t("nativeRangesScreen.scientificNameCommonNameOr")}
                value={q}
                onChange={(value) => {
                  view.update("q", Array.from(value).slice(0, 200).join(""));
                }}
              />
            }
            savedViews={
              <SavedViews surface="native_ranges" state={view.savedState} />
            }
            actions={
              <button
                type="button"
                className="button--secondary"
                ref={chooserTrigger}
                aria-haspopup="dialog"
                aria-expanded={chooserOpen}
                onClick={() => {
                  choose();
                }}
              >
                {t("nativeRangesScreen.chooseSpecies")}
              </button>
            }
            filters={
              <>
                <div className="representation-filter">
                  <DirectoryFilterSelect
                    label={t("nativeRangesScreen.collectionRepresentation")}
                    value={scope}
                    options={scopes}
                    onChange={(scope) => {
                      view.update("scope", scope);
                    }}
                  />
                </div>
                <p className="field-help">
                  {t("nativeRangesScreen.livingIncludesActivePlantsAnd")}
                </p>
                <fieldset className="native-category-filters">
                  <legend>{t("nativeRangesScreen.collectionRecords")}</legend>
                  <p className="field-help">
                    {t("nativeRangesScreen.chooseAnyRecordTypesOr")}
                  </p>
                  {recordCategories.map((category) => (
                    <label key={category}>
                      <input
                        type="checkbox"
                        checked={record.includes(category)}
                        onChange={() => {
                          view.update(
                            "record",
                            recordCategories.filter((value) =>
                              value === category
                                ? !record.includes(value)
                                : record.includes(value),
                            ),
                          );
                        }}
                      />
                      {categoryLabels[category]}
                    </label>
                  ))}
                </fieldset>
                <label className="native-range-only">
                  <input
                    type="checkbox"
                    checked={withRange}
                    onChange={(event) => {
                      view.update("withRange", event.currentTarget.checked);
                    }}
                  />
                  {t("nativeRangesScreen.withNativeRangeOnly")}
                </label>
              </>
            }
            onReset={resetFilters}
            activeFilters={[
              ...(q
                ? [
                    {
                      label: t("nativeRangesScreen.search"),
                      value: q,
                      onRemove: () => {
                        view.update("q", "");
                      },
                    },
                  ]
                : []),
              ...(scope !== "all"
                ? [
                    {
                      label: t("nativeRangesScreen.representation"),
                      value:
                        scopes.find((item) => item.value === scope)?.label ??
                        scope,
                      onRemove: () => {
                        view.update("scope", "all");
                      },
                    },
                  ]
                : []),
              ...(record.length
                ? [
                    {
                      label: t("nativeRangesScreen.records"),
                      value: record
                        .map((category) => categoryLabels[category])
                        .join(", "),
                      onRemove: () => {
                        view.update("record", []);
                      },
                    },
                  ]
                : []),
              ...(withRange
                ? [
                    {
                      label: t("nativeRangesScreen.range"),
                      value: t("nativeRangesScreen.withNativeRangeOnly"),
                      onRemove: () => {
                        view.update("withRange", false);
                      },
                    },
                  ]
                : []),
            ]}
          />
        }
      />
      {invalidSelection && (
        <p role="alert">
          {t("nativeRangesScreen.selectionCouldNotBeRestored")}
        </p>
      )}
      <OverviewMetrics
        overview={overviewQuery.data}
        failed={Boolean(overviewQuery.error)}
        geometry={geometry}
        choose={choose}
        showCoverage={
          mode === "overview"
            ? () => {
                // On a phone the panel is behind the map: show it before focusing it.
                flushSync(() => {
                  setPanelRequest((count) => count + 1);
                });
                revealDetails(coverageRef.current);
              }
            : undefined
        }
        showPlaces={
          mode === "overview"
            ? () => {
                placesRef.current?.click();
              }
            : undefined
        }
      />
      {/* By place reports this in the map's place; By species shows its own reads there. */}
      {mode === "species" && overviewQuery.error && (
        <ReadError
          retry={overviewQuery.retry}
          label={t("nativeRangesScreen.collectionOverview")}
        />
      )}
      <MapWorkspace
        label={t("nativeRangesScreen.nativeRangeMap")}
        revealPanelFor={panelRequest}
        toolbar={
          <>
            <div
              className="native-modes"
              role="group"
              aria-label={t("nativeRangesScreen.nativeRangesMode")}
            >
              <button
                type="button"
                aria-pressed={mode === "overview"}
                onClick={() => {
                  view.update("mode", "overview");
                }}
              >
                {t("nativeRangesScreen.byPlace")}
              </button>
              <button
                ref={speciesMode}
                type="button"
                aria-pressed={mode === "species"}
                onClick={() => {
                  view.update("mode", "species");
                }}
              >
                {t("nativeRangesScreen.bySpecies", {
                  length: String(selectedIds.length),
                })}
              </button>
            </div>
            {selectedIds.length > 0 && (
              <ActionButton
                icon="clear-selection"
                className="button--quiet"
                type="button"
                onClick={() => {
                  view.update("identity", []);
                  speciesMode.current?.focus();
                }}
              >
                {t("nativeRangesScreen.clearSelection")}
              </ActionButton>
            )}
          </>
        }
        options={
          <HoverPhotosToggle checked={hoverPhotos} onChange={setHoverPhotos} />
        }
        browserLabel={t("nativeRangesScreen.inspector", {
          count: territoryCodes.length,
        })}
      >
        <section
          className="native-panel"
          aria-label={
            mode === "overview"
              ? t("nativeRangesScreen.collectionNativeRangeOverview")
              : t("nativeRangesScreen.selectedSpeciesNativeRange")
          }
        >
          {mode === "overview" ? (
            <OverviewPanel
              hoverPhotos={hoverPhotos}
              key={queryKey}
              filters={filters}
              geometry={geometry}
              retryGeometry={retryGeometry}
              query={overviewQuery}
              coverageRef={coverageRef}
              placesRef={placesRef}
              territorySelection={territorySelection}
            />
          ) : selectedIds.length === 1 ? (
            <SelectedPanel
              hoverPhotos={hoverPhotos}
              key={`${queryKey}:${selectedIds[0]}`}
              id={selectedIds[0]}
              filters={filters}
              geometry={geometry}
              retryGeometry={retryGeometry}
              colors={colors}
              territorySelection={territorySelection}
              remove={remove}
            />
          ) : selectedIds.length > 1 ? (
            <ComparisonPanel
              hoverPhotos={hoverPhotos}
              key={`${queryKey}:${selectedIds.join(",")}`}
              ids={selectedIds}
              filters={filters}
              geometry={geometry}
              retryGeometry={retryGeometry}
              remove={remove}
              colors={colors}
              territorySelection={territorySelection}
              only={(id) => {
                view.update("identity", [id]);
                speciesMode.current?.focus();
              }}
            />
          ) : (
            <RangeMessage>
              <h3>{t("nativeRangesScreen.selectASpecies")}</h3>
              <p>
                {t("nativeRangesScreen.chooseARepresentedBotanicalIdentity")}
              </p>
              <button
                className="button--primary"
                type="button"
                onClick={() => {
                  choose();
                }}
              >
                {t("nativeRangesScreen.chooseSpeciesToCompare")}
              </button>
            </RangeMessage>
          )}
        </section>
      </MapWorkspace>
      {chooserOpen && (
        <TaskDialog
          title={t("nativeRangesScreen.chooseRepresentedSpecies")}
          className="native-species-dialog"
          dismissOnBackdrop
          onClose={closeChooser}
        >
          <div className="section-heading">
            <h3>{t("nativeRangesScreen.chooseSpecies")}</h3>
            <ActionButton
              variant="secondary"
              type="button"
              className="button--secondary"
              onClick={closeChooser}
            >
              {t("nativeRangesScreen.done")}
            </ActionButton>
          </div>
          <DirectorySearch
            id="native-chooser-search"
            label={t("nativeRangesScreen.findRepresentedSpecies")}
            placeholder={t("nativeRangesScreen.scientificNameCommonNameOr")}
            value={q}
            onChange={(value) => {
              view.update("q", Array.from(value).slice(0, 200).join(""));
            }}
          />
          <p className="field-help">
            {t("nativeRangesScreen.searchFiltersThisWorkspaceSelected")}
          </p>
          <p className="native-chooser-summary" role="status">
            {t("nativeRangesScreen.speciesSelectedMaximum5Color", {
              length: String(selectedIds.length),
            })}{" "}
            {selectedIds.length > 0 && (
              <button
                type="button"
                className="button--quiet"
                onClick={() => {
                  view.update("identity", []);
                }}
              >
                {t("nativeRangesScreen.clearChosenSpecies")}
              </button>
            )}
          </p>
          <IdentityBrowser
            key={queryKey}
            filters={filters}
            selectedIds={selectedIds}
            select={(id) => {
              if (!selectedIds.includes(id) && selectedIds.length >= 5) return;
              view.replace({
                ...view.state,
                identity: selectedIds.includes(id)
                  ? selectedIds.filter((value) => value !== id)
                  : [...selectedIds, id].sort(),
                mode: "species",
              });
            }}
          />
        </TaskDialog>
      )}
    </section>
  );
}
