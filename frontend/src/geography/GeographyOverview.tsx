import { useEffect, useState, type ReactNode } from "react";
import {
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionLink } from "../components/Action";
import { getNativeOverview, listNativeIdentities } from "../native-ranges/api";
import { getCollectionProvenanceMap } from "../provenance-map/api";
import { recordHref, uniqueRecords } from "../provenance-map/model";
import { listRepresentedIdentities } from "../species-distribution/api";
import "./geography.css";
import { PageFrame } from "../components/PageFrame";
import { MapSwitch } from "../maps/MapSwitch";
import { geographyPageMeta } from "./routes";
import { getT } from "../i18n";
import { geographyCatalog } from "../i18n/catalogs/geography";
const t = getT(geographyCatalog);

const filters = { q: "", scope: "all", withRange: false, record: [] } as const;

async function nativeSummary(
  signal: AbortSignal,
  capability: ProtectedRequestCapability,
) {
  const [overview, page] = await Promise.all([
    getNativeOverview({ ...filters, record: [] }, 0, capability, signal),
    listNativeIdentities(
      { ...filters, withRange: true, record: [] },
      0,
      capability,
      signal,
    ),
  ]);
  return (
    <>
      <p className="geography-coverage">
        <strong>
          {overview.with_range}{" "}
          <span>
            {t("geographyOverview.of", {
              represented: String(overview.represented),
            })}
          </span>
        </strong>
        {t("geographyOverview.representedIdentitiesWithStructuredRanges")}
      </p>
      <dl className="geography-summary-facts">
        <div>
          <dt>{t("geographyOverview.withoutStructuredRanges")}</dt>
          <dd>{overview.without_range}</dd>
        </div>
        <div>
          <dt>{t("geographyOverview.recordedNamedAreas")}</dt>
          <dd>{overview.places_total}</dd>
        </div>
      </dl>
      {overview.with_range === 0 && (
        <p className="field-help">
          {t("geographyOverview.noStructuredNativeRangesRecorded")}
        </p>
      )}
      {page.items.length > 0 && (
        <details className="geography-summary-links">
          <summary>{t("geographyOverview.linkedBotanicalIdentities")}</summary>
          <ul
            aria-label={t(
              "geographyOverview.exampleIdentitiesWithStructuredRanges",
            )}
          >
            {page.items.slice(0, 2).map((identity) => (
              <li key={identity.id}>
                <a href={`#/identities/${identity.id}?tab=reference`}>
                  {identity.display_label}
                </a>
                {" · "}
                <a
                  href={`#/geography/native-ranges?mode=species&identity=${identity.id}`}
                >
                  {t("geographyOverview.exploreRange")}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
async function distributionSummary(
  signal: AbortSignal,
  capability: ProtectedRequestCapability,
) {
  const page = await listRepresentedIdentities(
    "",
    "all",
    0,
    capability,
    signal,
  );
  return (
    <>
      <p className="geography-coverage">
        <strong>
          {page.occurrence_ready}{" "}
          <span>
            {t("geographyOverview.ofTotal", { total: String(page.total) })}
          </span>
        </strong>
        {t("geographyOverview.representedIdentitiesWithEligibleConfirmed")}
      </p>
      <dl className="geography-summary-facts">
        <div>
          <dt>{t("geographyOverview.representedIdentities")}</dt>
          <dd>{page.total}</dd>
        </div>
        <div>
          <dt>{t("geographyOverview.occurrenceCounts")}</dt>
          <dd>{t("geographyOverview.notCheckedHere")}</dd>
        </div>
      </dl>
      <p className="field-help">
        {page.total
          ? t("geographyOverview.inspectTheSelectedSpeciesLocal")
          : t("geographyOverview.noCollectionIdentitiesRepresentedYet")}
      </p>
    </>
  );
}
async function originsSummary(
  signal: AbortSignal,
  capability: ProtectedRequestCapability,
) {
  const data = await getCollectionProvenanceMap(capability, signal);
  const records = uniqueRecords(data.sites);
  return (
    <>
      <p className="geography-coverage">
        <strong>
          {data.sites.length}{" "}
          <span>
            {t("geographyOverview.ofTotalProvenanceSites", {
              total_provenance_sites: String(data.total_provenance_sites),
            })}
          </span>
        </strong>
        {t("geographyOverview.recordedProvenanceSitesWithCoordinates")}
      </p>
      <dl className="geography-summary-facts">
        <div>
          <dt>{t("geographyOverview.withoutCoordinates")}</dt>
          <dd>{data.coordinate_less_sites}</dd>
        </div>
        <div>
          <dt>{t("geographyOverview.directRecordsAtMappedSites")}</dt>
          <dd>{records.length}</dd>
        </div>
      </dl>
      <p className="field-help">
        {data.total_provenance_sites
          ? t("geographyOverview.includesRetainedHistoricalRecordsRecord")
          : t("geographyOverview.noProvenanceSitesRecordedRecord")}
      </p>
      {data.sites.length > 0 && (
        <details className="geography-summary-links">
          <summary>
            {t("geographyOverview.linkedSitesAndSourceRecords")}
          </summary>
          <ul aria-label={t("geographyOverview.exampleProvenanceSites")}>
            {data.sites.slice(0, 2).map((site) => (
              <li key={site.id}>
                <a href={`#/geography/${site.id}`}>{site.name}</a>
              </li>
            ))}
          </ul>
          {records.length > 0 && (
            <p>
              {t.rich("geographyOverview.sourceRecord", {
                value:
                  records[0].label ??
                  records[0].botanical_identity.display_label,
                a: (chunks) => <a href={recordHref(records[0])}>{chunks}</a>,
              })}
            </p>
          )}
        </details>
      )}
    </>
  );
}

function EvidenceSummary({
  load,
}: {
  load: (
    signal: AbortSignal,
    capability: ProtectedRequestCapability,
  ) => Promise<ReactNode>;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error" }
    | { status: "ready"; content: ReactNode }
  >({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void load(controller.signal, capability)
      .then((content) => {
        if (!controller.signal.aborted) setState({ status: "ready", content });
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
  }, [attempt, authorized, capability, load, sessionExpired]);
  if (state.status === "loading")
    return <p role="status">{t("geographyOverview.loadingLocalEvidence")}</p>;
  if (state.status === "error")
    return (
      <div role="alert">
        <p>{t("geographyOverview.couldNotLoadThisLocal")}</p>
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            setState({ status: "loading" });
            setAttempt(attempt + 1);
          }}
        >
          {t("geographyOverview.retrySummary")}
        </button>
      </div>
    );
  return state.content;
}

export function GeographyOverview() {
  return (
    <section
      className="workspace geography-overview"
      aria-labelledby="geography-overview-title"
    >
      <PageFrame
        {...geographyPageMeta("overview")}
        siblings={<MapSwitch />}
        description={t(
          "geographyOverview.geographicEvidenceBotanicalDistributionAnd",
        )}
      />
      <h3 className="sr-only" id="geography-overview-title">
        {geographyPageMeta("overview").label}
      </h3>
      <div className="geography-overview-intro">
        <h3>{t("geographyOverview.geographicOverview")}</h3>
        <p>{t("geographyOverview.threeDistinctEvidenceTypesExplore")}</p>
      </div>
      <h3 className="geography-coverage-title">
        {t("geographyOverview.geographicCoverage")}
      </h3>
      <div className="geography-destinations">
        <section aria-labelledby="geography-origins-title">
          <div className="geography-summary-heading">
            <h4 id="geography-origins-title">
              {t("geographyOverview.collectionOrigins")}
            </h4>
            <p className="geography-summary-description">
              {t("geographyOverview.operatorConfirmedOriginsSeparateFrom")}
            </p>
          </div>
          <div className="geography-summary-body">
            <EvidenceSummary load={originsSummary} />
          </div>
          <ActionLink
            href="#/geography/origins"
            className="button-link button--secondary"
            icon="layers"
          >
            {t("geographyOverview.exploreCollectionOrigins")}
          </ActionLink>
        </section>
        <section aria-labelledby="geography-distribution-title">
          <div className="geography-summary-heading">
            <h4 id="geography-distribution-title">
              {t("geographyOverview.speciesDistribution")}
            </h4>
            <p className="geography-summary-description">
              {t("geographyOverview.observedOccurrenceDensityNeitherNative")}
            </p>
          </div>
          <div className="geography-summary-body">
            <EvidenceSummary load={distributionSummary} />
          </div>
          <ActionLink
            href="#/geography/species-distribution"
            className="button-link button--secondary"
            icon="layers"
          >
            {t("geographyOverview.exploreSpeciesDistribution")}
          </ActionLink>
        </section>
        <section aria-labelledby="geography-native-title">
          <div className="geography-summary-heading">
            <h4 id="geography-native-title">
              {t("geographyOverview.nativeRanges")}
            </h4>
            <p className="geography-summary-description">
              {t("geographyOverview.structuredNativeAreaAssertionsSeparate")}
            </p>
          </div>
          <div className="geography-summary-body">
            <EvidenceSummary load={nativeSummary} />
          </div>
          <ActionLink
            href="#/geography/native-ranges"
            className="button-link button--secondary"
            icon="layers"
          >
            {t("geographyOverview.exploreNativeRanges")}
          </ActionLink>
        </section>
      </div>
      <section
        className="geography-records"
        aria-labelledby="geography-records-title"
      >
        <h3 id="geography-records-title">
          {t("geographyOverview.geographicRecords")}
        </h3>
        <p>{t("geographyOverview.namedPlacesAndPreciseProvenance")}</p>
        <div>
          <a
            href="#/geography/places"
            aria-label={t("geographyOverview.places")}
          >
            <strong>{t("geographyOverview.places")}</strong>
            <span>
              {t("geographyOverview.hierarchicalGeographicPlacesCanonicalAnd")}
            </span>
          </a>
          <a
            href="#/geography/sites"
            aria-label={t("geographyOverview.provenanceSites")}
          >
            <strong>{t("geographyOverview.provenanceSites")}</strong>
            <span>
              {t("geographyOverview.preciseCollectionOriginSitesAnd")}
            </span>
          </a>
        </div>
      </section>
    </section>
  );
}
