import { useCanWrite } from "../auth/useCanWrite";
import { useLookOnly } from "../components/lookOnly";
import { Icon } from "../components/Icon";
import { SwipeActions } from "../components/SwipeActions";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { PageFrame } from "../components/PageFrame";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  Skeleton,
  SkeletonText,
  SkeletonValue,
} from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { useFailingRefresh } from "../components/async/useFailingRefresh";
import { ConfirmDialog } from "../components/ConfirmDialog";

import { usePhoneWidth } from "../components/usePhoneWidth";
import { EmptyState, ErrorState, StatusBadge } from "../components/WorkspaceUI";
import { OutboxStatusStrip } from "../field-capture/outbox/OutboxStatusStrip";
import { historyHref } from "../history/api";
import { historyDateLabel, historyOrigin } from "../history/presentation";
import { useServerCapability } from "../mobile/capabilities";
import { lightHaptic } from "../mobile/haptics";
import {
  getRecordChoices,
  type RecordChoice,
  type RecordChoiceId,
} from "../record/choices";
import { RecordChoiceGrid } from "../record/RecordChoiceGrid";
import {
  currentRecordScope,
  recordChoiceUsage,
  topRecentChoiceIds,
} from "../record/storage";
import { SavedViews } from "../saved-views/SavedViews";
import { transitionActivity, type Activity } from "../schedule/api";
import { completeActivity } from "../schedule/completeActivity";
import { newIdempotencyKey } from "../field-capture/api";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import {
  useActionSaver,
  useCompletionsToDraw,
} from "../offline-actions/useActions";
import { ScheduleTargetLabel } from "../schedule/ScheduleTargetLabel";
import {
  activityAge,
  localDay,
  targetHref,
  targetLabels,
} from "../schedule/state";
import { formatRoutineRhythm } from "../schedule/recurrence";
import {
  cachedDashboard,
  getDashboard,
  isDashboardResponse,
  rememberDashboard,
  type DashboardResponse,
} from "./api";
import { useDashboardSearch } from "./DashboardSearch";
import { useFitMode, useFitRows, useFitSide } from "./useFitRows";
import { useLocalDay } from "./useLocalDay";
import "./dashboard.css";
import "./today.css";
import { getT } from "../i18n";
import { collectionCatalog } from "../i18n/catalogs/collection";
import { dateTimeFormat } from "../i18n/format";
const t = getT(collectionCatalog);
const tNative = getT(mobileNativeCatalog);
const tOffline = getT(offlineActionsCatalog);

/** Today's Record choices at most; useFitSide hides some of them when the height is tight. */
const TODAY_CHOICE_LIMIT = 6;
/** Show at most three rows due today before linking to the full filtered Schedule. */
const DUE_TODAY_MAX_ROWS = 3;

const DEFAULT_TODAY_CHOICE_IDS: readonly RecordChoiceId[] = [
  "sowed",
  "journal",
  "got-seeds",
  "got-plant",
  "moved",
  "scan-label",
];

/** The operator's local calendar day, written out; it is never a stored fact. */
function dayLabel(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  return dateTimeFormat({
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, date));
}

/** Calendar-day distance from the dashboard's own day, capitalised for a row badge. */
function relativeAge(item: Activity, today: string) {
  const age = activityAge(item, today) ?? "";
  return age.charAt(0).toUpperCase() + age.slice(1);
}

/** Order Today's Record choices: most-used first, then core defaults, without duplicates. */
function selectTodayRecordChoices(
  visibleChoices: readonly RecordChoice[],
  scope: string,
): RecordChoice[] {
  const byId = new Map(visibleChoices.map((choice) => [choice.id, choice]));
  const allowedIds = new Set(byId.keys());
  const orderedIds: RecordChoiceId[] = [
    ...topRecentChoiceIds(scope, allowedIds),
    ...DEFAULT_TODAY_CHOICE_IDS,
  ];
  const seen = new Set<RecordChoiceId>();
  const selected: RecordChoice[] = [];
  for (const id of orderedIds) {
    if (seen.has(id)) continue;
    const choice = byId.get(id);
    if (!choice) continue;
    seen.add(id);
    selected.push(choice);
    if (selected.length >= TODAY_CHOICE_LIMIT) break;
  }
  return selected;
}

const skeletonRows = [0, 1, 2, 3];

/** One window group with its header and rows, at the height of `.today-work-list`. */
function WorkRowsSkeleton() {
  return (
    <div className="today-work-group">
      <header>
        <SkeletonText size="short" />
      </header>
      <div className="today-work-list today-skeleton-rows">
        {skeletonRows.map((row) => (
          <div key={row}>
            <SkeletonText size="medium" />
            <SkeletonText size="long" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ActivityRowsSkeleton() {
  return (
    <div className="today-activity today-skeleton-rows">
      {skeletonRows.map((row) => (
        <div key={row}>
          <SkeletonText size="short" />
          <SkeletonText size="medium" />
          <SkeletonText size="long" />
        </div>
      ))}
    </div>
  );
}

function ReviewRowsSkeleton() {
  return (
    <div className="today-review-skeleton">
      {[0, 1, 2].map((row) => (
        <div key={row} className="today-review-skeleton__row">
          <SkeletonText size="long" />
          <SkeletonValue />
        </div>
      ))}
    </div>
  );
}

function StripMetric({
  label,
  value,
  context,
  href,
  loading,
}: {
  label: string;
  value: number | undefined;
  context: string;
  href: string;
  loading: boolean;
}) {
  const contextId = useId();
  return (
    <a
      className="today-strip__item"
      href={href}
      aria-label={value === undefined ? label : `${label}: ${String(value)}`}
      aria-describedby={contextId}
    >
      <strong
        className={`today-strip__value${value === 0 ? " today-strip__value--zero" : ""}`}
      >
        {value ?? (loading ? <SkeletonValue /> : "\u00a0")}
      </strong>
      <span className="today-strip__label">{label}</span>
      <span id={contextId} className="sr-only">
        {context}
      </span>
    </a>
  );
}

export function DashboardOverview() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const csrfToken = activeCsrfToken(auth.state);
  const canWrite = useCanWrite();
  const lookOnly = useLookOnly();
  const saveAction = useActionSaver();
  const completions = useCompletionsToDraw();
  const canComplete = !demoReadOnly || (lookOnly && saveAction !== null);
  const [waitingNotice, setWaitingNotice] = useState<string | null>(null);
  const [completionKey, setCompletionKey] = useState("");
  const askToComplete = (item: Activity) => {
    setCompletionKey(newIdempotencyKey());
    setCompleteError(null);
    setWaitingNotice(null);
    setConfirmComplete(item);
  };
  const phone = usePhoneWidth();
  const fitMode = useFitMode();
  const desktopFit = fitMode && !phone;
  const hasFieldCapture = useServerCapability("field-capture");
  const storageScope = currentRecordScope(auth.state);
  // Recording a use changes the order kept in localStorage: render again to show it.
  const [, setUsageVersion] = useState(0);
  const [confirmComplete, setConfirmComplete] = useState<Activity | null>(null);
  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const overdueDescId = useId();
  const workHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusWorkAfterConfirmRef = useRef(false);
  const workBodyRef = useRef<HTMLDivElement | null>(null);
  const recentBodyRef = useRef<HTMLDivElement | null>(null);
  const sideRef = useRef<HTMLDivElement | null>(null);
  const day = useLocalDay();
  // The local day is the key: after midnight, yesterday's day-scoped lists are never shown.
  const { state, reload } = useAsyncResource({
    resourceKey: day,
    initial: (owner) => cachedDashboard(owner, day),
    load: async (owner, signal) => {
      const value: unknown = await getDashboard(owner, signal, day);
      if (!isDashboardResponse(value))
        throw new Error(t("dashboardScreen.invalidDashboardResponse"));
      // Photos are a random pick: a same-day re-read keeps the first ones instead of reshuffling.
      const next = {
        ...value,
        photos: cachedDashboard(owner, day)?.photos ?? value.photos,
      };
      if (!signal.aborted) rememberDashboard(owner, day, next);
      return next;
    },
  });
  // The queue can deliver a completed activity after this page was loaded: count it again.
  const delivered = [...completions.values()].filter(
    (status) => status === "sent",
  ).length;
  useEffect(() => {
    if (delivered > 0) reload();
  }, [delivered, reload]);
  const staleRefresh = useFailingRefresh(state);
  const value = state.status === "ready" ? state.value : null;
  const counts = value?.counts;
  const data = value?.overview;
  const isOffline = lookOnly || auth.state.status === "offline";
  const isBrandNew =
    value !== null &&
    counts !== undefined &&
    data !== undefined &&
    !isOffline &&
    counts.active_plants === 0 &&
    counts.active_plant_groups === 0 &&
    counts.active_seed_lots === 0 &&
    counts.active_sowings === 0 &&
    counts.botanical_identities === 0 &&
    counts.events === 0 &&
    data.current_identities === 0 &&
    data.recent_activity.length === 0 &&
    data.overdue === 0 &&
    data.due_today === 0 &&
    data.next_seven_days === 0 &&
    data.upcoming.length === 0;

  // Put today's work first so overdue backlogs never push due-today items below the fold.
  const windows = [
    {
      key: "today",
      label: t("dashboardScreen.dueTodayPlain"),
      total: data?.due_today,
      items: (data?.due_today_items ?? []).slice(0, DUE_TODAY_MAX_ROWS),
    },
    {
      key: "overdue",
      label: t("dashboardScreen.overdue"),
      total: data?.overdue,
      items: data?.overdue_items ?? [],
    },
    {
      key: "next_seven_days",
      label: t("dashboardScreen.next7Days"),
      total: data?.next_seven_days,
      items: data?.next_seven_days_items ?? [],
    },
  ];
  const windowWorkTotal =
    (data?.overdue ?? 0) +
    (data?.due_today ?? 0) +
    (data?.next_seven_days ?? 0);

  const reviewItems = data
    ? [
        {
          key: "sowings_unknown_germination",
          label: t("dashboardScreen.activeSowingsWithoutAGermination"),
          count: data.sowings_unknown_germination,
          href: "#/sowings",
        },
        {
          key: "purchase_packets_without_order",
          label: t("dashboardScreen.purchasedSeedLotsWithoutAn"),
          count: data.purchase_packets_without_order,
          href: "#/seeds",
        },
        {
          key: "identities_without_wfo",
          label: t("dashboardScreen.speciesWithoutConfirmedWfo"),
          count: Math.max(
            0,
            data.current_identities - data.identities_with_wfo,
          ),
          href: "#/taxonomy?scope=current&status=unlinked&panel=unresolved",
        },
        {
          key: "identities_without_profile",
          label: t("dashboardScreen.speciesWithoutReferenceKnowledge"),
          count: Math.max(
            0,
            data.current_identities - data.identities_with_profile,
          ),
          href: "#/identities",
        },
      ].filter((item) => item.count > 0)
    : [];

  const allVisibleChoices = useMemo(
    () =>
      getRecordChoices().filter(
        (choice) => hasFieldCapture || !choice.requiresFieldCapture,
      ),
    [hasFieldCapture],
  );

  const workDepsKey = `${state.status}:${data?.today ?? ""}:${windows
    .map((w) => `${w.key}:${w.items.map((i) => i.id).join(",")}`)
    .join("|")}:${waitingNotice ?? ""}:${completeError ?? ""}`;
  const recentDepsKey = `${state.status}:${(data?.recent_activity ?? [])
    .map((entry) => entry.key)
    .join(",")}`;
  const todayChoices = selectTodayRecordChoices(
    allVisibleChoices,
    storageScope,
  );
  const sideDepsKey = `${todayChoices.map((choice) => choice.id).join(",")}:${state.status}:${isBrandNew ? "new" : "std"}:${reviewItems
    .map((item) => `${item.key}:${String(item.count)}`)
    .join(
      ",",
    )}:${canWrite ? "w" : "r"}:${lookOnly ? "l" : "n"}:${String(staleRefresh)}`;

  const shownWorkCounts = useFitRows(workBodyRef, desktopFit, workDepsKey);
  useFitRows(recentBodyRef, desktopFit, recentDepsKey);
  useFitSide(sideRef, desktopFit, sideDepsKey);

  useEffect(() => {
    if (!confirmComplete && focusWorkAfterConfirmRef.current) {
      focusWorkAfterConfirmRef.current = false;
      workHeadingRef.current?.focus();
    }
  }, [confirmComplete]);

  async function handleConfirmComplete() {
    if (!confirmComplete || completing || (!csrfToken && !saveAction)) return;
    setCompleting(true);
    setCompleteError(null);
    try {
      if (saveAction) {
        const { status } = await completeActivity(
          saveAction,
          completionKey,
          confirmComplete,
          null,
          localDay(),
        );
        if (status === "waiting") {
          lightHaptic();
          focusWorkAfterConfirmRef.current = true;
          setConfirmComplete(null);
          setWaitingNotice(tOffline("queue.waiting"));
          return;
        }
      } else
        await transitionActivity(
          confirmComplete,
          "complete",
          csrfToken,
          capability,
        );
      lightHaptic();
      focusWorkAfterConfirmRef.current = true;
      setConfirmComplete(null);
      reload();
    } catch (error: unknown) {
      focusWorkAfterConfirmRef.current = false;
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setConfirmComplete(null);
      setCompleteError(
        lookOnly
          ? tOffline("queue.saveFailed")
          : t("dashboardScreen.completeFailed"),
      );
    } finally {
      setCompleting(false);
    }
  }

  // Every panel is in place from the first paint; only its data waits, fails or is missing.
  const panelBody = (
    skeleton: ReactNode,
    body: (value: DashboardResponse) => ReactNode,
  ) =>
    value ? (
      body(value)
    ) : state.status === "error" ? (
      <EmptyState>{t("dashboardScreen.notAvailable")}</EmptyState>
    ) : (
      <Skeleton>{skeleton}</Skeleton>
    );

  const stripSection = (
    <section
      className="today-strip"
      aria-label={t("dashboardScreen.collectionSnapshot")}
    >
      <StripMetric
        label={t("dashboardScreen.plants")}
        value={counts?.active_plants}
        context={t("dashboardScreen.activeIndividualRecords")}
        href="#/plants?type=plant"
        loading={state.status === "loading"}
      />
      <StripMetric
        label={t("dashboardScreen.plantGroups")}
        value={counts?.active_plant_groups}
        context={t("dashboardScreen.activeGroupsNotPlantTotals")}
        href="#/plants?type=group"
        loading={state.status === "loading"}
      />
      <StripMetric
        label={t("dashboardScreen.seedLots")}
        value={counts?.active_seed_lots}
        context={t("dashboardScreen.activeQuantityMayBeUnknown")}
        href="#/seeds"
        loading={state.status === "loading"}
      />
      <StripMetric
        label={t("dashboardScreen.sowings")}
        value={counts?.active_sowings}
        context={t("dashboardScreen.activePropagationRecords")}
        href="#/sowings"
        loading={state.status === "loading"}
      />
      <StripMetric
        label={t("dashboardScreen.botanicalIdentities")}
        value={data?.current_identities}
        context={t("dashboardScreen.inCurrentMaterialIncludingStored")}
        href="#/species-distribution?scope=current"
        loading={state.status === "loading"}
      />
    </section>
  );

  const startPanel = (
    <section
      className="today-panel today-start"
      aria-labelledby="start-collection-title"
    >
      <header className="today-panel__header">
        <h2 id="start-collection-title">
          {t("dashboardScreen.startYourCollection")}
        </h2>
      </header>
      {canWrite ? (
        <>
          <p className="today-start__lead">
            {t("dashboardScreen.startYourCollectionLead")}
          </p>
          <div className="today-start__cards">
            <a className="today-start__card" href="#/record?flow=got-seeds">
              <span className="today-start__icon" aria-hidden="true">
                <Icon name="seed" />
              </span>
              <span className="today-start__body">
                <h3>{t("dashboardScreen.startGotSeedsTitle")}</h3>
                <p>{t("dashboardScreen.startGotSeedsDesc")}</p>
              </span>
            </a>
            <a className="today-start__card" href="#/record?flow=got-plant">
              <span className="today-start__icon" aria-hidden="true">
                <Icon name="plant" />
              </span>
              <span className="today-start__body">
                <h3>{t("dashboardScreen.startGotPlantTitle")}</h3>
                <p>{t("dashboardScreen.startGotPlantDesc")}</p>
              </span>
            </a>
            <a className="today-start__card" href="#/import-export">
              <span className="today-start__icon" aria-hidden="true">
                <Icon name="document" />
              </span>
              <span className="today-start__body">
                <h3>{t("dashboardScreen.startSpreadsheetTitle")}</h3>
                <p>{t("dashboardScreen.startSpreadsheetDesc")}</p>
              </span>
            </a>
          </div>
        </>
      ) : (
        <EmptyState>
          {t("dashboardScreen.startYourCollectionReadOnly")}
        </EmptyState>
      )}
    </section>
  );

  const hasSeedsWithoutSowings =
    counts !== undefined &&
    counts.active_seed_lots > 0 &&
    counts.active_sowings === 0;

  const workPanel = (
    <section
      className="today-panel today-work"
      aria-labelledby="attention-title"
    >
      <header className="today-panel__header">
        <h2 id="attention-title" ref={workHeadingRef} tabIndex={-1}>
          {t("dashboardScreen.nextWork")}
        </h2>
        <a href="#/schedule">
          {data && windowWorkTotal > 0
            ? t("dashboardScreen.allTotalInSchedule", {
                total: String(windowWorkTotal),
              })
            : t("dashboardScreen.openSchedule")}
        </a>
      </header>
      {waitingNotice && <p role="status">{waitingNotice}</p>}
      {completeError && (
        <p className="notice notice--error" role="alert">
          {completeError}
        </p>
      )}
      <div className="today-windows">
        {windows.map(({ key, label, total }) => (
          <a
            key={key}
            aria-label={
              total === undefined ? label : `${label}: ${String(total)}`
            }
            aria-describedby={key === "overdue" ? overdueDescId : undefined}
            href={`#/schedule?window=${key}`}
            className={key === "overdue" && total ? "has-attention" : undefined}
          >
            <strong>
              {total ??
                (state.status === "loading" ? <SkeletonValue /> : "\u00a0")}
            </strong>
            <span>{label}</span>
          </a>
        ))}
      </div>
      <span id={overdueDescId} className="sr-only">
        {t("dashboardScreen.overdueIsDerivedFromThe")}
      </span>
      <div className="today-work-body" ref={workBodyRef}>
        {!data ? (
          panelBody(<WorkRowsSkeleton />, () => null)
        ) : windows.some(({ items }) => items.length) ? (
          // Grouped by window, so overdue work never hides today's or the coming week's.
          windows.map(({ key, label, total, items }) => {
            if (items.length === 0) return null;
            const shown = shownWorkCounts[key] ?? items.length;
            const oldest =
              key === "overdue"
                ? items.reduce((earliest, candidate) =>
                    candidate.due_on < earliest.due_on ? candidate : earliest,
                  )
                : null;
            const oldestAge = oldest ? relativeAge(oldest, data.today) : "";
            const showAllLink = total !== undefined && shown < total;
            return (
              <section
                key={key}
                className="today-work-group"
                data-fit-group={key}
                aria-labelledby={`today-work-${key}`}
              >
                <header>
                  <h3 id={`today-work-${key}`}>
                    {label}{" "}
                    <span>
                      {total !== undefined && shown < total
                        ? t("dashboardScreen.earliestOf", {
                            length: String(shown),
                            total: String(total),
                          })
                        : total}
                    </span>
                  </h3>
                  {(oldestAge || showAllLink) && (
                    <span className="today-work-group__meta">
                      {oldestAge && (
                        <span className="today-work-group__oldest">
                          {t("dashboardScreen.oldestOverdue", {
                            age: oldestAge,
                          })}
                        </span>
                      )}
                      {showAllLink && (
                        <a
                          href={`#/schedule?window=${key}`}
                          aria-label={t("dashboardScreen.allInSchedule", {
                            label,
                            total: String(total),
                          })}
                        >
                          {t("dashboardScreen.allTotalInSchedule", {
                            total: String(total),
                          })}
                        </a>
                      )}
                    </span>
                  )}
                </header>
                <ol className="today-work-list">
                  {items.map((item) => {
                    // On phones the Due today group header already names today's date/status;
                    // omit the duplicated row date and badge unless an offline completion status applies.
                    const omitDuplicateTodayMeta = phone && key === "today";
                    const hasOfflineCompletion = completions.has(item.id);
                    return (
                      <li key={item.id} data-fit-row="true">
                        {!omitDuplicateTodayMeta && (
                          <time dateTime={item.due_on}>{item.due_on}</time>
                        )}
                        <div>
                          <a href={`#/schedule/${item.id}`}>{item.title}</a>
                          <p>
                            {item.target ? (
                              <>
                                <a href={targetHref(item.target)}>
                                  <ScheduleTargetLabel target={item.target} />
                                </a>
                                {` · ${targetLabels[item.target.kind]}`}
                                {item.target.lifecycle &&
                                  item.target.lifecycle !== "active" &&
                                  ` · ${item.target.lifecycle}`}
                                {item.target.kind !== "botanical_identity" &&
                                  item.target.scientific_name && (
                                    <>
                                      {" · "}
                                      <i className="scientific-name">
                                        {item.target.scientific_name}
                                      </i>
                                    </>
                                  )}
                              </>
                            ) : (
                              t("dashboardScreen.collectionWideNotTiedTo")
                            )}
                            {item.routine && (
                              <>
                                {" · "}
                                <span>{formatRoutineRhythm(item.routine)}</span>
                              </>
                            )}
                          </p>
                        </div>
                        {phone &&
                          canComplete &&
                          !hasOfflineCompletion &&
                          item.status === "planned" &&
                          (key === "overdue" || key === "today") && (
                            <SwipeActions
                              label={item.title}
                              actions={[
                                {
                                  label: tNative("rowActions.complete"),
                                  icon: "check",
                                  onSelect: () => {
                                    askToComplete(item);
                                  },
                                },
                              ]}
                            />
                          )}
                        <div className="today-work-row__end">
                          {item.status === "planned" &&
                            (!omitDuplicateTodayMeta ||
                              hasOfflineCompletion) && (
                              <StatusBadge
                                attention={
                                  item.overdue && !hasOfflineCompletion
                                }
                              >
                                {hasOfflineCompletion
                                  ? tOffline(
                                      completions.get(item.id) === "sent"
                                        ? "waiting.doneSent"
                                        : "waiting.done",
                                    )
                                  : relativeAge(item, data.today)}
                              </StatusBadge>
                            )}
                          {phone &&
                            canComplete &&
                            !hasOfflineCompletion &&
                            item.status === "planned" &&
                            (key === "overdue" || key === "today") && (
                              <button
                                type="button"
                                className="button--secondary today-work__complete"
                                aria-label={t(
                                  "dashboardScreen.completeActivityAria",
                                  { title: item.title },
                                )}
                                onClick={() => {
                                  askToComplete(item);
                                }}
                              >
                                {t("dashboardScreen.complete")}
                              </button>
                            )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          })
        ) : (
          <div className="today-empty">
            <span className="today-empty__icon" aria-hidden="true">
              <Icon name="calendar" />
            </span>
            {data.upcoming.length > 0 ? (
              <EmptyState
                title={t("dashboardScreen.nothingPlanned")}
                action={{
                  label: t("dashboardScreen.scheduleWork"),
                  href: "#/schedule?action=create",
                  writes: true,
                }}
              >
                {t("dashboardScreen.nothingIsOverdueDueToday")}
              </EmptyState>
            ) : hasSeedsWithoutSowings ? (
              <EmptyState
                title={t("dashboardScreen.nothingPlanned")}
                action={{
                  label: t("dashboardScreen.sowSeeds"),
                  href: "#/record?flow=sowed",
                  variant: "primary",
                  writes: true,
                }}
              >
                {t("dashboardScreen.seedLotsNoSowings", {
                  count: counts.active_seed_lots,
                })}
              </EmptyState>
            ) : (
              <EmptyState
                title={t("dashboardScreen.nothingPlanned")}
                action={{
                  label: t("dashboardScreen.scheduleWork"),
                  href: "#/schedule?action=create",
                  writes: true,
                }}
              >
                {t("dashboardScreen.noPlannedActivitiesScheduleWork")}
              </EmptyState>
            )}
          </div>
        )}
      </div>
    </section>
  );

  const recentPanel = (
    <section
      className="today-panel today-recent"
      aria-labelledby="recent-activity-title"
    >
      <header className="today-panel__header">
        <h2 id="recent-activity-title">
          {t("dashboardScreen.recentActivity")}
        </h2>
        <span className="today-links">
          <a href="#/events">{t("dashboardScreen.openJournal")}</a>
          <a href="#/history">{t("dashboardScreen.openHistory")}</a>
        </span>
      </header>
      <div className="today-recent-body" ref={recentBodyRef}>
        {panelBody(<ActivityRowsSkeleton />, ({ overview }) =>
          overview.recent_activity.length ? (
            <ol className="today-activity">
              {overview.recent_activity.map((entry) => (
                <li key={entry.key} data-fit-row="true">
                  <article>
                    <time>{historyDateLabel(entry)}</time>
                    <div>
                      <span className="today-activity__origin">
                        <StatusBadge>
                          {historyOrigin(entry).surface}
                        </StatusBadge>
                        {entry.status === "reversed" && (
                          <StatusBadge>
                            {t("dashboardScreen.reversed")}
                          </StatusBadge>
                        )}
                      </span>
                      <a href={historyHref(entry.primary, entry.source_kind)}>
                        {entry.title}
                      </a>
                      <p>
                        {entry.primary.label}
                        {entry.context ? ` · ${entry.context}` : ""}
                      </p>
                    </div>
                  </article>
                </li>
              ))}
            </ol>
          ) : (
            <div className="today-empty">
              <span className="today-empty__icon" aria-hidden="true">
                <Icon name="journal" />
              </span>
              <EmptyState
                title={t("dashboardScreen.noActivityYet")}
                action={{
                  label: t("dashboardScreen.writeANote"),
                  href: "#/record?flow=journal",
                  writes: true,
                }}
              >
                {t("dashboardScreen.noRecentActivityJournalObservations")}
              </EmptyState>
            </div>
          ),
        )}
      </div>
    </section>
  );

  // Without a connection the owner still sees the choices, disabled; the public demo has none.
  const recordPanel = (canWrite || lookOnly) && (
    <section
      className="today-panel today-record"
      aria-labelledby="record-title"
    >
      <header className="today-panel__header">
        <h2 id="record-title">{t("dashboardScreen.record")}</h2>
        <a href="#/record">
          {t("dashboardScreen.allChoicesCount", {
            count: String(allVisibleChoices.length),
          })}
        </a>
      </header>
      <RecordChoiceGrid
        compact
        choices={todayChoices}
        disabled={!canWrite}
        ariaLabel={t("dashboardScreen.recordChoices")}
        onSelect={(choice) => {
          recordChoiceUsage(storageScope, choice.id);
          setUsageVersion((version) => version + 1);
        }}
      />
    </section>
  );

  const qualityPanel = !isBrandNew && (
    <section
      className="today-panel today-quality"
      aria-labelledby="data-quality-title"
    >
      <div className="today-quality__inner">
        <header className="today-panel__header">
          <h2 id="data-quality-title">{t("dashboardScreen.toReview")}</h2>
        </header>
        {state.status === "error" ? (
          <EmptyState>{t("dashboardScreen.notAvailable")}</EmptyState>
        ) : !data ? (
          <Skeleton>
            <ReviewRowsSkeleton />
          </Skeleton>
        ) : reviewItems.length > 0 ? (
          <ul className="today-review-list">
            {reviewItems.map((item) => (
              <li key={item.key} data-fit-review="true">
                <a className="today-review-link" href={item.href}>
                  <span className="today-review-link__label">{item.label}</span>
                  <strong className="today-review-link__count">
                    {item.count}
                  </strong>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="today-review-empty">
            {t("dashboardScreen.nothingToReview")}
          </p>
        )}
      </div>
    </section>
  );

  // DOM order is the visual order at every width: five inventory KPIs immediately below
  // Today's title and search, then offline status and work panels (followed by supporting panels).
  return (
    <div className="today">
      {state.status === "loading" && (
        <p className="sr-only" role="status">
          {t("dashboardScreen.loadingCollectionOverview")}
        </p>
      )}
      {state.status === "error" ? (
        <ErrorState onRetry={reload}>
          {t("dashboardScreen.florabaseCouldNotLoadToday")}
        </ErrorState>
      ) : (
        staleRefresh && (
          <StaleNotice
            onRetry={reload}
            pending={state.status === "ready" && state.refresh === "pending"}
          />
        )
      )}

      {phone ? (
        <div className="today-main">
          {stripSection}
          {isBrandNew ? startPanel : workPanel}
          <OutboxStatusStrip compact />
          {recordPanel}
          {qualityPanel}
          {!isBrandNew && recentPanel}
        </div>
      ) : (
        <>
          {stripSection}
          <OutboxStatusStrip compact />
          <div
            className={`today-columns${isBrandNew ? " today-columns--start" : ""}`}
          >
            {isBrandNew ? (
              startPanel
            ) : (
              <>
                {workPanel}
                {recentPanel}
              </>
            )}
            <div className="today-side" ref={sideRef}>
              {recordPanel}
              {qualityPanel}
            </div>
          </div>
        </>
      )}

      {confirmComplete && (
        <ConfirmDialog
          title={t("dashboardScreen.completeConfirmTitle")}
          description={t("dashboardScreen.completeConfirmDescription", {
            title: confirmComplete.title,
          })}
          confirmLabel={t("dashboardScreen.completeConfirmAction")}
          pendingLabel={t("dashboardScreen.completing")}
          tone="primary"
          pending={completing}
          fallbackFocusTo={workHeadingRef}
          onConfirm={() => {
            void handleConfirmComplete();
          }}
          onClose={() => {
            if (!completing) {
              focusWorkAfterConfirmRef.current = false;
              setConfirmComplete(null);
            }
          }}
        />
      )}
    </div>
  );
}

export function DashboardScreen() {
  const search = useDashboardSearch();
  return (
    <section
      aria-labelledby="dashboard-title"
      className="workspace ui-page workspace--dashboard"
    >
      <PageFrame
        title={t("dashboardScreen.today")}
        titleId="dashboard-title"
        eyebrow={dayLabel(localDay())}
        tools={
          <div
            className="dashboard-toolbar"
            role="group"
            aria-label={t("dashboardScreen.collectionSearch")}
          >
            {search.header}
          </div>
        }
      />
      {search.active && (
        <SavedViews surface="global_search" state={search.savedState} />
      )}
      {search.content}
      {!search.active && <DashboardOverview />}
    </section>
  );
}
