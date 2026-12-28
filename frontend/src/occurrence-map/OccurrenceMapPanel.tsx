import { ActionButton } from "../components/Action";
import { ConfirmDialog } from "../components/ConfirmDialog";
import {
  lazy,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import type { ExternalTaxonLinkResponse } from "../botanical-identities/api";
import { MapFrame, MapMessage, MapPanel } from "../maps/MapFrame";
import { MapLegend } from "../maps/MapLegend";
import { MapWorkspaceContext } from "../maps/mapWorkspaceContext";
import { mapRuntimeConfig } from "../provenance-map/config";
import { loadWorkspaceChunk } from "../components/workspaceChunk";
import {
  clearOccurrenceDensityGrid,
  getOccurrenceDensityGrid,
  refreshOccurrenceDensityGrid,
  type OccurrenceDensityGrid,
} from "./api";
import { getT } from "../i18n";
import { occurrenceMapCatalog } from "../i18n/catalogs/occurrenceMap";
import { dateTimeFormat, formatNumber } from "../i18n/format";
const t = getT(occurrenceMapCatalog);

/** Width of one saved cell at 45° latitude; older and coarsened grids have larger cells. */
const cellKilometres = (resolution: number): number =>
  resolution >= 1024 ? 28 : resolution >= 512 ? 55 : 110;

/** Legend colours by density level, 1 to 5. */
const densityColors = [
  "var(--occurrence-density-1)",
  "var(--occurrence-density-2)",
  "var(--occurrence-density-3)",
  "var(--occurrence-density-4)",
  "var(--occurrence-density-5)",
];

const OccurrenceDensityMap = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./OccurrenceDensityMap");
    return { default: module.OccurrenceDensityMap };
  }),
);
const number = (value: number) => formatNumber(value, undefined, "device");
const dateTime = (value: string) =>
  dateTimeFormat({ dateStyle: "medium", timeStyle: "short" }, "device").format(
    new Date(value),
  );

function refreshErrorMessage(code: string | null | undefined): string {
  switch (code) {
    case "provider_rate_limited":
      return t("occurrenceMapPanel.gbifRateLimited");
    case "provider_taxon_not_found":
      return t("occurrenceMapPanel.gbifTaxonNotFound");
    case "provider_invalid_response":
      return t("occurrenceMapPanel.gbifInvalidResponse");
    default:
      return t("occurrenceMapPanel.gbifUnavailable");
  }
}
function errorCode(failure: unknown): string | undefined {
  if (!(failure instanceof ApiError)) return undefined;
  const detail = (failure.body as { detail?: unknown } | undefined)?.detail;
  return detail && typeof detail === "object" && "code" in detail
    ? String(detail.code)
    : undefined;
}

export function OccurrenceMapPanel({
  identityId,
  link,
  inspector,
  identityLabel,
  wheelZoom,
}: {
  identityId: string;
  link: Pick<ExternalTaxonLinkResponse, "provider" | "external_id"> | null;
  inspector?: ReactNode;
  identityLabel?: ReactNode;
  wheelZoom?: boolean;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const owner =
    auth.state.status === "authenticated" &&
    auth.state.session.owner &&
    !auth.state.session.demo_readonly;
  const [saved, setSaved] = useState<OccurrenceDensityGrid | null>(null);
  const [checking, setChecking] = useState(Boolean(link));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const clearButton = useRef<HTMLButtonElement>(null);
  const csrf = activeCsrfToken(auth.state) || null;
  const externalId = link?.external_id;
  const provider = link?.provider;
  useEffect(() => {
    if (!authorized || !externalId || provider !== "gbif") return;
    const controller = new AbortController();
    void getOccurrenceDensityGrid(identityId, capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setSaved(value);
          setChecking(false);
          setError(null);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else {
          setChecking(false);
          setError(t("occurrenceMapPanel.couldNotReadSavedGrid"));
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    identityId,
    externalId,
    provider,
    sessionExpired,
  ]);
  async function load() {
    if (!csrf || pending) return;
    setPending(true);
    setError(null);
    try {
      const value = await refreshOccurrenceDensityGrid(
        identityId,
        csrf,
        capability,
      );
      setSaved(value);
      if (value.refresh_error)
        setError(
          `${refreshErrorMessage(value.refresh_error)} ${t("occurrenceMapPanel.savedGridStillShown")}`,
        );
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      const code = errorCode(failure);
      if (code === "online_sources_disabled")
        setSaved((current) =>
          current
            ? { ...current, online_sources_enabled: false }
            : {
                online_sources_enabled: false,
                stale: false,
                finer_data_available: false,
              },
        );
      else setError(refreshErrorMessage(code));
    } finally {
      setPending(false);
    }
  }
  async function clear() {
    if (!csrf || pending) return;
    setPending(true);
    try {
      await clearOccurrenceDensityGrid(identityId, csrf, capability);
      setSaved((current) => ({
        online_sources_enabled: current?.online_sources_enabled ?? false,
        stale: false,
        finer_data_available: false,
      }));
      setError(null);
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setError(t("occurrenceMapPanel.couldNotClearSavedGrid"));
    } finally {
      setPending(false);
      setConfirmClear(false);
    }
  }
  const summary = saved?.summary;
  const grid = saved?.grid;
  const online = saved?.online_sources_enabled ?? false;
  const controls = (
    <div className="occurrence-evidence-actions">
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      {checking ? (
        <p role="status">{t("occurrenceMapPanel.checkingSavedGrid")}</p>
      ) : !link ? (
        <p>{t("occurrenceMapPanel.confirmAGbifTaxonLink")}</p>
      ) : (
        <>
          <p className="field-help">
            {summary
              ? saved.stale
                ? t("occurrenceMapPanel.savedLocallyPotentiallyOutdated")
                : t("occurrenceMapPanel.savedLocally")
              : owner
                ? t("occurrenceMapPanel.noGridSavedYet")
                : t("occurrenceMapPanel.noGridSavedOwnerOnly")}
          </p>
          {!online && owner && (
            <p className="notice" role="status">
              {summary
                ? t("occurrenceMapPanel.onlineSourcesOffSavedGrid")
                : t("occurrenceMapPanel.onlineSourcesOffNoGrid")}{" "}
              <a href="#/data-sources">
                {t("occurrenceMapPanel.openDataSources")}
              </a>
            </p>
          )}
          {owner && (
            <ActionButton
              icon={summary ? "refresh" : undefined}
              type="button"
              aria-busy={pending}
              disabled={pending || !csrf || !online}
              onClick={() => {
                void load();
              }}
            >
              {pending
                ? t("occurrenceMapPanel.refreshingFromGbif")
                : summary
                  ? t("occurrenceMapPanel.refreshFromGbif")
                  : t("occurrenceMapPanel.loadFromGbif")}
            </ActionButton>
          )}
          {owner && online && Boolean(saved?.finer_data_available) && (
            <p className="field-help">
              {t("occurrenceMapPanel.finerDataAvailable")}
            </p>
          )}
          <span className="sr-only" aria-live="polite">
            {pending ? t("occurrenceMapPanel.refreshingFromGbif") : ""}
          </span>
          {owner && summary && (
            <button
              ref={clearButton}
              type="button"
              className="button--quiet"
              disabled={pending}
              onClick={() => {
                setConfirmClear(true);
              }}
            >
              {t("occurrenceMapPanel.clearSavedGrid")}
            </button>
          )}
        </>
      )}
      {confirmClear && (
        <ConfirmDialog
          title={t("occurrenceMapPanel.clearSavedGridTitle")}
          description={t("occurrenceMapPanel.clearSavedGridDescription")}
          confirmLabel={t("occurrenceMapPanel.clearSavedGrid")}
          pendingLabel={t("occurrenceMapPanel.clearing")}
          pending={pending}
          returnFocusTo={clearButton}
          onConfirm={() => {
            void clear();
          }}
          onClose={() => {
            setConfirmClear(false);
          }}
        />
      )}
    </div>
  );
  const dataDetails = (
    <details className="distribution-evidence">
      <summary>{t("occurrenceMapPanel.dataDetails")}</summary>
      <p>{t("occurrenceMapPanel.gbifOccurrenceDataNotNative")}</p>
      <h4>{t("occurrenceMapPanel.occurrenceEvidenceAndPrivacy")}</h4>
      <p>
        {t("occurrenceMapPanel.florabaseAsksGbifForThe")}
        {mapRuntimeConfig.onlineConfigured
          ? t("occurrenceMapPanel.theOptionalOnlineBasemapSends")
          : t("occurrenceMapPanel.onlineBasemapsAreNotEnabled")}
      </p>
      {summary && (
        <>
          <p>
            {t.rich("occurrenceMapPanel.sourceLinkedTaxon", {
              source: summary.source,
              taxon_scientific_name: summary.taxon_scientific_name,
              a: (chunks) => (
                <a href={summary.provider_url} target="_blank" rel="noreferrer">
                  {chunks}
                </a>
              ),
              a2: (chunks) => (
                <a
                  href={summary.taxon_provider_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {chunks}
                </a>
              ),
            })}
          </p>
          <p>
            {t("occurrenceMapPanel.taxonomy", {
              checklist_name: summary.checklist_name,
            })}
            {summary.checklist_key && (
              <>
                {" · "}
                <code>{summary.checklist_key}</code>
              </>
            )}
          </p>
          <h4>{t("occurrenceMapPanel.mappingAndQualityPolicy")}</h4>
          <p>
            {t("occurrenceMapPanel.theMapIncludesPresentRecords")}{" "}
            {summary.total_matching_records >= summary.eligible_mapped_records
              ? t("occurrenceMapPanel.matchingRecordsAreOutsideThis", {
                  number:
                    summary.total_matching_records -
                    summary.eligible_mapped_records,
                })
              : t("occurrenceMapPanel.theTwoLiveCountsChanged")}{" "}
            {t("occurrenceMapPanel.providerFlagsCannotEliminateEvery")}
          </p>
          <p>
            {t("occurrenceMapPanel.squaresShowRegionalRecordingDensity", {
              km: cellKilometres(grid?.resolution ?? 1024),
            })}
          </p>
          <p>{t("occurrenceMapPanel.anOccurrenceMeansASpecimen")}</p>
          <p>{t("occurrenceMapPanel.gridIsSavedSnapshot")}</p>
          <p>
            {t.rich(
              "occurrenceMapPanel.attributionUnderlyingRecordsRetainTheir",
              {
                attribution: summary.attribution,
                a: (chunks) => (
                  <a
                    href={summary.licensing_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {chunks}
                  </a>
                ),
              },
            )}
          </p>
        </>
      )}
    </details>
  );
  const details = (
    <section
      className="distribution-evidence-inspector"
      aria-label={t("occurrenceMapPanel.selectedSpeciesEvidence")}
    >
      {inspector}
      {summary && (
        <dl className="detail-list detail-list--compact occurrence-primary-counts">
          <div>
            <dt>{t("occurrenceMapPanel.eligibleMappedRecords")}</dt>
            <dd>{number(summary.eligible_mapped_records)}</dd>
          </div>
          <div>
            <dt>{t("occurrenceMapPanel.allMatchingPresentRecords")}</dt>
            <dd>{number(summary.total_matching_records)}</dd>
          </div>
          <div>
            <dt>{t("occurrenceMapPanel.lastChecked")}</dt>
            <dd>{dateTime(summary.retrieved_at)}</dd>
          </div>
        </dl>
      )}
      {controls}
      {dataDetails}
    </section>
  );
  const noMap = !summary || !grid;
  const canvas = (
    <MapFrame
      label={t("occurrenceMapPanel.occurrenceDensityMap")}
      toolbar={
        <h3 className="distribution-map-title">
          {identityLabel ?? t("occurrenceMapPanel.occurrenceEvidence")}
          {summary ? t("occurrenceMapPanel.observedOccurrences") : ""}
        </h3>
      }
      footer={
        <>
          {!noMap && grid.cell_count > 0 && (
            <MapLegend
              label={t("occurrenceMapPanel.occurrenceDensityLegend", {
                km: cellKilometres(grid.resolution),
              })}
              items={grid.buckets.map((bucket) => ({
                color: densityColors[bucket.level - 1],
                label:
                  bucket.max_count === null || bucket.max_count === undefined
                    ? t("occurrenceMapPanel.legendOpenRange", {
                        min: number(bucket.min_count),
                      })
                    : t("occurrenceMapPanel.legendRange", {
                        min: number(bucket.min_count),
                        max: number(bucket.max_count),
                      }),
              }))}
            />
          )}
          <p className="map-frame__note">
            {noMap
              ? t("occurrenceMapPanel.gbifOccurrenceDataNotNativeRange")
              : t("occurrenceMapPanel.recordingDensityNotAbundanceBlank", {
                  km: cellKilometres(grid.resolution),
                })}
          </p>
        </>
      }
    >
      {noMap ? (
        <MapMessage>{controls}</MapMessage>
      ) : grid.cell_count === 0 ? (
        <MapMessage>
          <h4>{t("occurrenceMapPanel.noMappedOccurrenceRecords")}</h4>
          <p>{t("occurrenceMapPanel.theConfirmedTaxonHasNo")}</p>
          <p className="field-help">
            {t("occurrenceMapPanel.checkedOn", {
              date: dateTime(summary.retrieved_at),
            })}
          </p>
        </MapMessage>
      ) : (
        <Suspense
          fallback={
            <MapMessage>
              <p role="status">
                {t("occurrenceMapPanel.loadingOccurrenceMap")}
              </p>
            </MapMessage>
          }
        >
          <OccurrenceDensityMap
            wheelZoom={wheelZoom}
            identityId={identityId}
            grid={{ resolution: grid.resolution, cells: grid.cells ?? {} }}
            bounds={grid.bounds}
          />
        </Suspense>
      )}
    </MapFrame>
  );
  const workspace = use(MapWorkspaceContext);
  // Avoid duplicate Load controls in the default map pane; the idle inspector retains local context.
  if (inspector || workspace)
    return (
      <>
        {canvas}
        <MapPanel>
          {summary ? (
            details
          ) : (
            <section>
              {inspector}
              {dataDetails}
            </section>
          )}
        </MapPanel>
      </>
    );
  return (
    <section
      className="occurrence-map-panel"
      aria-label={t("occurrenceMapPanel.occurrenceEvidence")}
    >
      {canvas}
      {summary ? details : dataDetails}
    </section>
  );
}
