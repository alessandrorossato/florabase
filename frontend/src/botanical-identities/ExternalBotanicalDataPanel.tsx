import { useCanWrite } from "../auth/useCanWrite";
import { FieldLabel } from "../components/FieldLabel";
import { useEffect, useState, type SyntheticEvent } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { InfoDisclosure } from "../components/ContextualHelp";
import { OverflowMenu } from "../components/ReferenceUI";
import { MapWorkspace } from "../maps/MapWorkspace";
import { OccurrenceMapPanel } from "../occurrence-map/OccurrenceMapPanel";
import {
  confirmExternalTaxonLink,
  getExternalTaxonLink,
  refreshExternalTaxonLink,
  searchExternalTaxa,
  unlinkExternalTaxon,
  type ExternalTaxonLinkResponse,
  type TaxonSearchResponse,
} from "./api";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { dateTimeFormat } from "../i18n/format";
const t = getT(botanicalIdentitiesCatalog);

function providerError(error: unknown): string {
  if (error instanceof ApiError && error.status === 503) {
    return t("externalBotanicalDataPanel.gbifIsTemporarilyUnavailableOr");
  }
  if (error instanceof ApiError && error.status === 404) {
    return t("externalBotanicalDataPanel.thatGbifTaxonIsNo");
  }
  return t("externalBotanicalDataPanel.florabaseCouldNotCompleteThe");
}

function dateTime(value: string): string {
  return dateTimeFormat(
    { dateStyle: "medium", timeStyle: "short" },
    "device",
  ).format(new Date(value));
}

function gbifTaxonUrl(externalId: string): string {
  return `https://www.gbif.org/taxon/${encodeURIComponent(externalId)}`;
}

function taxonDisplayName(link: ExternalTaxonLinkResponse): string {
  if (!link.authorship || link.scientific_name.endsWith(link.authorship))
    return link.scientific_name;
  return `${link.scientific_name} ${link.authorship}`;
}

export function ExternalBotanicalDataPanel({
  identityId,
  scientificName,
  csrfToken,
  view = "all",
}: {
  identityId: string;
  scientificName: string;
  csrfToken: string;
  view?: "all" | "source" | "occurrences";
}) {
  const auth = useAuth();
  const canWrite = useCanWrite();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [link, setLink] = useState<ExternalTaxonLinkResponse | null>(null);
  const [loadingLink, setLoadingLink] = useState(true);
  const [query, setQuery] = useState(scientificName);
  const [search, setSearch] = useState<TaxonSearchResponse | null>(null);
  const [searching, setSearching] = useState(false);
  const [changing, setChanging] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getExternalTaxonLink(identityId, capability, controller.signal)
      .then(setLink)
      .catch((requestError: unknown) => {
        if (
          controller.signal.aborted ||
          isExpectedAuthCancellation(requestError)
        )
          return;
        if (requestError instanceof ApiError && requestError.status === 401) {
          sessionExpired();
          return;
        }
        setError(t("externalBotanicalDataPanel.florabaseCouldNotLoadThe"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingLink(false);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, identityId, scientificName, sessionExpired]);

  async function runSearch(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearching(true);
    setError(null);
    try {
      setSearch(await searchExternalTaxa(identityId, query, capability));
    } catch (requestError: unknown) {
      if (isExpectedAuthCancellation(requestError)) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        sessionExpired();
        return;
      }
      setSearch(null);
      setError(providerError(requestError));
    } finally {
      setSearching(false);
    }
  }

  async function selectTaxon(externalId: string, scientificName: string) {
    setBusyId(externalId);
    setError(null);
    try {
      setLink(
        await confirmExternalTaxonLink(
          identityId,
          externalId,
          scientificName,
          csrfToken,
          capability,
        ),
      );
      setChanging(false);
      setSearch(null);
    } catch (requestError: unknown) {
      if (isExpectedAuthCancellation(requestError)) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        sessionExpired();
        return;
      }
      setError(providerError(requestError));
    } finally {
      setBusyId(null);
    }
  }

  async function refresh() {
    setBusyId("refresh");
    setError(null);
    try {
      setLink(
        await refreshExternalTaxonLink(identityId, csrfToken, capability),
      );
    } catch (requestError: unknown) {
      if (isExpectedAuthCancellation(requestError)) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        sessionExpired();
        return;
      }
      setError(providerError(requestError));
    } finally {
      setBusyId(null);
    }
  }

  async function remove() {
    setBusyId("unlink");
    setError(null);
    try {
      await unlinkExternalTaxon(identityId, csrfToken, capability);
      setLink(null);
      setChanging(false);
    } catch (requestError: unknown) {
      if (isExpectedAuthCancellation(requestError)) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        sessionExpired();
        return;
      }
      setError(providerError(requestError));
    } finally {
      setBusyId(null);
    }
  }

  const outdated = link?.needs_review === true;
  const showSearch = canWrite && (!link || outdated || changing);
  return (
    <section
      className={`external-botany external-botany--${view}`}
      aria-labelledby={`external-botany-title-${view}`}
    >
      <div className={view === "occurrences" ? "sr-only" : "section-heading"}>
        <h3 id={`external-botany-title-${view}`}>
          {view === "occurrences"
            ? t("externalBotanicalDataPanel.occurrences")
            : t("externalBotanicalDataPanel.externalBotanicalSource")}
        </h3>
      </div>
      {loadingLink && (
        <p role="status">
          {t("externalBotanicalDataPanel.loadingExternalReference")}
        </p>
      )}
      {error && (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      )}
      {view !== "occurrences" && !loadingLink && link && (
        <article className="external-link-card">
          <div>
            <p className="eyebrow">
              {t("externalBotanicalDataPanel.catalogueOfLifeXrVia")}
            </p>
            <h4>
              <i>{taxonDisplayName(link)}</i>
            </h4>
            <p>
              {[link.rank, link.taxonomic_status, link.family, link.kingdom]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {link.accepted_name &&
              link.accepted_external_id !== link.external_id && (
                <p>
                  <strong>
                    {t("externalBotanicalDataPanel.acceptedName")}
                  </strong>{" "}
                  {link.accepted_name}
                </p>
              )}
            <p>
              {t("externalBotanicalDataPanel.gbifTaxonId")}{" "}
              <code>{link.external_id}</code>
            </p>
            <p>
              {t("externalBotanicalDataPanel.lastSuccessfulRefresh", {
                dateTime: dateTime(link.last_refreshed_at),
              })}
              {link.stale
                ? t("externalBotanicalDataPanel.cachedDataIsStale")
                : ""}
            </p>
            {outdated && (
              <p className="notice notice--warning" role="status">
                {canWrite
                  ? t("externalBotanicalDataPanel.linkForAnotherName", {
                      name: link.identity_scientific_name,
                    })
                  : t("externalBotanicalDataPanel.linkForAnotherNameReadOnly", {
                      name: link.identity_scientific_name,
                    })}
              </p>
            )}
            {link.refresh_error && (
              <p className="notice notice--warning" role="status">
                {t(
                  "externalBotanicalDataPanel.refreshFailedRetainedCachedData",
                  { refresh_error: link.refresh_error },
                )}
              </p>
            )}
          </div>
          <div className="actions">
            <a
              className="button-link button--secondary"
              href={gbifTaxonUrl(link.external_id)}
              target="_blank"
              rel="noreferrer"
            >
              {t("externalBotanicalDataPanel.viewTaxonOnGbif")}
            </a>
            {canWrite && (
              <>
                {outdated && (
                  <button
                    className="button--secondary"
                    disabled={busyId !== null}
                    type="button"
                    onClick={() =>
                      void selectTaxon(link.external_id, link.scientific_name)
                    }
                  >
                    {busyId === link.external_id
                      ? t("externalBotanicalDataPanel.linking")
                      : t("externalBotanicalDataPanel.keepLink")}
                  </button>
                )}
                <button
                  className="button--secondary"
                  disabled={busyId !== null}
                  type="button"
                  onClick={() => void refresh()}
                >
                  {busyId === "refresh"
                    ? t("externalBotanicalDataPanel.refreshing")
                    : t("externalBotanicalDataPanel.refresh")}
                </button>
                <OverflowMenu
                  ariaLabel={t(
                    "externalBotanicalDataPanel.moreExternalBotanicalDataActions",
                  )}
                >
                  <>
                    {!outdated && (
                      <button
                        className="button--secondary"
                        disabled={busyId !== null}
                        type="button"
                        onClick={() => {
                          setChanging((value) => !value);
                        }}
                      >
                        {changing
                          ? t("externalBotanicalDataPanel.cancelChange")
                          : t("externalBotanicalDataPanel.changeLink")}
                      </button>
                    )}
                    <button
                      className="button--danger"
                      disabled={busyId !== null}
                      type="button"
                      onClick={() => {
                        void remove();
                      }}
                    >
                      {busyId === "unlink"
                        ? t("externalBotanicalDataPanel.unlinking")
                        : t("externalBotanicalDataPanel.unlink")}
                    </button>
                  </>
                </OverflowMenu>
              </>
            )}
          </div>
        </article>
      )}
      {view !== "occurrences" && !loadingLink && showSearch && (
        <div className="external-search">
          <InfoDisclosure
            label={t("externalBotanicalDataPanel.aboutGbifSearchAndLinking")}
          >
            {t("externalBotanicalDataPanel.searchingSendsThisBotanicalName")}
          </InfoDisclosure>
          <form onSubmit={(event) => void runSearch(event)}>
            <div className="field">
              <FieldLabel required htmlFor={`external-query-${identityId}`}>
                {t("externalBotanicalDataPanel.scientificNameSearch")}
              </FieldLabel>
              <input
                id={`external-query-${identityId}`}
                maxLength={255}
                required
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                }}
              />
            </div>
            <button disabled={searching} type="submit">
              {searching
                ? t("externalBotanicalDataPanel.searchingGbif")
                : t("externalBotanicalDataPanel.searchGbif")}
            </button>
          </form>
          {search && (
            <div aria-live="polite">
              {search.stale && (
                <p className="notice notice--warning">
                  {t("externalBotanicalDataPanel.gbifCouldNotBeReached", {
                    dateTime: dateTime(search.fetched_at),
                  })}
                </p>
              )}
              {search.candidates.length === 0 ? (
                <div className="empty-state">
                  <p>
                    {t(
                      "externalBotanicalDataPanel.noGbifCandidatesFoundAdjust",
                    )}
                  </p>
                </div>
              ) : (
                <div className="external-candidates">
                  {search.candidates.map((candidate) => (
                    <article
                      key={candidate.external_id}
                      className="source-choice"
                    >
                      <h4>
                        <i>{candidate.scientific_name}</i>
                        {candidate.authorship ? ` ${candidate.authorship}` : ""}
                      </h4>
                      <p>
                        {[
                          candidate.rank,
                          candidate.taxonomic_status,
                          candidate.family,
                          candidate.kingdom,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {candidate.accepted_name &&
                        candidate.accepted_external_id !==
                          candidate.external_id && (
                          <p>
                            <strong>
                              {t("externalBotanicalDataPanel.acceptedName")}
                            </strong>{" "}
                            {candidate.accepted_name}
                          </p>
                        )}
                      <p>
                        ID <code>{candidate.external_id}</code>
                        {candidate.match_type
                          ? t("externalBotanicalDataPanel.match", {
                              match_type: candidate.match_type,
                            })
                          : ""}
                        {candidate.confidence !== null
                          ? t("externalBotanicalDataPanel.confidence", {
                              confidence: String(candidate.confidence),
                            })
                          : ""}
                      </p>
                      {(candidate.issues?.length ?? 0) > 0 && (
                        <p>
                          {t("externalBotanicalDataPanel.gbifFlags")}{" "}
                          {candidate.issues?.join(", ")}
                        </p>
                      )}
                      <button
                        className="button--primary"
                        disabled={busyId !== null}
                        type="button"
                        onClick={() =>
                          void selectTaxon(
                            candidate.external_id,
                            candidate.scientific_name,
                          )
                        }
                      >
                        {busyId === candidate.external_id
                          ? t("externalBotanicalDataPanel.linking")
                          : link
                            ? t("externalBotanicalDataPanel.confirmReplacement")
                            : t("externalBotanicalDataPanel.confirmGbifLink")}
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {view !== "source" && !loadingLink && outdated && (
        <p className="notice notice--warning" role="status">
          {t("externalBotanicalDataPanel.mapForAnotherName", {
            name: link.identity_scientific_name,
          })}
        </p>
      )}
      {view !== "source" &&
        !loadingLink &&
        !outdated &&
        (view === "occurrences" ? (
          <MapWorkspace
            label={t("externalBotanicalDataPanel.occurrences")}
            browserLabel={t("externalBotanicalDataPanel.details")}
          >
            <OccurrenceMapPanel
              key={`${identityId}:${link?.external_id ?? "unlinked"}`}
              identityId={identityId}
              link={link}
              wheelZoom
            />
          </MapWorkspace>
        ) : (
          <OccurrenceMapPanel
            key={`${identityId}:${link?.external_id ?? "unlinked"}`}
            identityId={identityId}
            link={link}
          />
        ))}
    </section>
  );
}
