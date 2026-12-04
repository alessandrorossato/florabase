import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { listBotanicalNativeRanges } from "../botanical-profiles/api";
import { ExternalBotanicalDataPanel } from "./ExternalBotanicalDataPanel";
import { getExternalTaxonLink, type BotanicalIdentityResponse } from "./api";

const NativeRange = lazy(() =>
  import("./IdentityNativeRange").then((m) => ({
    default: m.IdentityNativeRange,
  })),
);
const Origins = lazy(() =>
  import("./IdentityOrigins").then((m) => ({ default: m.IdentityOrigins })),
);
import {
  getCollectionProvenanceMap,
  type ProvenanceMapSite,
} from "../provenance-map/api";
import { identityOriginSites } from "./identityGeography";
import { getCachedOccurrenceEvidence } from "../occurrence-map/api";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { formatNumber } from "../i18n/format";
const t = getT(botanicalIdentitiesCatalog);

type Evidence = "native-range" | "occurrences" | "origins";

export function IdentityMaps({
  identity,
  csrfToken,
  onEditRange,
}: {
  identity: BotanicalIdentityResponse;
  csrfToken: string;
  onEditRange: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [open, setOpen] = useState<Evidence | null>(null);
  const inspectionHeading = useRef<HTMLHeadingElement>(null);
  const triggers = useRef<Partial<Record<Evidence, HTMLButtonElement>>>({});
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      inspectionHeading.current?.focus({ preventScroll: true });
      inspectionHeading.current?.scrollIntoView({ block: "start" });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [open]);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<{
    range: string;
    occurrences: string;
    failed: boolean;
    origins: string;
    sites?: ProvenanceMapSite[];
    cache: string;
  } | null>(null);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void Promise.allSettled([
      listBotanicalNativeRanges(identity.id, capability, controller.signal),
      getExternalTaxonLink(identity.id, capability, controller.signal).then(
        async (link) => ({
          link,
          cache: link
            ? await getCachedOccurrenceEvidence(
                identity.id,
                capability,
                controller.signal,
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
      setStatus({
        range:
          range.status === "fulfilled"
            ? t("identityMaps.structuredRecorded", {
                length: String(range.value.length),
                value: t("identityMaps.entries", { count: range.value.length }),
              })
            : t("identityMaps.nativeRangeAvailabilityCouldNot"),
        occurrences:
          source.status === "fulfilled"
            ? source.value.link
              ? `${source.value.link.provider_display_name}: ${source.value.link.scientific_name}${source.value.link.stale ? t("identityMaps.linkNeedsReview") : t("identityMaps.confirmedReference")}`
              : t("identityMaps.noConfirmedGbifReference")
            : t("identityMaps.occurrenceReferenceCouldNotLoad"),
        origins:
          origins.status === "fulfilled"
            ? (() => {
                const sites = identityOriginSites(
                  origins.value.sites,
                  identity.id,
                );
                return t("identityMaps.mappedDirectRecordLinks", {
                  length: String(sites.length),
                  value: t("identityMaps.sites", { count: sites.length }),
                  reduce: String(
                    sites.reduce((n, site) => n + site.records.length, 0),
                  ),
                });
              })()
            : t("identityMaps.recordedOriginsCouldNotLoad"),
        sites:
          origins.status === "fulfilled"
            ? identityOriginSites(origins.value.sites, identity.id)
            : undefined,
        cache:
          source.status === "fulfilled" && source.value.link
            ? source.value.cache?.summary
              ? t("identityMaps.cacheSummary", {
                  count: formatNumber(
                    source.value.cache.summary.eligible_mapped_records,
                    undefined,
                    "device",
                  ),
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
  }, [authorized, capability, identity.id, attempt, sessionExpired]);
  const evidence = [
    {
      key: "native-range" as const,
      title: t("identityMaps.nativeRange"),
      status: status?.range,
      description: t("identityMaps.recordedNativeAreaAssertionsSeparate"),
      href: `#/native-ranges?mode=species&identity=${identity.id}`,
      link: t("identityMaps.openNativeRangesForThis"),
    },
    {
      key: "occurrences" as const,
      title: t("identityMaps.occurrenceEvidence"),
      status: status?.occurrences,
      description: t("identityMaps.observedOccurrencesAreNotNative"),
      href: `#/species-distribution?identity=${identity.id}`,
      link: t("identityMaps.openOccurrenceEvidenceForThis"),
    },
    {
      key: "origins" as const,
      title: t("identityMaps.collectionOrigins"),
      status: status?.origins,
      description: t("identityMaps.directMaterialProvenanceStorageLocations"),
      href: "#/map",
      link: t("identityMaps.openCollectionOriginsAllIdentities"),
    },
  ];
  return (
    <div className="identity-geography">
      <header className="identity-section-heading">
        <div>
          <h3>{t("identityMaps.geographicEvidence")}</h3>
          <p>{t("identityMaps.compareThreeDistinctEvidenceTypes")}</p>
        </div>
      </header>
      {status?.failed && (
        <div role="alert">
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
      <div className="identity-evidence-index">
        {evidence.map((item) => (
          <section
            key={item.key}
            id={`identity-${item.key}`}
            className="identity-evidence-section"
            aria-label={item.title}
          >
            <header>
              <h4>{item.title}</h4>
              <p className="identity-evidence-status">
                {item.status ?? t("identityMaps.loadingAvailability")}
              </p>
            </header>
            <p>{item.description}</p>
            {item.key === "occurrences" && (
              <p className="field-help">{status?.cache}</p>
            )}
            {item.key === "origins" && (
              <p className="field-help">
                {t("identityMaps.mappedSitesRetainRecordedAccuracy")}
              </p>
            )}
            <div className="actions">
              <button
                className="button--secondary"
                type="button"
                aria-expanded={open === item.key}
                aria-controls="identity-geographic-inspection"
                ref={(element) => {
                  if (element) triggers.current[item.key] = element;
                }}
                onClick={() => {
                  setOpen(open === item.key ? null : item.key);
                }}
              >
                {open === item.key
                  ? t("identityMaps.close")
                  : t("identityMaps.inspect")}{" "}
                {item.title.toLowerCase()}
              </button>
              <a href={item.href}>{item.link}</a>
              {item.key === "native-range" && (
                <button
                  type="button"
                  className="button--secondary"
                  onClick={onEditRange}
                >
                  {t("identityMaps.editNativeRange")}
                </button>
              )}
            </div>
            {item.key === "origins" && (
              <p className="field-help">
                {t("identityMaps.previewExactIdentityDedicatedWorkspace")}
              </p>
            )}
          </section>
        ))}
      </div>
      {open && (
        <section
          id="identity-geographic-inspection"
          className="identity-map-preview"
          aria-label={t("identityMaps.inspection", {
            title:
              evidence.find((item) => item.key === open)?.title ??
              t("identityMaps.geographic"),
          })}
        >
          <div className="identity-inspection-heading">
            <h3 ref={inspectionHeading} tabIndex={-1}>
              {evidence.find((item) => item.key === open)?.title}
            </h3>
            <button
              className="button--secondary"
              type="button"
              onClick={() => {
                setOpen(null);
                triggers.current[open]?.focus();
              }}
            >
              {t("identityMaps.closeInspection")}
            </button>
          </div>
          <Suspense
            fallback={
              <p role="status">{t("identityMaps.loadingGeographicView")}</p>
            }
          >
            {open === "native-range" ? (
              <NativeRange id={identity.id} />
            ) : open === "occurrences" ? (
              <ExternalBotanicalDataPanel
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
      )}
    </div>
  );
}
