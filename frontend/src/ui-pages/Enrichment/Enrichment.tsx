import { isLeavingPage } from "../../shell/shownPage";
import {
  DirectorySkeleton,
  LoadingRegion,
} from "../../components/async/Skeleton";
import { PageFrame } from "../../components/PageFrame";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
  type ProtectedRequestCapability,
} from "../../auth/api";
import { useAuth } from "../../auth/context";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { RecordTabs } from "../../components/detail";
import { DirectoryPage } from "../../components/DirectoryPage";
import {
  DirectoryFilterSelect,
  DirectorySearch,
  DirectoryTools,
  type ActiveDirectoryFilter,
} from "../../components/DirectoryTools";
import { Icon } from "../../components/Icon";
import { BotanicalName } from "../../components/ReferenceUI";
import { Tooltip } from "../../components/Tooltip";
import { usePhoneWidth } from "../../components/usePhoneWidth";
import { EmptyState, ErrorState } from "../../components/WorkspaceUI";
import {
  acceptCommonsPhotoSuggestion,
  dismissCommonsPhotoSuggestion,
  listAllMatchingEnrichmentIdentityIds,
  listEnrichmentIdentities,
  listEnrichmentReview,
  listEnrichmentSources,
  runBulkEnrichment,
  type EnrichmentFilterStatus,
  type EnrichmentIdentityRow,
  type EnrichmentReviewItem,
  type EnrichmentSort,
  type EnrichmentSourceCell,
  type SourceSetting,
} from "../../enrichment-sources/api";
import {
  availabilityLabel,
  cellChipMeta,
  linkedRangeLabel,
  sourceName,
} from "../../enrichment-sources/labels";
import { SourceReasonPopover } from "../../enrichment-sources/SourceReasonPopover";
import "../../enrichment-sources/enrichment-sources.css";
import { getT } from "../../i18n";
import { enrichmentSourcesCatalog } from "../../i18n/catalogs/enrichmentSources";
import { dateTimeFormat } from "../../i18n/format";
import { saveLocalCopy } from "../../media/api";
import {
  enrichmentHash,
  readEnrichmentState,
  type EnrichmentPageState,
} from "./state";
import "./enrichment-page.css";

const t = getT(enrichmentSourcesCatalog);

const PAGE_SIZE = 50;
const BULK_CHUNK_SIZE = 100;

interface BulkProgressState {
  preparing: boolean;
  done: number;
  total: number;
  cancelling: boolean;
}

interface BulkSummaryState {
  done: number;
  total: number;
  cancelled: boolean;
  linked: number;
  needsReview: number;
  notFound: number;
  unavailable: number;
  failed: number;
  skipped: number;
  onlineScheduled: number;
  batchErrors: number;
}

function isSafeHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function conflictMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  if (typeof error.body === "object" && error.body !== null) {
    const detail = (error.body as { detail?: unknown }).detail;
    if (
      typeof detail === "object" &&
      detail !== null &&
      typeof (detail as { message?: unknown }).message === "string"
    ) {
      return (detail as { message: string }).message;
    }
    if (typeof detail === "string") return detail;
  }
  return null;
}

function formatCheckedAt(value: string | null | undefined): string {
  if (!value) return t("page.tooltipNeverChecked");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t("page.tooltipNeverChecked");
  return t("page.tooltipCheckedAt", {
    date: dateTimeFormat(
      { dateStyle: "medium", timeStyle: "short" },
      "device",
    ).format(date),
  });
}

function statusFilterLabel(value: EnrichmentFilterStatus): string {
  switch (value) {
    case "linked":
      return t("status.linked");
    case "needs_review":
      return t("status.needs_review");
    case "not_found":
      return t("status.not_found");
    case "unavailable":
      return t("status.unavailable");
    case "failed":
      return t("status.failed");
    case "excluded":
      return t("page.chipExcluded");
    case "never_checked":
      return t("page.chipNeverChecked");
  }
}

function SourceStatusChip({
  identityId,
  sourceKey,
  cell,
  availability,
  readOnly,
  csrfToken,
  capability,
  onRetried,
}: {
  identityId: string;
  sourceKey: string;
  cell: EnrichmentSourceCell | undefined;
  availability?: SourceSetting["availability"];
  readOnly: boolean;
  csrfToken: string;
  capability: ProtectedRequestCapability;
  onRetried: () => void;
}) {
  const effective: EnrichmentSourceCell = cell ?? {
    status: "never_checked",
    excluded: false,
    pending: false,
    reason_code: null,
    reason: null,
    checked_at: null,
  };
  const meta = cellChipMeta(effective);
  const checkedText = formatCheckedAt(effective.checked_at);
  const isInteractive =
    !effective.excluded &&
    !effective.pending &&
    (effective.status !== "linked" ||
      linkedRangeLabel(effective.reason_code) !== null) &&
    effective.status !== "dismissed";

  if (isInteractive) {
    return (
      <SourceReasonPopover
        identityId={identityId}
        sourceKey={sourceKey}
        cell={effective}
        availability={availability}
        checkedText={checkedText}
        readOnly={readOnly}
        csrfToken={csrfToken}
        capability={capability}
        onRetried={onRetried}
      />
    );
  }

  return (
    <Tooltip content={checkedText}>
      <span
        tabIndex={0}
        className={`enrichment-chip enrichment-chip--${meta.tone}`}
        aria-label={`${sourceName(sourceKey)}: ${meta.label}. ${checkedText}`}
      >
        <Icon name={meta.icon} />
        <span>{meta.label}</span>
      </span>
    </Tooltip>
  );
}

export function Enrichment() {
  const auth = useAuth();
  const { capability } = auth;
  const phone = usePhoneWidth();
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const readOnly =
    auth.state.status !== "authenticated" ||
    !auth.state.session.owner ||
    auth.state.session.demo_readonly;
  const csrfToken = isPresentationRetainedState(auth.state)
    ? activeCsrfToken(auth.state)
    : "";

  const [state, setState] = useState<EnrichmentPageState>(() =>
    readEnrichmentState(),
  );
  const [sources, setSources] = useState<SourceSetting[]>([]);
  const [sourceStatus, setSourceStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");

  const [overviewResult, setOverviewResult] = useState<
    | {
        key: string;
        status: "ready";
        items: EnrichmentIdentityRow[];
        nextCursor: string | null;
        totalCount: number;
      }
    | { key: string; status: "error"; requestId: string | null }
    | null
  >(null);
  const [overviewCursors, setOverviewCursors] = useState<(string | null)[]>([
    null,
  ]);
  const [overviewPageIndex, setOverviewPageIndex] = useState(0);

  const [reviewResult, setReviewResult] = useState<
    | {
        key: string;
        status: "ready";
        items: EnrichmentReviewItem[];
        nextCursor: string | null;
        totalCount: number;
      }
    | { key: string; status: "error"; requestId: string | null }
    | null
  >(null);
  const [reviewCursors, setReviewCursors] = useState<(string | null)[]>([null]);
  const [reviewPageIndex, setReviewPageIndex] = useState(0);
  const [reviewTotalBadge, setReviewTotalBadge] = useState<number | null>(null);

  const [reloadToken, setReloadToken] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmAllOpen, setConfirmAllOpen] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<BulkProgressState | null>(
    null,
  );
  const [bulkSummary, setBulkSummary] = useState<BulkSummaryState | null>(null);
  const [photoBusyId, setPhotoBusyId] = useState<string | null>(null);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const cancelRequestedRef = useRef(false);
  const prepareAbortRef = useRef<AbortController | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const runAllTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const sync = () => {
      if (isLeavingPage()) return;
      setState(readEnrichmentState());
      setOverviewCursors([null]);
      setOverviewPageIndex(0);
      setReviewCursors([null]);
      setReviewPageIndex(0);
      setSelectedIds(new Set());
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const updateState = useCallback(
    (patch: Partial<EnrichmentPageState>) => {
      if (isLeavingPage()) return;
      const next = { ...state, ...patch };
      const nextHash = enrichmentHash(next);
      if (nextHash !== window.location.hash) {
        window.history.replaceState(window.history.state, "", nextHash);
      }
      setState(next);
      setOverviewCursors([null]);
      setOverviewPageIndex(0);
      setReviewCursors([null]);
      setReviewPageIndex(0);
      setSelectedIds(new Set());
    },
    [state],
  );

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    listEnrichmentSources(capability, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return;
        setSources(list);
        setSourceStatus("ready");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        setSources([]);
        setSourceStatus("error");
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    listEnrichmentReview({ limit: 1 }, capability, controller.signal)
      .then((result) => {
        setReviewTotalBadge(result.totalCount);
      })
      .catch(() => {
        // Non-critical count badge
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, reloadToken]);

  const activeOverviewCursor = overviewCursors[overviewPageIndex] ?? null;
  const overviewQueryKey = JSON.stringify([
    state.source,
    state.status,
    state.q,
    state.sort,
    activeOverviewCursor,
    reloadToken,
  ]);
  const overviewState =
    overviewResult?.key === overviewQueryKey
      ? overviewResult
      : ({ status: "loading" } as const);

  useEffect(() => {
    if (!authorized || state.tab !== "overview") return;
    const controller = new AbortController();
    listEnrichmentIdentities(
      {
        source: state.source || undefined,
        status: state.status || undefined,
        q: state.q || undefined,
        sort: state.sort,
        limit: PAGE_SIZE,
        cursor: activeOverviewCursor,
      },
      capability,
      controller.signal,
    )
      .then((result) => {
        setOverviewResult({
          key: overviewQueryKey,
          status: "ready",
          items: result.items,
          nextCursor: result.nextCursor,
          totalCount: result.totalCount ?? result.items.length,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        setOverviewResult({
          key: overviewQueryKey,
          status: "error",
          requestId: error instanceof ApiError ? error.requestId : null,
        });
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    state.tab,
    state.source,
    state.status,
    state.q,
    state.sort,
    activeOverviewCursor,
    reloadToken,
    overviewQueryKey,
  ]);

  const activeReviewCursor = reviewCursors[reviewPageIndex] ?? null;
  const reviewQueryKey = JSON.stringify([
    state.source,
    activeReviewCursor,
    reloadToken,
  ]);
  const reviewState =
    reviewResult?.key === reviewQueryKey
      ? reviewResult
      : ({ status: "loading" } as const);

  useEffect(() => {
    if (!authorized || state.tab !== "review") return;
    const controller = new AbortController();
    listEnrichmentReview(
      {
        source: state.source || undefined,
        limit: PAGE_SIZE,
        cursor: activeReviewCursor,
      },
      capability,
      controller.signal,
    )
      .then((result) => {
        setReviewResult({
          key: reviewQueryKey,
          status: "ready",
          items: result.items,
          nextCursor: result.nextCursor,
          totalCount: result.totalCount ?? result.items.length,
        });
        if (!state.source) {
          setReviewTotalBadge(result.totalCount ?? result.items.length);
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        setReviewResult({
          key: reviewQueryKey,
          status: "error",
          requestId: error instanceof ApiError ? error.requestId : null,
        });
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    state.tab,
    state.source,
    activeReviewCursor,
    reloadToken,
    reviewQueryKey,
  ]);

  const hasActiveSource = useMemo(
    () =>
      sourceStatus === "ready" &&
      sources.some((item) => item.enabled && item.availability === "ready"),
    [sources, sourceStatus],
  );
  const sourceHints =
    sourceStatus === "error"
      ? [t("page.sourceStatusError")]
      : sourceStatus !== "ready"
        ? []
        : !sources.some((item) => item.enabled)
          ? [t("page.reviewEmptyNoActiveSources")]
          : sources.flatMap((source) => {
              const label =
                source.enabled && availabilityLabel(source.availability);
              return label
                ? [
                    t("page.sourceAvailability", {
                      name: sourceName(source.key),
                      status: label,
                    }),
                  ]
                : [];
            });

  const pageItems = overviewState.status === "ready" ? overviewState.items : [];
  const selectedOnPageCount = pageItems.filter((row) =>
    selectedIds.has(row.id),
  ).length;
  const allOnPageSelected =
    pageItems.length > 0 && selectedOnPageCount === pageItems.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedOnPageCount > 0 && selectedOnPageCount < pageItems.length;
    }
  }, [selectedOnPageCount, pageItems.length]);

  const toggleSelectAllPage = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const row of pageItems) {
        if (checked) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  };

  const toggleRow = (id: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const runBulkIds = async (targetIds: string[]) => {
    if (targetIds.length === 0) return;
    cancelRequestedRef.current = false;
    setBulkSummary(null);
    setBulkProgress({
      preparing: false,
      done: 0,
      total: targetIds.length,
      cancelling: false,
    });

    const summary: BulkSummaryState = {
      done: 0,
      total: targetIds.length,
      cancelled: false,
      linked: 0,
      needsReview: 0,
      notFound: 0,
      unavailable: 0,
      failed: 0,
      skipped: 0,
      onlineScheduled: 0,
      batchErrors: 0,
    };

    const isCancelRequested = () => cancelRequestedRef.current;

    for (let offset = 0; offset < targetIds.length; offset += BULK_CHUNK_SIZE) {
      if (isCancelRequested()) {
        summary.cancelled = true;
        break;
      }
      const chunk = targetIds.slice(offset, offset + BULK_CHUNK_SIZE);
      try {
        const res = await runBulkEnrichment(chunk, csrfToken, capability);
        summary.linked += res.linked;
        summary.needsReview += res.needs_review;
        summary.notFound += res.not_found;
        summary.unavailable += res.unavailable;
        summary.failed += res.failed;
        summary.skipped += res.skipped;
        summary.onlineScheduled += res.online_scheduled;
      } catch (error: unknown) {
        if (isExpectedAuthCancellation(error)) {
          setBulkProgress(null);
          return;
        }
        summary.batchErrors += 1;
      }
      summary.done += chunk.length;
      setBulkProgress({
        preparing: false,
        done: summary.done,
        total: targetIds.length,
        cancelling: isCancelRequested(),
      });
    }

    setBulkProgress(null);
    setBulkSummary(summary);
    setSelectedIds(new Set());
    setReloadToken((n) => n + 1);
  };

  const handleConfirmRunAllMatching = async () => {
    setConfirmAllOpen(false);
    cancelRequestedRef.current = false;
    setBulkSummary(null);
    const controller = new AbortController();
    prepareAbortRef.current = controller;
    setBulkProgress({
      preparing: true,
      done: 0,
      total: overviewState.status === "ready" ? overviewState.totalCount : 0,
      cancelling: false,
    });
    try {
      const ids = await listAllMatchingEnrichmentIdentityIds(
        {
          source: state.source || undefined,
          status: state.status || undefined,
          q: state.q || undefined,
          sort: state.sort,
        },
        capability,
        controller.signal,
      );
      prepareAbortRef.current = null;
      const isCancelRequested = () => cancelRequestedRef.current;
      if (isCancelRequested() || ids.length === 0) {
        setBulkProgress(null);
        return;
      }
      await runBulkIds(ids);
    } catch (error: unknown) {
      prepareAbortRef.current = null;
      setBulkProgress(null);
      if (
        (error instanceof DOMException && error.name === "AbortError") ||
        controller.signal.aborted ||
        isExpectedAuthCancellation(error)
      ) {
        return;
      }
      setBulkSummary({
        done: 0,
        total: overviewState.status === "ready" ? overviewState.totalCount : 0,
        cancelled: false,
        linked: 0,
        needsReview: 0,
        notFound: 0,
        unavailable: 0,
        failed: 0,
        skipped: 0,
        onlineScheduled: 0,
        batchErrors: 1,
      });
    }
  };

  const handleAcceptCommons = async (identityId: string) => {
    setPhotoBusyId(identityId);
    setReviewError(null);
    setReviewNotice(null);
    try {
      const next = await acceptCommonsPhotoSuggestion(
        identityId,
        csrfToken,
        capability,
      );
      const commons = next.sources.find((item) => item.key === "commons");
      if (commons?.media_asset_id) {
        try {
          await saveLocalCopy(commons.media_asset_id, csrfToken, capability);
          setReviewNotice(t("panel.photoAdded"));
        } catch (copyError: unknown) {
          if (!isExpectedAuthCancellation(copyError)) {
            setReviewNotice(t("panel.photoAddedCopyFailed"));
          }
        }
      } else {
        setReviewNotice(t("panel.photoAdded"));
      }
      setReloadToken((n) => n + 1);
    } catch (error: unknown) {
      if (!isExpectedAuthCancellation(error)) {
        setReviewError(conflictMessage(error) ?? t("panel.photoActionFailed"));
      }
    } finally {
      setPhotoBusyId(null);
    }
  };

  const handleDismissCommons = async (identityId: string) => {
    setPhotoBusyId(identityId);
    setReviewError(null);
    setReviewNotice(null);
    try {
      await dismissCommonsPhotoSuggestion(identityId, csrfToken, capability);
      setReloadToken((n) => n + 1);
    } catch (error: unknown) {
      if (!isExpectedAuthCancellation(error)) {
        setReviewError(conflictMessage(error) ?? t("panel.photoActionFailed"));
      }
    } finally {
      setPhotoBusyId(null);
    }
  };

  const activeFilters = useMemo<ActiveDirectoryFilter[]>(() => {
    const chips: ActiveDirectoryFilter[] = [];
    if (state.source) {
      chips.push({
        label: t("page.filterSource"),
        value: sourceName(state.source),
        onRemove: () => {
          updateState({ source: "" });
        },
      });
    }
    if (state.tab === "overview" && state.status) {
      chips.push({
        label: t("page.filterStatus"),
        value: statusFilterLabel(state.status),
        onRemove: () => {
          updateState({ status: "" });
        },
      });
    }
    return chips;
  }, [state.source, state.status, state.tab, updateState]);

  const sourceOptions = useMemo(
    () => [
      { value: "", label: t("page.filterSourceAll") },
      ...sources.map((item) => ({
        value: item.key,
        label: sourceName(item.key),
      })),
    ],
    [sources],
  );

  const statusOptions = useMemo(
    () => [
      { value: "", label: t("page.filterStatusAll") },
      { value: "never_checked", label: t("page.chipNeverChecked") },
      { value: "needs_review", label: t("status.needs_review") },
      { value: "linked", label: t("status.linked") },
      { value: "not_found", label: t("status.not_found") },
      { value: "unavailable", label: t("status.unavailable") },
      { value: "failed", label: t("status.failed") },
      { value: "excluded", label: t("page.chipExcluded") },
    ],
    [],
  );

  const hasFilters =
    Boolean(state.source) ||
    Boolean(state.q.trim()) ||
    (state.tab === "overview" && Boolean(state.status));

  const overviewTotal =
    overviewState.status === "ready" ? overviewState.totalCount : 0;
  const bulkRunning = bulkProgress !== null;

  const tabsControl = (
    <RecordTabs
      tabs={[
        { id: "overview" as const, label: t("page.tabOverview") },
        {
          id: "review" as const,
          label: t("page.tabReview"),
          ...(reviewTotalBadge !== null && reviewTotalBadge > 0
            ? { count: reviewTotalBadge }
            : {}),
        },
      ]}
      activeTab={state.tab}
      onSelect={(next) => {
        updateState({ tab: next });
      }}
      syncHash={false}
      ariaLabel={t("page.tabsLabel")}
    />
  );

  const renderOverviewContent = () => {
    if (overviewState.status === "loading") {
      return (
        <LoadingRegion label={t("page.loading")}>
          <DirectorySkeleton view="tree" results="line" />
        </LoadingRegion>
      );
    }
    if (overviewState.status === "error") {
      return (
        <ErrorState
          requestId={overviewState.requestId}
          onRetry={() => {
            setReloadToken((n) => n + 1);
          }}
        >
          {t("page.loadError")}
        </ErrorState>
      );
    }
    if (overviewState.items.length === 0) {
      const onlyNeverCheckedFilter =
        state.status === "never_checked" && !state.source && !state.q.trim();
      return (
        <div className="enrichment-empty" role="status">
          <EmptyState>
            {onlyNeverCheckedFilter
              ? t("page.emptyUpToDate")
              : hasFilters
                ? t("page.emptyFiltered")
                : t("page.emptyNoIdentities")}
          </EmptyState>
          {(onlyNeverCheckedFilter || !hasFilters) && (
            <p className="field-help">{t("page.emptyNeverCheckedHint")}</p>
          )}
          {hasFilters && (
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                updateState({ source: "", status: "", q: "" });
              }}
            >
              {t("page.emptyClearFilters")}
            </button>
          )}
        </div>
      );
    }

    if (phone) {
      return (
        <ul className="enrichment-cards" aria-label={t("page.cardsLabel")}>
          {overviewState.items.map((row) => (
            <li key={row.id} className="enrichment-card">
              <div className="enrichment-card__header">
                {!readOnly && (
                  <label className="enrichment-card__select">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(row.id)}
                      disabled={bulkRunning}
                      aria-label={t("page.selectRow", {
                        name: row.display_label,
                      })}
                      onChange={(event) => {
                        toggleRow(row.id, event.currentTarget.checked);
                      }}
                    />
                  </label>
                )}
                <a
                  className="enrichment-card__title"
                  href={`#/identities/${encodeURIComponent(row.id)}?tab=reference`}
                >
                  <BotanicalName
                    label={row.display_label}
                    scientificName={row.scientific_name}
                  />
                </a>
              </div>
              <dl className="enrichment-card__sources">
                {sources.map((src) => (
                  <div key={src.key} className="enrichment-card__source-row">
                    <dt>{sourceName(src.key)}</dt>
                    <dd>
                      <SourceStatusChip
                        identityId={row.id}
                        sourceKey={src.key}
                        cell={row.sources[src.key]}
                        availability={src.availability}
                        readOnly={readOnly}
                        csrfToken={csrfToken}
                        capability={capability}
                        onRetried={() => {
                          setReloadToken((n) => n + 1);
                        }}
                      />
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      );
    }

    return (
      <div className="enrichment-table-wrap">
        <table className="enrichment-table">
          <thead>
            <tr>
              {!readOnly && (
                <th className="enrichment-table__check">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allOnPageSelected}
                    disabled={bulkRunning}
                    aria-label={t("page.selectAllPage")}
                    onChange={(event) => {
                      toggleSelectAllPage(event.currentTarget.checked);
                    }}
                  />
                </th>
              )}
              <th scope="col" className="enrichment-table__identity">
                {t("page.columnIdentity")}
              </th>
              {sources.map((src) => (
                <th key={src.key} scope="col">
                  {sourceName(src.key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {overviewState.items.map((row) => (
              <tr key={row.id}>
                {!readOnly && (
                  <td className="enrichment-table__check">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(row.id)}
                      disabled={bulkRunning}
                      aria-label={t("page.selectRow", {
                        name: row.display_label,
                      })}
                      onChange={(event) => {
                        toggleRow(row.id, event.currentTarget.checked);
                      }}
                    />
                  </td>
                )}
                <td className="enrichment-table__identity">
                  <a
                    href={`#/identities/${encodeURIComponent(row.id)}?tab=reference`}
                  >
                    <BotanicalName
                      label={row.display_label}
                      scientificName={row.scientific_name}
                    />
                  </a>
                </td>
                {sources.map((src) => (
                  <td key={src.key}>
                    <SourceStatusChip
                      identityId={row.id}
                      sourceKey={src.key}
                      cell={row.sources[src.key]}
                      availability={src.availability}
                      readOnly={readOnly}
                      csrfToken={csrfToken}
                      capability={capability}
                      onRetried={() => {
                        setReloadToken((n) => n + 1);
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderOverviewPagination = () => {
    if (overviewState.status !== "ready" || overviewState.items.length === 0)
      return null;
    const start = overviewPageIndex * PAGE_SIZE + 1;
    const end = start + overviewState.items.length - 1;
    const hasPrev = overviewPageIndex > 0;
    const hasNext = overviewState.nextCursor !== null;
    if (!hasPrev && !hasNext && overviewState.totalCount <= PAGE_SIZE) {
      return (
        <div className="enrichment-pagination">
          <p className="enrichment-pagination__range">
            {t("page.showingRange", {
              start,
              end,
              total: overviewState.totalCount,
            })}
          </p>
        </div>
      );
    }
    return (
      <nav className="enrichment-pagination" aria-label={t("page.title")}>
        <p className="enrichment-pagination__range">
          {t("page.showingRange", {
            start,
            end,
            total: overviewState.totalCount,
          })}
        </p>
        <div className="enrichment-pagination__controls">
          <button
            type="button"
            className="button--secondary"
            disabled={!hasPrev}
            onClick={() => {
              setOverviewPageIndex((idx) => Math.max(0, idx - 1));
            }}
          >
            {t("page.previousPage")}
          </button>
          <button
            type="button"
            className="button--secondary"
            disabled={!hasNext}
            onClick={() => {
              const next = overviewState.nextCursor;
              if (!next) return;
              setOverviewCursors((prev) => {
                const updated = prev.slice(0, overviewPageIndex + 1);
                updated.push(next);
                return updated;
              });
              setOverviewPageIndex((idx) => idx + 1);
            }}
          >
            {t("page.nextPage")}
          </button>
        </div>
      </nav>
    );
  };

  const renderReviewContent = () => {
    if (reviewState.status === "loading") {
      return (
        <LoadingRegion label={t("page.reviewLoading")}>
          <DirectorySkeleton view="tree" results="line" />
        </LoadingRegion>
      );
    }
    if (reviewState.status === "error") {
      return (
        <ErrorState
          requestId={reviewState.requestId}
          onRetry={() => {
            setReloadToken((n) => n + 1);
          }}
        >
          {t("page.reviewLoadError")}
        </ErrorState>
      );
    }
    if (reviewState.items.length === 0) {
      if (state.source) {
        return (
          <div className="enrichment-empty" role="status">
            <EmptyState>{t("page.reviewEmptyFiltered")}</EmptyState>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                updateState({ source: "" });
                // This button goes away: keep keyboard focus on the open tab.
                document
                  .getElementById("tab-review")
                  ?.focus({ preventScroll: true });
              }}
            >
              {t("page.emptyClearFilters")}
            </button>
          </div>
        );
      }
      return (
        <div className="enrichment-empty" role="status">
          <EmptyState>{t("page.reviewEmpty")}</EmptyState>
          {sourceHints.length > 0 && (
            <p className="field-help">
              {sourceHints.join(" ")}
              {!readOnly && (
                <>
                  {" "}
                  <a href="#/data-sources">{t("page.openDataSources")}</a>
                </>
              )}
            </p>
          )}
        </div>
      );
    }
    return (
      <ul
        className="enrichment-review-list"
        aria-label={t("page.reviewListLabel")}
      >
        {reviewState.items.map((item) => {
          const suggestion = item.photo_suggestion ?? null;
          const busy = photoBusyId === item.identity_id;
          return (
            <li key={item.id} className="enrichment-review-card">
              <div className="enrichment-review-card__header">
                <a
                  className="enrichment-review-card__title"
                  href={`#/identities/${encodeURIComponent(item.identity_id)}?tab=reference`}
                >
                  <BotanicalName
                    label={item.display_label}
                    scientificName={item.scientific_name}
                  />
                </a>
                <span className="enrichment-chip enrichment-chip--warning">
                  <Icon name="eye" />
                  <span>{sourceName(item.source_key)}</span>
                </span>
              </div>
              {item.reason && (
                <p className="identity-sources__reason">{item.reason}</p>
              )}
              {suggestion && (
                <div className="identity-sources__photo-suggestion">
                  {isSafeHttpsUrl(suggestion.thumbnail_url) && (
                    <img
                      className="identity-sources__photo-thumb"
                      src={suggestion.thumbnail_url}
                      alt={t("panel.photoSuggestionAlt", {
                        title: suggestion.file_title,
                      })}
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <div className="identity-sources__photo-meta">
                    {suggestion.author && (
                      <p>
                        {t("panel.photoAuthor", {
                          author: suggestion.author,
                        })}
                      </p>
                    )}
                    {suggestion.licence_label && (
                      <p>
                        {isSafeHttpsUrl(suggestion.licence_url) ? (
                          <a
                            href={suggestion.licence_url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {t("panel.photoLicence", {
                              licence: suggestion.licence_label,
                            })}
                          </a>
                        ) : (
                          t("panel.photoLicence", {
                            licence: suggestion.licence_label,
                          })
                        )}
                      </p>
                    )}
                    {isSafeHttpsUrl(suggestion.file_page_url) && (
                      <p>
                        <a
                          href={suggestion.file_page_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {t("panel.photoViewCommons")}
                        </a>
                      </p>
                    )}
                    {!readOnly && (
                      <div className="identity-sources__photo-actions">
                        <button
                          className="button--primary"
                          type="button"
                          disabled={photoBusyId !== null}
                          onClick={() => {
                            void handleAcceptCommons(item.identity_id);
                          }}
                        >
                          {busy ? t("panel.photoAdding") : t("panel.photoAdd")}
                        </button>
                        <button
                          type="button"
                          className="button--secondary"
                          disabled={photoBusyId !== null}
                          onClick={() => {
                            void handleDismissCommons(item.identity_id);
                          }}
                        >
                          {t("panel.photoDismiss")}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {item.checked_at && (
                <p className="field-help">{formatCheckedAt(item.checked_at)}</p>
              )}
              <div className="enrichment-review-card__links">
                <a
                  href={`#/identities/${encodeURIComponent(item.identity_id)}?tab=reference`}
                >
                  {t("page.reviewOpenSources")}
                </a>
                {(item.source_key === "wfo" || item.source_key === "wcvp") && (
                  <a
                    href={`#/taxonomy?panel=unresolved&identity=${encodeURIComponent(item.identity_id)}`}
                  >
                    {t("page.reviewOpenTaxonomy")}
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  const renderReviewPagination = () => {
    if (reviewState.status !== "ready" || reviewState.items.length === 0)
      return null;
    const start = reviewPageIndex * PAGE_SIZE + 1;
    const end = start + reviewState.items.length - 1;
    const hasPrev = reviewPageIndex > 0;
    const hasNext = reviewState.nextCursor !== null;
    if (!hasPrev && !hasNext) return null;
    return (
      <nav className="enrichment-pagination" aria-label={t("page.tabReview")}>
        <p className="enrichment-pagination__range">
          {t("page.showingRange", {
            start,
            end,
            total: reviewState.totalCount,
          })}
        </p>
        <div className="enrichment-pagination__controls">
          <button
            type="button"
            className="button--secondary"
            disabled={!hasPrev}
            onClick={() => {
              setReviewPageIndex((idx) => Math.max(0, idx - 1));
            }}
          >
            {t("page.previousPage")}
          </button>
          <button
            type="button"
            className="button--secondary"
            disabled={!hasNext}
            onClick={() => {
              const next = reviewState.nextCursor;
              if (!next) return;
              setReviewCursors((prev) => {
                const updated = prev.slice(0, reviewPageIndex + 1);
                updated.push(next);
                return updated;
              });
              setReviewPageIndex((idx) => idx + 1);
            }}
          >
            {t("page.nextPage")}
          </button>
        </div>
      </nav>
    );
  };

  const summaryHasFailure =
    bulkSummary !== null &&
    (bulkSummary.failed > 0 || bulkSummary.batchErrors > 0);

  return (
    <DirectoryPage
      titleId="enrichment-title"
      className="enrichment-page"
      header={
        <PageFrame
          title={t("page.title")}
          titleId="enrichment-title"
          eyebrow={t("page.eyebrow")}
          directory
          description={t("page.description")}
          tools={
            <DirectoryTools
              name={t("page.title")}
              surfaces={tabsControl}
              search={
                state.tab === "overview" ? (
                  <DirectorySearch
                    hideLabel
                    id="enrichment-search"
                    label={t("page.searchLabel")}
                    placeholder={t("page.searchPlaceholder")}
                    value={state.q}
                    onChange={(value) => {
                      updateState({ q: value });
                    }}
                  />
                ) : undefined
              }
              sort={
                state.tab === "overview" ? (
                  <div className="field directory-sort">
                    <label className="sr-only" htmlFor="enrichment-sort">
                      {t("page.sortLabel")}
                    </label>
                    <select
                      id="enrichment-sort"
                      value={state.sort}
                      onChange={(event) => {
                        updateState({
                          sort: event.currentTarget.value as EnrichmentSort,
                        });
                      }}
                    >
                      <option value="name">{t("page.sortNameAsc")}</option>
                      <option value="name_desc">
                        {t("page.sortNameDesc")}
                      </option>
                      <option value="last_checked">
                        {t("page.sortLastCheckedDesc")}
                      </option>
                      <option value="last_checked_asc">
                        {t("page.sortLastCheckedAsc")}
                      </option>
                    </select>
                  </div>
                ) : undefined
              }
              filters={
                <>
                  <DirectoryFilterSelect
                    label={t("page.filterSource")}
                    value={state.source}
                    options={sourceOptions}
                    onChange={(value) => {
                      updateState({ source: value });
                    }}
                  />
                  {state.tab === "overview" && (
                    <DirectoryFilterSelect
                      label={t("page.filterStatus")}
                      value={state.status}
                      options={statusOptions}
                      onChange={(value) => {
                        updateState({
                          status: value as EnrichmentFilterStatus | "",
                        });
                      }}
                    />
                  )}
                </>
              }
              activeFilters={activeFilters}
              onReset={() => {
                updateState({ source: "", status: "", q: "" });
              }}
            />
          }
        />
      }
      selection={
        state.tab === "overview" && !readOnly ? (
          <div className="enrichment-bulk-bar">
            <div className="enrichment-bulk-bar__actions">
              <button
                className="button--primary"
                type="button"
                disabled={
                  !hasActiveSource || selectedIds.size === 0 || bulkRunning
                }
                onClick={() => {
                  void runBulkIds(Array.from(selectedIds));
                }}
              >
                {selectedIds.size > 0
                  ? t("page.runSelected", { count: selectedIds.size })
                  : t("page.runSelectedIdle")}
              </button>
              <button
                ref={runAllTriggerRef}
                type="button"
                className="button--secondary"
                disabled={
                  !hasActiveSource || overviewTotal === 0 || bulkRunning
                }
                onClick={() => {
                  setConfirmAllOpen(true);
                }}
              >
                {t("page.runAllMatching", { count: overviewTotal })}
              </button>
            </div>
            {sourceStatus === "error" && (
              <p role="status">{t("page.sourceStatusError")}</p>
            )}
            {sourceStatus === "ready" && !hasActiveSource && (
              <p className="enrichment-bulk-bar__note" role="note">
                {t(
                  sources.some((item) => item.enabled)
                    ? "page.noReadySources"
                    : "page.noActiveSources",
                )}{" "}
                <a href="#/data-sources">{t("page.openDataSources")}</a>
              </p>
            )}
          </div>
        ) : undefined
      }
      feedback={
        <>
          {readOnly && (
            <p className="notice" role="status">
              {t("page.readOnlyNotice")}
            </p>
          )}
          {bulkProgress && (
            <div
              className="enrichment-progress"
              role="status"
              aria-live="polite"
            >
              <div className="enrichment-progress__row">
                <span>
                  {bulkProgress.preparing
                    ? t("page.progressPreparing")
                    : t("page.progressLabel", {
                        done: bulkProgress.done,
                        total: bulkProgress.total,
                      })}
                </span>
                <button
                  type="button"
                  className="button--secondary"
                  disabled={bulkProgress.cancelling}
                  onClick={() => {
                    cancelRequestedRef.current = true;
                    prepareAbortRef.current?.abort();
                    setBulkProgress((current) =>
                      current ? { ...current, cancelling: true } : null,
                    );
                  }}
                >
                  {bulkProgress.cancelling
                    ? t("page.cancellingRun")
                    : t("page.cancelRun")}
                </button>
              </div>
              <progress
                value={bulkProgress.preparing ? undefined : bulkProgress.done}
                max={Math.max(1, bulkProgress.total)}
              />
            </div>
          )}
          {bulkSummary && (
            <div
              className={`notice enrichment-summary${summaryHasFailure ? " notice--warning" : " notice--success"}`}
              role={summaryHasFailure ? "alert" : "status"}
            >
              <div className="enrichment-summary__header">
                <strong>
                  {bulkSummary.cancelled
                    ? t("page.summaryCancelledTitle", {
                        done: bulkSummary.done,
                        total: bulkSummary.total,
                      })
                    : summaryHasFailure
                      ? t("page.summaryPartialTitle")
                      : t("page.summaryTitle")}
                </strong>
                <button
                  type="button"
                  className="button--secondary"
                  onClick={() => {
                    setBulkSummary(null);
                  }}
                >
                  {t("page.summaryDismiss")}
                </button>
              </div>
              <ul className="enrichment-summary__counts">
                <li>
                  {t("page.summaryLinked", { count: bulkSummary.linked })}
                </li>
                <li>
                  {t("page.summaryNeedsReview", {
                    count: bulkSummary.needsReview,
                  })}
                </li>
                <li>
                  {t("page.summaryNotFound", { count: bulkSummary.notFound })}
                </li>
                <li>
                  {t("page.summaryUnavailable", {
                    count: bulkSummary.unavailable,
                  })}
                </li>
                <li>
                  {t("page.summaryFailed", { count: bulkSummary.failed })}
                </li>
                <li>
                  {t("page.summarySkipped", { count: bulkSummary.skipped })}
                </li>
                {bulkSummary.onlineScheduled > 0 && (
                  <li>
                    {t("page.summaryOnlineScheduled", {
                      count: bulkSummary.onlineScheduled,
                    })}
                  </li>
                )}
              </ul>
              {bulkSummary.batchErrors > 0 && (
                <p>
                  {t("page.summaryBatchError", {
                    count: bulkSummary.batchErrors,
                  })}
                </p>
              )}
            </div>
          )}
          {state.tab === "review" && reviewNotice && (
            <p className="notice notice--success" role="status">
              {reviewNotice}
            </p>
          )}
          {state.tab === "review" && reviewError && (
            <p className="notice notice--error" role="alert">
              {reviewError}
            </p>
          )}
          {confirmAllOpen && (
            <ConfirmDialog
              title={t("page.confirmRunAllTitle")}
              description={t("page.confirmRunAllDescription", {
                count: overviewTotal,
              })}
              confirmLabel={t("page.confirmRunAllAction", {
                count: overviewTotal,
              })}
              tone="primary"
              returnFocusTo={runAllTriggerRef}
              onConfirm={() => {
                void handleConfirmRunAllMatching();
              }}
              onClose={() => {
                setConfirmAllOpen(false);
              }}
            />
          )}
        </>
      }
      content={
        state.tab === "overview" ? (
          <div
            id="panel-overview"
            role="tabpanel"
            aria-labelledby="tab-overview"
          >
            {renderOverviewContent()}
          </div>
        ) : (
          <div id="panel-review" role="tabpanel" aria-labelledby="tab-review">
            {renderReviewContent()}
          </div>
        )
      }
      pagination={
        state.tab === "overview"
          ? renderOverviewPagination()
          : renderReviewPagination()
      }
    />
  );
}
