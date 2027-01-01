import { PageFrame } from "../components/PageFrame";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionButton, ActionLink } from "../components/Action";
import { Breadcrumbs } from "../components/CollectionUI";
import { DirectoryTools } from "../components/DirectoryTools";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { getT } from "../i18n";
import { referenceCatalogCatalog } from "../i18n/catalogs/referenceCatalog";
import { formatNumber } from "../i18n/format";
import {
  getSystemReferences,
  type ReferenceSetupIndexStatus,
} from "../settings/api";
import { useRetryFocus } from "../taxonomy/useRetryFocus";
import { wfoUnavailable } from "../taxonomy/wfoAvailability";
import { ErrorReference } from "../shell/ServerErrorNotice";
import {
  addBotanicalIdentitiesFromCatalog,
  linkExistingIdentityToWfo,
  listReferenceCatalogWfoFamilies,
  listReferenceCatalogWfoFamilyGenera,
  listReferenceCatalogWfoGenusTaxa,
  searchReferenceCatalogWfo,
  type BulkCatalogAddEntry,
  type BulkCatalogAddResponse,
  type CatalogPageResponse,
  type CatalogRankFilter,
  type CatalogTaxonRow,
} from "./api";
import "./reference-catalog.css";

const t = getT(referenceCatalogCatalog);

const MAX_BULK_SELECTION = 200;

const ITALIC_RANKS = new Set([
  "genus",
  "subgenus",
  "section",
  "subsection",
  "series",
  "subseries",
  "species",
  "subspecies",
  "variety",
  "subvariety",
  "form",
  "subform",
]);

type HierarchyLevel =
  | { kind: "families" }
  | { kind: "genera"; family: { id: string; name: string } }
  | {
      kind: "taxa";
      family: { id: string; name: string };
      genus: { id: string; name: string };
    };

type LoadState =
  | { status: "loading" }
  | {
      status: "ready";
      items: CatalogTaxonRow[];
      nextCursor: string | null;
      partial: boolean;
      sourceVersion: string;
      wcvpAvailable: boolean;
      wcvpPreparing: boolean;
    }
  | CatalogFailure;

interface CatalogFailure {
  status: "preparing" | "unavailable" | "error";
  message: string;
  requestId: string | null;
}

function catalogFailure(error: unknown): CatalogFailure {
  const availability = wfoUnavailable(error);
  const status = !availability
    ? "error"
    : availability.preparing
      ? "preparing"
      : "unavailable";
  const fallback =
    status === "preparing"
      ? t("catalogScreen.preparingDetail")
      : status === "unavailable"
        ? t("catalogScreen.unavailableDetail")
        : t("catalogScreen.couldNotLoadCatalogue");
  return {
    status,
    message: apiErrorMessage(error, fallback),
    requestId: error instanceof ApiError ? error.requestId : null,
  };
}

function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const body = error.body as { detail?: { message?: unknown } } | null;
    if (typeof body?.detail?.message === "string" && body.detail.message) {
      return body.detail.message;
    }
  }
  return fallback;
}

export function ReferenceCatalogScreen() {
  const auth = useAuth();
  const { capability } = auth;
  const isAuthenticated =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const csrfToken =
    auth.state.status === "authenticated" ? auth.state.csrfToken : null;
  const readOnly =
    auth.state.status === "authenticated" &&
    (auth.state.session.demo_readonly || !auth.state.session.owner);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [rank, setRank] = useState<CatalogRankFilter | "">("");
  const [includeSynonyms, setIncludeSynonyms] = useState(true);
  const [level, setLevel] = useState<HierarchyLevel>({ kind: "families" });
  const [reloadToken, setReloadToken] = useState(0);

  const [loadedResult, setLoadedResult] = useState<{
    key: string;
    state: LoadState;
  } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [wfoStatus, setWfoStatus] = useState<ReferenceSetupIndexStatus | null>(
    null,
  );
  const pageController = useRef<AbortController | null>(null);
  const [pageError, setPageError] = useState<CatalogFailure | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [applyNativeRange, setApplyNativeRange] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<BulkCatalogAddResponse | null>(
    null,
  );
  const [linkedConflicts, setLinkedConflicts] = useState<
    Record<string, "linking" | "linked" | "error">
  >({});

  const addButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed.length === 0) return;
    const handle = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 180);
    return () => {
      window.clearTimeout(handle);
    };
  }, [searchInput]);

  const inSearchMode = debouncedQuery.length >= 2;
  const showShortQueryHint =
    searchInput.trim().length === 1 && debouncedQuery.length < 2;

  const requestKey = useMemo(
    () =>
      JSON.stringify({
        inSearchMode,
        debouncedQuery,
        rank,
        includeSynonyms,
        level,
        reloadToken,
      }),
    [debouncedQuery, inSearchMode, includeSynonyms, level, rank, reloadToken],
  );

  const loadState = useMemo<LoadState>(
    () =>
      loadedResult?.key === requestKey
        ? loadedResult.state
        : { status: "loading" },
    [loadedResult, requestKey],
  );
  const { retried, report } = useRetryFocus(loadState);
  const retry = () => {
    retried();
    setReloadToken((value) => value + 1);
  };

  const fetchPage = useCallback(
    (
      cursor: string | null,
      signal?: AbortSignal,
    ): Promise<CatalogPageResponse> => {
      const rankParam = rank || undefined;
      if (inSearchMode) {
        return searchReferenceCatalogWfo(
          {
            q: debouncedQuery,
            rank: rankParam,
            includeSynonyms,
            cursor,
          },
          capability,
          signal,
        );
      }
      if (level.kind === "families") {
        return listReferenceCatalogWfoFamilies(cursor, capability, signal);
      }
      if (level.kind === "genera") {
        return listReferenceCatalogWfoFamilyGenera(
          level.family.id,
          cursor,
          capability,
          signal,
        );
      }
      return listReferenceCatalogWfoGenusTaxa(
        {
          genusId: level.genus.id,
          rank: rankParam,
          includeSynonyms,
          cursor,
        },
        capability,
        signal,
      );
    },
    [capability, debouncedQuery, inSearchMode, includeSynonyms, level, rank],
  );

  useEffect(() => {
    if (!isAuthenticated) return;
    const controller = new AbortController();

    pageController.current = controller;
    void fetchPage(null, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setPageError(null);
        setWfoStatus(null);
        setLoadingMore(false);
        setLoadedResult({
          key: requestKey,
          state: {
            status: "ready",
            items: page.items,
            nextCursor: page.next_cursor ?? null,
            partial: page.partial,
            sourceVersion: page.source.version,
            wcvpAvailable: page.wcvp_available,
            wcvpPreparing: page.wcvp_preparing,
          },
        });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(caught)) {
          return;
        }
        setPageError(null);
        setWfoStatus(null);
        setLoadingMore(false);
        setLoadedResult({ key: requestKey, state: catalogFailure(caught) });
      });

    return () => {
      controller.abort();
      pageController.current = null;
    };
  }, [fetchPage, isAuthenticated, requestKey]);

  useEffect(() => {
    if (
      !isAuthenticated ||
      (loadState.status !== "preparing" && loadState.status !== "unavailable")
    )
      return;
    const controller = new AbortController();
    void getSystemReferences(capability, controller.signal)
      .then(({ wfo }) => {
        if (!controller.signal.aborted) setWfoStatus(wfo);
      })
      .catch(() => {
        // The catalogue response already explains the failure.
      });
    return () => {
      controller.abort();
    };
  }, [capability, isAuthenticated, loadState]);

  const handleLoadMore = async () => {
    if (loadState.status !== "ready" || !loadState.nextCursor || loadingMore) {
      return;
    }
    const signal = pageController.current?.signal;
    if (!signal) return;
    setPageError(null);
    setLoadingMore(true);
    try {
      const next = await fetchPage(loadState.nextCursor, signal);
      signal.throwIfAborted();
      setLoadedResult((current) => {
        if (current?.key !== requestKey || current.state.status !== "ready") {
          return current;
        }
        const existing = new Set(current.state.items.map((item) => item.id));
        const merged = [
          ...current.state.items,
          ...next.items.filter((item) => !existing.has(item.id)),
        ];
        return {
          key: requestKey,
          state: {
            ...current.state,
            items: merged,
            nextCursor: next.next_cursor ?? null,
            partial: next.partial,
            wcvpAvailable: next.wcvp_available,
            wcvpPreparing: next.wcvp_preparing,
          },
        };
      });
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught)) {
        setPageError(catalogFailure(caught));
      }
    } finally {
      if (pageController.current?.signal === signal) setLoadingMore(false);
    }
  };

  const selectablePageIds = useMemo(() => {
    if (loadState.status !== "ready") return [];
    return loadState.items
      .filter((row) => row.selectable && !row.in_collection_identity_id)
      .map((row) => row.id);
  }, [loadState]);

  const allPageSelected =
    selectablePageIds.length > 0 &&
    selectablePageIds.every((id) => selectedIds.has(id));

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else if (next.size < MAX_BULK_SELECTION) {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        for (const id of selectablePageIds) next.delete(id);
      } else {
        for (const id of selectablePageIds) {
          if (next.size >= MAX_BULK_SELECTION) break;
          next.add(id);
        }
      }
      return next;
    });
  };

  const handleBulkAdd = async () => {
    if (!csrfToken || selectedIds.size === 0 || submitting || readOnly) {
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    const wcvpEnabled =
      loadState.status === "ready" &&
      loadState.wcvpAvailable &&
      applyNativeRange;
    try {
      const result = await addBotanicalIdentitiesFromCatalog(
        {
          wfo_ids: Array.from(selectedIds),
          apply_native_range: wcvpEnabled,
        },
        csrfToken,
        capability,
      );
      setBulkResult(result);
      setLinkedConflicts({});
      setSelectedIds(new Set());
      setReloadToken((value) => value + 1);
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught)) {
        setSubmitError(
          apiErrorMessage(caught, t("catalogScreen.bulkAddFailed")),
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleLinkConflict = async (entry: BulkCatalogAddEntry) => {
    if (
      !csrfToken ||
      !bulkResult ||
      !entry.existing_identity_id ||
      !entry.existing_identity_updated_at ||
      !entry.resolved_wfo_id ||
      readOnly
    ) {
      return;
    }
    const key = entry.requested_wfo_id;
    setLinkedConflicts((prev) => ({ ...prev, [key]: "linking" }));
    try {
      await linkExistingIdentityToWfo(
        entry.existing_identity_id,
        {
          source_taxon_id: entry.resolved_wfo_id,
          checksum: bulkResult.wfo_checksum,
          expected_version: null,
          identity_updated_at: entry.existing_identity_updated_at,
        },
        csrfToken,
        capability,
      );
      setLinkedConflicts((prev) => ({ ...prev, [key]: "linked" }));
      setReloadToken((value) => value + 1);
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught)) {
        setLinkedConflicts((prev) => ({ ...prev, [key]: "error" }));
      }
    }
  };

  const showRankAndSynonymControls = inSearchMode || level.kind === "taxa";

  const wcvpStatusLabel =
    loadState.status === "ready"
      ? loadState.wcvpAvailable
        ? t("catalogScreen.wcvpStatusAvailable")
        : loadState.wcvpPreparing
          ? t("catalogScreen.wcvpStatusPreparing")
          : t("catalogScreen.wcvpStatusUnavailable")
      : null;

  const entryOutcomeText = (entry: BulkCatalogAddEntry): string => {
    if (entry.status === "created") {
      const hasRange =
        entry.native_range_status === "applied" &&
        entry.applied_place_count > 0;
      const hasOrigin = entry.origin_distribution_status === "applied";
      if (hasRange && hasOrigin) {
        return t("catalogScreen.resultCreatedWithRangeAndOrigin", {
          count: entry.applied_place_count,
        });
      }
      if (hasRange) {
        return t("catalogScreen.resultCreatedWithRange", {
          count: entry.applied_place_count,
        });
      }
      if (hasOrigin) {
        return t("catalogScreen.resultCreatedWithOrigin");
      }
      return t("catalogScreen.resultCreated");
    }
    if (entry.status === "needs_review") {
      return t("catalogScreen.resultNeedsReview");
    }
    if (entry.status === "already_in_collection") {
      return t("catalogScreen.resultAlreadyInCollection");
    }
    if (entry.status === "conflict") {
      return t("catalogScreen.resultConflict");
    }
    return entry.message ?? t("catalogScreen.resultFailed");
  };

  return (
    <section
      aria-labelledby="reference-catalog-title"
      className="workspace reference-catalog-page"
    >
      <Breadcrumbs
        items={[
          { label: t("catalogScreen.explore"), href: "#/explore" },
          { label: t("catalogScreen.botanicalCatalogue") },
        ]}
      />
      <PageFrame
        eyebrow={t("catalogScreen.explore")}
        title={t("catalogScreen.botanicalCatalogue")}
        titleId="reference-catalog-title"
        description={t("catalogScreen.description")}
        directory
        tools={
          <DirectoryTools
            name={t("catalogScreen.botanicalCatalogue")}
            search={
              <DirectorySearch
                id="reference-catalog-search"
                label={t("catalogScreen.searchLabel")}
                placeholder={t("catalogScreen.searchPlaceholder")}
                value={searchInput}
                onChange={(nextValue) => {
                  setSearchInput(nextValue);
                  if (nextValue.trim().length === 0) setDebouncedQuery("");
                }}
                hideLabel
                maxLength={200}
              />
            }
            filters={
              showRankAndSynonymControls ? (
                <div className="reference-catalog-controls">
                  <label className="reference-catalog-filter">
                    <span>{t("catalogScreen.rankFilter")}</span>
                    <select
                      aria-label={t("catalogScreen.rankFilter")}
                      value={rank}
                      onChange={(event) => {
                        setRank(event.target.value as CatalogRankFilter | "");
                      }}
                    >
                      <option value="">{t("catalogScreen.allRanks")}</option>
                      <option value="species">
                        {t("catalogScreen.rankOptionSpecies")}
                      </option>
                      <option value="subspecies">
                        {t("catalogScreen.rankOptionSubspecies")}
                      </option>
                      <option value="variety">
                        {t("catalogScreen.rankOptionVariety")}
                      </option>
                      <option value="form">
                        {t("catalogScreen.rankOptionForm")}
                      </option>
                      <option value="genus">
                        {t("catalogScreen.rankOptionGenus")}
                      </option>
                      <option value="family">
                        {t("catalogScreen.rankOptionFamily")}
                      </option>
                    </select>
                  </label>
                  <label className="reference-catalog-toggle">
                    <input
                      type="checkbox"
                      checked={includeSynonyms}
                      onChange={(event) => {
                        setIncludeSynonyms(event.target.checked);
                      }}
                    />
                    <span>{t("catalogScreen.showSynonyms")}</span>
                  </label>
                </div>
              ) : undefined
            }
          />
        }
      />

      {showShortQueryHint && (
        <p className="notice" role="status">
          {t("catalogScreen.enterAtLeastTwoCharacters")}
        </p>
      )}

      {submitError && (
        <p className="notice notice--error" role="alert">
          {submitError}
        </p>
      )}

      {!inSearchMode &&
        loadState.status !== "preparing" &&
        loadState.status !== "unavailable" && (
          <nav
            aria-label={t("catalogScreen.browseHierarchy")}
            className="reference-catalog-hierarchy-nav"
          >
            {level.kind === "families" ? (
              <span className="reference-catalog-crumb--current">
                {t("catalogScreen.allFamilies")}
              </span>
            ) : (
              <button
                type="button"
                className="reference-catalog-crumb"
                onClick={() => {
                  setLevel({ kind: "families" });
                }}
              >
                {t("catalogScreen.allFamilies")}
              </button>
            )}
            {level.kind !== "families" && (
              <>
                <span
                  aria-hidden="true"
                  className="reference-catalog-crumb-sep"
                >
                  ›
                </span>
                {level.kind === "genera" ? (
                  <span className="reference-catalog-crumb--current">
                    {level.family.name}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="reference-catalog-crumb"
                    onClick={() => {
                      setLevel({ kind: "genera", family: level.family });
                    }}
                  >
                    {level.family.name}
                  </button>
                )}
              </>
            )}
            {level.kind === "taxa" && (
              <>
                <span
                  aria-hidden="true"
                  className="reference-catalog-crumb-sep"
                >
                  ›
                </span>
                <span className="reference-catalog-crumb--current">
                  <BotanicalName label={level.genus.name} />
                </span>
              </>
            )}
          </nav>
        )}

      {loadState.status === "ready" && (
        <div
          ref={report}
          tabIndex={-1}
          className="reference-catalog-source-bar"
        >
          <span>
            {t("catalogScreen.sourceSummary", {
              version: loadState.sourceVersion,
            })}
          </span>
          {wcvpStatusLabel && <span>{wcvpStatusLabel}</span>}
        </div>
      )}

      {loadState.status === "loading" && (
        <p ref={report} tabIndex={-1} className="notice" role="status">
          {t("catalogScreen.loadingCatalogue")}
        </p>
      )}

      {(loadState.status === "preparing" ||
        loadState.status === "unavailable") && (
        <div className="reference-catalog-unavailable" role="status">
          <h2 ref={report} tabIndex={-1}>
            {loadState.status === "preparing"
              ? t("catalogScreen.preparingHeading")
              : t("catalogScreen.unavailableHeading")}
          </h2>
          <p>{loadState.message}</p>
          {wfoStatus?.state === "failed" && wfoStatus.reason && (
            <p>{wfoStatus.reason}</p>
          )}
          {wfoStatus?.state === "preparing" &&
            wfoStatus.status !== "preparing" &&
            wfoStatus.status !== loadState.message && <p>{wfoStatus.status}</p>}
          {loadState.requestId && (
            <ErrorReference requestId={loadState.requestId} />
          )}
          <div className="actions">
            <ActionLink
              className="button--secondary"
              icon="layers"
              href="#/data-sources"
            >
              {t("catalogScreen.openDataSources")}
            </ActionLink>
            <ActionButton variant="secondary" onClick={retry}>
              {t("catalogScreen.retry")}
            </ActionButton>
          </div>
        </div>
      )}

      {loadState.status === "error" && (
        <div className="notice notice--error" role="alert">
          <p ref={report} tabIndex={-1}>
            {loadState.message}
          </p>
          {loadState.requestId && (
            <ErrorReference requestId={loadState.requestId} />
          )}
          <ActionButton variant="secondary" onClick={retry}>
            {t("catalogScreen.retry")}
          </ActionButton>
        </div>
      )}

      {loadState.status === "ready" && (
        <>
          {!readOnly && selectablePageIds.length > 0 && (
            <div className="reference-catalog-list-header">
              <ActionButton variant="secondary" onClick={toggleSelectPage}>
                {allPageSelected
                  ? t("catalogScreen.unselectAllOnPage")
                  : t("catalogScreen.selectAllOnPage")}
              </ActionButton>
              {selectedIds.size >= MAX_BULK_SELECTION && (
                <span className="field-help">
                  {t("catalogScreen.bulkLimitReached", {
                    max: formatNumber(MAX_BULK_SELECTION),
                  })}
                </span>
              )}
            </div>
          )}

          {loadState.items.length === 0 ? (
            <div className="empty-state">
              <p>{t("catalogScreen.noResults")}</p>
            </div>
          ) : (
            <ul className="reference-catalog-list">
              {loadState.items.map((row) => {
                const inCollection = Boolean(row.in_collection_identity_id);
                const checked = selectedIds.has(row.id);
                const disabledCheckbox =
                  !row.selectable ||
                  inCollection ||
                  (!checked && selectedIds.size >= MAX_BULK_SELECTION);
                const canDrillFamily =
                  !inSearchMode &&
                  level.kind === "families" &&
                  row.rank === "family";
                const canDrillGenus =
                  !inSearchMode &&
                  level.kind === "genera" &&
                  row.rank === "genus";

                return (
                  <li
                    key={row.id}
                    className={`reference-catalog-row${checked ? " reference-catalog-row--selected" : ""}`}
                  >
                    <div className="reference-catalog-row__main">
                      {!readOnly && (
                        <input
                          type="checkbox"
                          className="reference-catalog-row__checkbox"
                          aria-label={t("catalogScreen.selectTaxon", {
                            name: row.scientific_name,
                          })}
                          checked={checked}
                          disabled={disabledCheckbox}
                          title={
                            !row.selectable
                              ? t("catalogScreen.unplacedReason")
                              : undefined
                          }
                          onChange={() => {
                            toggleSelection(row.id);
                          }}
                        />
                      )}
                      <div className="reference-catalog-row__body">
                        <div className="reference-catalog-row__title">
                          {ITALIC_RANKS.has(row.rank) ? (
                            <BotanicalName label={row.scientific_name} />
                          ) : (
                            <strong>{row.scientific_name}</strong>
                          )}
                          {row.authorship && (
                            <span className="reference-catalog-row__authorship">
                              {row.authorship}
                            </span>
                          )}
                        </div>
                        <div className="reference-catalog-row__meta">
                          <span className="reference-catalog-badge">
                            {row.rank}
                          </span>
                          {row.family && row.rank !== "family" && (
                            <span>{row.family}</span>
                          )}
                          {row.status === "synonym" && row.accepted_name && (
                            <span className="reference-catalog-badge reference-catalog-badge--synonym">
                              {t("catalogScreen.synonymOf", {
                                acceptedName: row.accepted_name,
                              })}
                            </span>
                          )}
                          {!row.selectable && (
                            <span className="reference-catalog-badge reference-catalog-badge--unplaced">
                              {t("catalogScreen.unplacedReason")}
                            </span>
                          )}
                          {row.in_collection_identity_id && (
                            <a
                              href={`#/identities/${row.in_collection_identity_id}`}
                              className="reference-catalog-badge reference-catalog-badge--in-collection"
                            >
                              {t("catalogScreen.inCollection")}
                            </a>
                          )}
                        </div>
                      </div>
                    </div>

                    {(canDrillFamily || canDrillGenus) && (
                      <div className="reference-catalog-row__actions">
                        {canDrillFamily && (
                          <ActionButton
                            variant="secondary"
                            trailingIcon="chevron-right"
                            onClick={() => {
                              setLevel({
                                kind: "genera",
                                family: {
                                  id: row.id,
                                  name: row.scientific_name,
                                },
                              });
                            }}
                          >
                            {t("catalogScreen.browseGenera")}
                          </ActionButton>
                        )}
                        {canDrillGenus && (
                          <ActionButton
                            variant="secondary"
                            trailingIcon="chevron-right"
                            onClick={() => {
                              setLevel({
                                kind: "taxa",
                                family: level.family,
                                genus: {
                                  id: row.id,
                                  name: row.scientific_name,
                                },
                              });
                            }}
                          >
                            {t("catalogScreen.browseTaxa")}
                          </ActionButton>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {pageError && (
            <div className="notice" role="status">
              <p>{pageError.message}</p>
              {pageError.status !== "error" && (
                <a href="#/data-sources">
                  {t("catalogScreen.openDataSources")}
                </a>
              )}
              {pageError.requestId && (
                <ErrorReference requestId={pageError.requestId} />
              )}
            </div>
          )}
          {loadState.nextCursor && (
            <div className="reference-catalog-load-more">
              {loadState.partial && (
                <p className="field-help">
                  {t("catalogScreen.partialScanNote")}
                </p>
              )}
              <ActionButton
                variant="secondary"
                disabled={loadingMore}
                onClick={() => {
                  void handleLoadMore();
                }}
              >
                {loadingMore
                  ? t("catalogScreen.loadingMore")
                  : pageError
                    ? t("catalogScreen.retry")
                    : t("catalogScreen.loadMore")}
              </ActionButton>
            </div>
          )}
        </>
      )}

      {!readOnly && selectedIds.size > 0 && (
        <aside
          aria-label={t("catalogScreen.selectionTrayLabel")}
          className="reference-catalog-tray"
        >
          <div className="reference-catalog-tray__info">
            <span className="reference-catalog-tray__count">
              {t("catalogScreen.selectedCount", { count: selectedIds.size })}
            </span>
            <label className="reference-catalog-toggle">
              <input
                type="checkbox"
                checked={
                  loadState.status === "ready" &&
                  loadState.wcvpAvailable &&
                  applyNativeRange
                }
                disabled={
                  loadState.status !== "ready" || !loadState.wcvpAvailable
                }
                onChange={(event) => {
                  setApplyNativeRange(event.target.checked);
                }}
              />
              <span>{t("catalogScreen.applyNativeRange")}</span>
            </label>
            {loadState.status === "ready" && !loadState.wcvpAvailable && (
              <span className="field-help">
                {loadState.wcvpPreparing
                  ? t("catalogScreen.applyNativeRangePreparing")
                  : t("catalogScreen.applyNativeRangeDisabled")}
              </span>
            )}
          </div>
          <div className="reference-catalog-tray__actions">
            <ActionButton
              variant="secondary"
              disabled={submitting}
              onClick={() => {
                setSelectedIds(new Set());
              }}
            >
              {t("catalogScreen.clearSelection")}
            </ActionButton>
            <ActionButton
              ref={addButtonRef}
              icon="add"
              disabled={submitting}
              onClick={() => {
                void handleBulkAdd();
              }}
            >
              {submitting
                ? t("catalogScreen.addingToCollection")
                : t("catalogScreen.addToCollection")}
            </ActionButton>
          </div>
        </aside>
      )}

      {bulkResult && (
        <TaskDialog
          title={t("catalogScreen.resultDialogTitle")}
          returnFocusTo={addButtonRef}
          onClose={() => {
            setBulkResult(null);
          }}
        >
          <div className="reference-catalog-results">
            <ul className="reference-catalog-results__summary">
              {bulkResult.summary.created > 0 && (
                <li className="reference-catalog-badge">
                  {t("catalogScreen.summaryCreated", {
                    count: formatNumber(bulkResult.summary.created),
                  })}
                </li>
              )}
              {bulkResult.summary.needs_review > 0 && (
                <li className="reference-catalog-badge reference-catalog-badge--synonym">
                  {t("catalogScreen.summaryNeedsReview", {
                    count: formatNumber(bulkResult.summary.needs_review),
                  })}
                </li>
              )}
              {bulkResult.summary.already_in_collection > 0 && (
                <li className="reference-catalog-badge">
                  {t("catalogScreen.summaryAlreadyInCollection", {
                    count: formatNumber(
                      bulkResult.summary.already_in_collection,
                    ),
                  })}
                </li>
              )}
              {bulkResult.summary.conflict > 0 && (
                <li className="reference-catalog-badge reference-catalog-badge--synonym">
                  {t("catalogScreen.summaryConflicts", {
                    count: bulkResult.summary.conflict,
                  })}
                </li>
              )}
              {bulkResult.summary.failed > 0 && (
                <li className="reference-catalog-badge reference-catalog-badge--unplaced">
                  {t("catalogScreen.summaryFailed", {
                    count: formatNumber(bulkResult.summary.failed),
                  })}
                </li>
              )}
            </ul>

            <ul className="reference-catalog-results__list">
              {bulkResult.results.map((entry, index) => {
                const linkState = linkedConflicts[entry.requested_wfo_id];
                const identityHref = entry.identity_id
                  ? `#/identities/${entry.identity_id}`
                  : entry.existing_identity_id
                    ? `#/identities/${entry.existing_identity_id}`
                    : null;
                return (
                  <li
                    key={`${entry.requested_wfo_id}-${String(index)}`}
                    className="reference-catalog-results__item"
                  >
                    <div className="reference-catalog-results__item-main">
                      <BotanicalName
                        label={entry.scientific_name ?? entry.requested_wfo_id}
                      />
                      <span className="field-help">
                        {entryOutcomeText(entry)}
                      </span>
                      {linkState === "error" && (
                        <span className="field-error" role="alert">
                          {t("catalogScreen.couldNotLinkExistingIdentity")}
                        </span>
                      )}
                    </div>
                    <div className="reference-catalog-row__actions">
                      {identityHref && (
                        <ActionLink
                          className="button--secondary"
                          href={identityHref}
                          onClick={() => {
                            setBulkResult(null);
                          }}
                        >
                          {t("catalogScreen.openIdentity")}
                        </ActionLink>
                      )}
                      {!readOnly &&
                        entry.status === "conflict" &&
                        entry.existing_identity_id &&
                        entry.existing_identity_updated_at &&
                        entry.resolved_wfo_id &&
                        (linkState === "linked" ? (
                          <span className="reference-catalog-badge reference-catalog-badge--in-collection">
                            {t("catalogScreen.linkConflictSuccess")}
                          </span>
                        ) : (
                          <ActionButton
                            variant="secondary"
                            disabled={linkState === "linking"}
                            onClick={() => {
                              void handleLinkConflict(entry);
                            }}
                          >
                            {linkState === "linking"
                              ? t("catalogScreen.linkingExistingIdentity")
                              : t("catalogScreen.linkExistingIdentity")}
                          </ActionButton>
                        ))}
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="actions">
              <ActionButton
                variant="secondary"
                onClick={() => {
                  setBulkResult(null);
                }}
              >
                {t("catalogScreen.close")}
              </ActionButton>
            </div>
          </div>
        </TaskDialog>
      )}
    </section>
  );
}
