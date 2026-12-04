import { ActionButton } from "../components/Action";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import type { ExternalTaxonLinkResponse } from "../botanical-identities/api";
import { MapWorkspace } from "../maps/MapWorkspace";
import { mapRuntimeConfig } from "../provenance-map/config";
import { loadWorkspaceChunk } from "../components/workspaceChunk";
import {
  clearOccurrenceEvidence,
  getCachedOccurrenceEvidence,
  refreshOccurrenceEvidence,
  type OccurrenceEvidence,
} from "./api";
import { getT } from "../i18n";
import { occurrenceMapCatalog } from "../i18n/catalogs/occurrenceMap";
import { dateTimeFormat, formatNumber } from "../i18n/format";
const t = getT(occurrenceMapCatalog);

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

export function OccurrenceMapPanel({
  identityId,
  link,
  inspector,
  identityLabel,
}: {
  identityId: string;
  link: Pick<ExternalTaxonLinkResponse, "provider" | "external_id"> | null;
  inspector?: ReactNode;
  identityLabel?: ReactNode;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [evidence, setEvidence] = useState<OccurrenceEvidence | null>(null);
  const [checking, setChecking] = useState(Boolean(link));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localOnly, setLocalOnly] = useState(true);
  const csrf = activeCsrfToken(auth.state) || null;
  const externalId = link?.external_id;
  const provider = link?.provider;
  useEffect(() => {
    if (!authorized || !externalId || provider !== "gbif") return;
    const controller = new AbortController();
    void getCachedOccurrenceEvidence(identityId, capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setEvidence(value);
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
          setError(t("occurrenceMapPanel.couldNotReadLocalOccurrence"));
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
      const value = await refreshOccurrenceEvidence(
        identityId,
        csrf,
        capability,
      );
      setEvidence(value);
      setLocalOnly(Boolean(value.provider_error));
      if (value.provider_error)
        setError(t("occurrenceMapPanel.gbifRefreshFailedPreviouslySaved"));
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setLocalOnly(true);
      setError(t("occurrenceMapPanel.gbifOccurrenceEvidenceIsTemporarily"));
    } finally {
      setPending(false);
    }
  }
  async function clear() {
    if (!csrf || pending) return;
    setPending(true);
    try {
      await clearOccurrenceEvidence(identityId, csrf, capability);
      setEvidence(null);
      setLocalOnly(true);
      setError(null);
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setError(t("occurrenceMapPanel.couldNotClearLocalEvidence"));
    } finally {
      setPending(false);
    }
  }
  const summary = evidence?.summary;
  const controls = (
    <div className="occurrence-evidence-actions">
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      {checking ? (
        <p role="status">{t("occurrenceMapPanel.checkingLocalEvidence")}</p>
      ) : !link ? (
        <p>{t("occurrenceMapPanel.confirmAGbifTaxonLink")}</p>
      ) : (
        <>
          <p className="field-help">
            {summary
              ? !evidence.persisted
                ? t("occurrenceMapPanel.loadedForThisVisitNot")
                : evidence.stale
                  ? t("occurrenceMapPanel.locallyAvailablePotentiallyOutdated")
                  : t("occurrenceMapPanel.locallyAvailable")
              : t("occurrenceMapPanel.notDownloadedExternalEvidenceHas")}
            {summary && !evidence.persisted
              ? t("occurrenceMapPanel.thisResponseCouldNotBe")
              : ""}
          </p>
          <ActionButton
            icon={summary ? "refresh" : undefined}
            type="button"
            disabled={pending || !csrf}
            onClick={() => {
              void load();
            }}
          >
            {pending
              ? t("occurrenceMapPanel.loadingGbifOccurrenceEvidence")
              : summary
                ? t("occurrenceMapPanel.refreshFromGbif")
                : t("occurrenceMapPanel.loadGbifOccurrenceMap")}
          </ActionButton>
          {summary && (
            <button
              type="button"
              className="button--quiet"
              disabled={pending}
              onClick={() => {
                void clear();
              }}
            >
              {t("occurrenceMapPanel.clearLocalEvidenceForLinked")}
            </button>
          )}
          {summary && (
            <p className="field-help">
              {localOnly
                ? t("occurrenceMapPanel.viewingSavedTilesOnlyMissing")
                : t("occurrenceMapPanel.savingViewedGbifTilesFor")}
            </p>
          )}
        </>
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
            })}{" "}
            <code>{summary.checklist_key}</code>
          </p>
          <h4>{t("occurrenceMapPanel.mappingAndQualityPolicy")}</h4>
          <p>
            {t("occurrenceMapPanel.theMapIncludesPresentRecords")}{" "}
            {summary.total_matching_records >= summary.eligible_mapped_records
              ? t("occurrenceMapPanel.matchingRecordsAreOutsideThis", {
                  number: number(
                    summary.total_matching_records -
                      summary.eligible_mapped_records,
                  ),
                })
              : t("occurrenceMapPanel.theTwoLiveCountsChanged")}{" "}
            {t("occurrenceMapPanel.providerFlagsCannotEliminateEvery")}
          </p>
          <p>{t("occurrenceMapPanel.hexagonsShowGbifRecordingDensity")}</p>
          <p>{t("occurrenceMapPanel.anOccurrenceMeansASpecimen")}</p>
          <p>{t("occurrenceMapPanel.countsAndEachViewedTile")}</p>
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
  const canvas = (
    <>
      <h3 className="distribution-map-title">
        {identityLabel ?? t("occurrenceMapPanel.occurrenceEvidence")}
        {summary ? t("occurrenceMapPanel.observedOccurrences") : ""}
      </h3>
      {!summary ? (
        <div className="distribution-map-placeholder">
          {controls}
          <p className="field-help">
            {t("occurrenceMapPanel.gbifOccurrenceDataNotNativeRange")}
          </p>
        </div>
      ) : summary.eligible_mapped_records === 0 ? (
        <div className="distribution-map-placeholder">
          <h4>{t("occurrenceMapPanel.noMappedOccurrenceRecords")}</h4>
          <p>{t("occurrenceMapPanel.theConfirmedTaxonHasNo")}</p>
        </div>
      ) : (
        <div className="map-canvas-card">
          <Suspense
            fallback={
              <p role="status">
                {t("occurrenceMapPanel.loadingOccurrenceMap")}
              </p>
            }
          >
            <OccurrenceDensityMap
              identityId={identityId}
              generation={evidence.generation}
              localOnly={localOnly}
              capability={capability}
            />
          </Suspense>
          <div
            className="occurrence-density-legend"
            aria-label={t("occurrenceMapPanel.occurrenceDensityLegend")}
          >
            <span>{t("occurrenceMapPanel.fewerRecordsPerHexagonalBin")}</span>
            <span aria-hidden="true" className="occurrence-density-scale" />
            <span>{t("occurrenceMapPanel.moreRecordsPerHexagonalBin")}</span>
          </div>
          <p className="map-provider-note">
            {t("occurrenceMapPanel.recordingDensityNotAbundanceBlank")}
          </p>
        </div>
      )}
    </>
  );
  // Avoid duplicate Load controls in the default map pane; the idle inspector retains local context.
  if (inspector)
    return (
      <MapWorkspace
        browserLabel={t("occurrenceMapPanel.inspector")}
        browser={
          summary ? (
            details
          ) : (
            <section>
              {inspector}
              {dataDetails}
            </section>
          )
        }
      >
        {canvas}
      </MapWorkspace>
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
