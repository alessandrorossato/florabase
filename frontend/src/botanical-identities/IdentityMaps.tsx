import { useCanWrite } from "../auth/useCanWrite";
import { lazy, Suspense, useEffect, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { listBotanicalNativeRanges } from "../botanical-profiles/api";
import { ExternalBotanicalDataPanel } from "./ExternalBotanicalDataPanel";
import { getExternalTaxonLink, type BotanicalIdentityResponse } from "./api";
import type { IdentityMapLayer } from "./identitySections";
import {
  getCollectionProvenanceMap,
  type ProvenanceMapSite,
} from "../provenance-map/api";
import { identityOriginSites } from "./identityGeography";
import { getOccurrenceDensityGrid } from "../occurrence-map/api";
import { loadWorkspaceChunk } from "../components/workspaceChunk";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { formatNumber } from "../i18n/format";

const t = getT(botanicalIdentitiesCatalog);

const NativeRange = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./IdentityNativeRange");
    return { default: module.IdentityNativeRange };
  }),
);
const Origins = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./IdentityOrigins");
    return { default: module.IdentityOrigins };
  }),
);

export function IdentityMaps({
  identity,
  csrfToken,
  initialLayer,
  onEditRange,
  onLinkGbif,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  initialLayer?: IdentityMapLayer;
  onEditRange: () => void;
  onLinkGbif?: () => void;
}) {
  const auth = useAuth();
  const canWrite = useCanWrite();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [selectedLayer, setSelectedLayer] = useState<IdentityMapLayer | null>(
    initialLayer ?? null,
  );
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<{
    rangeCount: number | null;
    range: string;
    hasGbifLink: boolean | null;
    occurrencesCount: number | null;
    occurrences: string;
    failed: boolean;
    originsCount: number | null;
    origins: string;
    sites?: ProvenanceMapSite[];
    cache: string;
  } | null>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    // R4: Local DB and local cached evidence reads only. Zero remote GBIF calls on mount.
    void Promise.allSettled([
      listBotanicalNativeRanges(identity.id, capability, controller.signal),
      getExternalTaxonLink(identity.id, capability, controller.signal).then(
        async (link) => ({
          link,
          cache:
            link && !link.needs_review
              ? await getOccurrenceDensityGrid(
                  identity.id,
                  capability,
                  controller.signal,
                  { includeCells: false },
                )
              : null,
        }),
      ),
      getCollectionProvenanceMap(capability, controller.signal),
    ]).then(([range, source, origins]) => {
      if (controller.signal.aborted) return;
      const results = [range, source, origins];
      for (const result of results) {
        if (
          result.status === "rejected" &&
          result.reason instanceof ApiError &&
          result.reason.status === 401
        ) {
          sessionExpired();
          return;
        }
      }
      if (
        results.some(
          (result) =>
            result.status === "rejected" &&
            isExpectedAuthCancellation(result.reason),
        )
      ) {
        return;
      }
      const sites =
        origins.status === "fulfilled"
          ? identityOriginSites(origins.value.sites, identity.id)
          : undefined;
      setStatus({
        rangeCount: range.status === "fulfilled" ? range.value.length : null,
        range:
          range.status === "fulfilled"
            ? t("identityMaps.structuredRecorded", {
                length: range.value.length,
              })
            : t("identityMaps.nativeRangeAvailabilityCouldNot"),
        hasGbifLink:
          source.status === "fulfilled"
            ? source.value.link !== null && !source.value.link.needs_review
            : null,
        occurrencesCount:
          source.status === "fulfilled" && source.value.cache?.summary
            ? source.value.cache.summary.eligible_mapped_records
            : null,
        occurrences:
          source.status === "fulfilled"
            ? source.value.link
              ? `${source.value.link.provider_display_name}: ${source.value.link.scientific_name}${source.value.link.stale || source.value.link.needs_review ? t("identityMaps.linkNeedsReview") : t("identityMaps.confirmedReference")}`
              : t("identityMaps.noConfirmedGbifReference")
            : t("identityMaps.occurrenceReferenceCouldNotLoad"),
        originsCount: sites ? sites.length : null,
        origins: sites
          ? t("identityMaps.mappedDirectRecordLinks", {
              length: sites.length,
              reduce: sites.reduce((n, site) => n + site.records.length, 0),
            })
          : t("identityMaps.recordedOriginsCouldNotLoad"),
        sites,
        cache:
          source.status === "fulfilled" &&
          source.value.link &&
          !source.value.link.needs_review
            ? source.value.cache?.summary
              ? t("identityMaps.cacheSummary", {
                  count: source.value.cache.summary.eligible_mapped_records,
                  state: source.value.cache.stale ? "stale" : "fresh",
                })
              : t("identityMaps.noSavedOccurrenceEvidence")
            : t("identityMaps.aConfirmedReferenceIsRequired"),
        failed:
          range.status === "rejected" ||
          source.status === "rejected" ||
          origins.status === "rejected",
      });
    });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    identity.id,
    identity.scientific_name,
    attempt,
    sessionExpired,
  ]);

  const activeLayer: IdentityMapLayer =
    selectedLayer ??
    (status && (status.originsCount ?? 0) === 0 && (status.rangeCount ?? 0) > 0
      ? "native-range"
      : "origins");

  const layers = [
    {
      key: "origins" as const,
      title: t("identityMaps.collectionOrigins"),
      count:
        status?.originsCount !== null && status?.originsCount !== undefined
          ? String(status.originsCount)
          : "—",
      status: status?.origins,
      href: "#/map",
      link: t("identityMaps.openCollectionOriginsAllIdentities"),
    },
    {
      key: "native-range" as const,
      title: t("identityMaps.nativeRange"),
      count:
        status?.rangeCount !== null && status?.rangeCount !== undefined
          ? String(status.rangeCount)
          : "—",
      status: status?.range,
      href: `#/native-ranges?mode=species&identity=${identity.id}`,
      link: t("identityMaps.openNativeRangesForThis"),
    },
    {
      key: "occurrences" as const,
      title: t("identityMaps.gbifOccurrences"),
      count:
        status?.occurrencesCount !== null &&
        status?.occurrencesCount !== undefined
          ? formatNumber(status.occurrencesCount, undefined, "device")
          : "—",
      status: status ? `${status.occurrences} · ${status.cache}` : undefined,
      href: `#/species-distribution?identity=${identity.id}`,
      link: t("identityMaps.openOccurrenceEvidenceForThis"),
    },
  ];

  const active = layers.find((layer) => layer.key === activeLayer) ?? layers[0];

  return (
    <div className="identity-geography">
      <div className="identity-maps-toolbar">
        <div
          className="identity-maps-toggles"
          role="group"
          aria-label={t("identityMaps.geographicEvidence")}
        >
          {layers.map((layer) => (
            <button
              key={layer.key}
              id={`identity-${layer.key}`}
              type="button"
              className="identity-maps-toggle"
              aria-pressed={activeLayer === layer.key}
              onClick={() => {
                setSelectedLayer(layer.key);
              }}
            >
              <span>{layer.title}</span>
              <span className="identity-maps-toggle__count" aria-hidden="true">
                {layer.count}
              </span>
            </button>
          ))}
        </div>
        <a className="identity-maps-explore-link" href="#/geography">
          {t("identityMaps.openInExploreGeography")}
        </a>
      </div>

      {status?.failed && (
        <div role="alert" className="notice notice--error">
          <p>{t("identityMaps.someGeographicAvailabilityInformationIs")}</p>
          <button
            className="button--secondary"
            type="button"
            onClick={() => {
              setAttempt((n) => n + 1);
            }}
          >
            {t("identityMaps.retryGeographicSummary")}
          </button>
        </div>
      )}

      <p className="identity-maps-status">
        <span className="identity-maps-status__text">
          {active.status ?? t("identityMaps.loadingAvailability")}
        </span>
        <span className="identity-maps-status__links">
          {" · "}
          <a href={active.href}>{active.link}</a>
          {canWrite && status?.rangeCount === 0 && (
            <>
              {" · "}
              <button
                type="button"
                className="facts-list__inline-action"
                onClick={onEditRange}
              >
                {t("identityMaps.addRange")}
              </button>
            </>
          )}
          {canWrite &&
            status &&
            status.rangeCount !== null &&
            status.rangeCount > 0 && (
              <>
                {" · "}
                <button
                  type="button"
                  className="facts-list__inline-action"
                  onClick={onEditRange}
                >
                  {t("identityMaps.editNativeRange")}
                </button>
              </>
            )}
          {canWrite && status?.hasGbifLink === false && (
            <>
              {" · "}
              {onLinkGbif ? (
                <button
                  type="button"
                  className="facts-list__inline-action"
                  onClick={onLinkGbif}
                >
                  {t("identityMaps.linkGbif")}
                </button>
              ) : (
                <a
                  className="facts-list__inline-action"
                  href={`#/identities/${identity.id}?tab=source`}
                >
                  {t("identityMaps.linkGbif")}
                </a>
              )}
            </>
          )}
        </span>
      </p>

      <section
        id="identity-geographic-map"
        className="identity-map-stage"
        aria-label={active.title}
      >
        <Suspense
          fallback={
            <p role="status">{t("identityMaps.loadingGeographicView")}</p>
          }
        >
          {activeLayer === "native-range" ? (
            <NativeRange id={identity.id} />
          ) : activeLayer === "occurrences" ? (
            <ExternalBotanicalDataPanel
              key={identity.scientific_name}
              identityId={identity.id}
              scientificName={identity.scientific_name}
              csrfToken={csrfToken}
              view="occurrences"
            />
          ) : (
            <Origins id={identity.id} initialSites={status?.sites} />
          )}
        </Suspense>
      </section>
    </div>
  );
}
