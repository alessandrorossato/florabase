import { useCanWrite } from "../auth/useCanWrite";
import { useLookOnly } from "../components/lookOnly";
import { SwipeActions } from "../components/SwipeActions";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { PageFrame } from "../components/PageFrame";
import { useEffect, useState, type ReactNode } from "react";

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
import {
  EmptyState,
  ErrorState,
  Metric,
  StatusBadge,
} from "../components/WorkspaceUI";
import { OutboxStatusStrip } from "../field-capture/outbox/OutboxStatusStrip";
import { historyHref } from "../history/api";
import { historyDateLabel, historyOrigin } from "../history/presentation";
import { lightHaptic } from "../mobile/haptics";
import { RecordChoiceGrid } from "../record/RecordChoiceGrid";
import { currentRecordScope, recordChoiceUsage } from "../record/storage";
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
import { useLocalDay } from "./useLocalDay";
import "./dashboard.css";
import "./today.css";
import { getT } from "../i18n";
import { collectionCatalog } from "../i18n/catalogs/collection";
import { dateTimeFormat } from "../i18n/format";
const t = getT(collectionCatalog);
const tNative = getT(mobileNativeCatalog);
const tOffline = getT(offlineActionsCatalog);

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

/** One sentence composed only from returned counts; nothing is inferred. */
function summary(value: DashboardResponse) {
  const { overdue, due_today: today } = value.overview;
  const work =
    overdue + today === 0
      ? t("dashboardScreen.nothingIsOverdueOrDue")
      : [
          overdue ? `${String(overdue)} overdue` : "",
          today ? t("dashboardScreen.dueToday", { today: String(today) }) : "",
        ]
          .filter(Boolean)
          .join(" and ") + t("dashboardScreen.inTheSchedule");
  const { counts } = value;
  return t("dashboardScreen.youHoldAnd", {
    work,
    t: t("dashboardScreen.activePlants", { count: counts.active_plants }),
    t2: t("dashboardScreen.countPlantGroupsCount", {
      count: counts.active_plant_groups,
    }),
    t3: t("dashboardScreen.countSeedLotsCount", {
      count: counts.active_seed_lots,
    }),
    t4: t("dashboardScreen.activeSowings", { count: counts.active_sowings }),
  });
}

const skeletonRows = [0, 1, 2, 3, 4];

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
  const storageScope = currentRecordScope(auth.state);
  const [confirmComplete, setConfirmComplete] = useState<Activity | null>(null);
  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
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
  const windows = [
    {
      key: "overdue",
      label: t("dashboardScreen.overdue"),
      total: data?.overdue,
      items: data?.overdue_items ?? [],
    },
    {
      key: "today",
      label: t("dashboardScreen.dueTodayPlain"),
      total: data?.due_today,
      items: data?.due_today_items ?? [],
    },
    {
      key: "next_seven_days",
      label: t("dashboardScreen.next7Days"),
      total: data?.next_seven_days,
      items: data?.next_seven_days_items ?? [],
    },
  ];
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
        );
        if (status === "waiting") {
          lightHaptic();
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
      setConfirmComplete(null);
      reload();
    } catch (error: unknown) {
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

  const coverage = (known: number, all: number) =>
    `${String(known)} of ${String(all)}`;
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

  const workPanel = (
    <section
      className="today-panel today-work"
      aria-labelledby="attention-title"
    >
      <header className="today-panel__header">
        <h2 id="attention-title">{t("dashboardScreen.nextWork")}</h2>
        <a href="#/schedule">{t("dashboardScreen.openSchedule")}</a>
      </header>
      <p className="today-provenance">
        {t("dashboardScreen.plannedInSchedule")}
      </p>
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
      {!data ? (
        panelBody(<WorkRowsSkeleton />, () => null)
      ) : windows.some(({ items }) => items.length) ? (
        // Grouped by window, so overdue work never hides today's or the coming week's.
        windows.map(
          ({ key, label, total, items }) =>
            items.length > 0 && (
              <section
                key={key}
                className="today-work-group"
                aria-labelledby={`today-work-${key}`}
              >
                <header>
                  <h3 id={`today-work-${key}`}>
                    {label}{" "}
                    <span>
                      {total !== undefined && items.length < total
                        ? t("dashboardScreen.earliestOf", {
                            length: String(items.length),
                            total: String(total),
                          })
                        : total}
                    </span>
                  </h3>
                  {total !== undefined && items.length < total && (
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
                </header>
                <ol className="today-work-list">
                  {items.map((item) => (
                    <li key={item.id}>
                      <time dateTime={item.due_on}>{item.due_on}</time>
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
                        !completions.has(item.id) &&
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
                        {item.status === "planned" && (
                          <StatusBadge
                            attention={
                              item.overdue && !completions.has(item.id)
                            }
                          >
                            {completions.has(item.id)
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
                          !completions.has(item.id) &&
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
                  ))}
                </ol>
              </section>
            ),
        )
      ) : (
        <EmptyState>
          {data.upcoming.length
            ? t("dashboardScreen.nothingIsOverdueDueToday")
            : t("dashboardScreen.noPlannedActivitiesScheduleWork")}
        </EmptyState>
      )}
      <p className="today-footnote">
        {t("dashboardScreen.overdueIsDerivedFromThe")}
      </p>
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
      <p className="today-provenance">
        {t("dashboardScreen.recordedInTheJournalAnd")}
      </p>
      {panelBody(<ActivityRowsSkeleton />, ({ overview }) =>
        overview.recent_activity.length ? (
          <ol className="today-activity">
            {overview.recent_activity.map((entry) => (
              <li key={entry.key}>
                <article>
                  <time>{historyDateLabel(entry)}</time>
                  <div>
                    <span className="today-activity__origin">
                      <StatusBadge>{historyOrigin(entry).surface}</StatusBadge>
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
          <EmptyState>
            {t("dashboardScreen.noRecentActivityJournalObservations")}
          </EmptyState>
        ),
      )}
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
        <a href="#/record">{t("dashboardScreen.openAllChoices")}</a>
      </header>
      <p className="today-provenance">
        {t("dashboardScreen.existingWorkflows")}
      </p>
      <RecordChoiceGrid
        compact
        disabled={!canWrite}
        ariaLabel={t("dashboardScreen.recordChoices")}
        onSelect={(choice) => {
          recordChoiceUsage(storageScope, choice.id);
        }}
      />
    </section>
  );

  const holdingsPanel = (
    <section
      className="today-panel today-holdings"
      aria-labelledby="collection-snapshot-title"
    >
      <header className="today-panel__header">
        <h2 id="collection-snapshot-title">
          {t("dashboardScreen.collectionSnapshot")}
        </h2>
      </header>
      <p className="today-provenance">{t("dashboardScreen.activeRecords")}</p>
      {state.status === "error" ? (
        <EmptyState>{t("dashboardScreen.notAvailable")}</EmptyState>
      ) : (
        <div className="today-metrics">
          <Metric
            label={t("dashboardScreen.individualPlants")}
            value={counts?.active_plants}
            context={t("dashboardScreen.activeIndividualRecords")}
            href="#/plants?type=plant"
          />
          <Metric
            label={t("dashboardScreen.plantGroups")}
            value={counts?.active_plant_groups}
            context={t("dashboardScreen.activeGroupsNotPlantTotals")}
            href="#/plants?type=group"
          />
          <Metric
            label={t("dashboardScreen.seedLots")}
            value={counts?.active_seed_lots}
            context={t("dashboardScreen.activeQuantityMayBeUnknown")}
            href="#/seeds"
          />
          <Metric
            label={t("dashboardScreen.sowings")}
            value={counts?.active_sowings}
            context={t("dashboardScreen.activePropagationRecords")}
            href="#/sowings"
          />
          <Metric
            label={t("dashboardScreen.botanicalIdentities")}
            value={data?.current_identities}
            context={t("dashboardScreen.inCurrentMaterialIncludingStored")}
            href="#/species-distribution?scope=current"
          />
        </div>
      )}
    </section>
  );

  const qualityPanel = (
    <section
      className="today-panel today-quality"
      aria-labelledby="data-quality-title"
    >
      <header className="today-panel__header">
        <h2 id="data-quality-title">{t("dashboardScreen.toReview")}</h2>
      </header>
      <p className="today-provenance">
        {t("dashboardScreen.derivedCountsOfCurrentRecords")}
      </p>
      {state.status === "error" ? (
        <EmptyState>{t("dashboardScreen.notAvailable")}</EmptyState>
      ) : (
        <dl className="today-ledger">
          <div>
            <dt>{t("dashboardScreen.activeSowingsWithoutAGermination")}</dt>
            <dd>
              {data ? data.sowings_unknown_germination : <SkeletonValue />}
            </dd>
          </div>
          <div>
            <dt>{t("dashboardScreen.activeSowingsWithZeroGerminated")}</dt>
            <dd>{data ? data.sowings_zero_germination : <SkeletonValue />}</dd>
          </div>
          <div>
            <dt>{t("dashboardScreen.activeSowingsWithGerminationRecorded")}</dt>
            <dd>{data ? data.sowings_with_germination : <SkeletonValue />}</dd>
          </div>
          <div>
            <dt>{t("dashboardScreen.purchasedSeedLotsWithoutAn")}</dt>
            <dd>
              {data ? data.purchase_packets_without_order : <SkeletonValue />}
            </dd>
          </div>
          <div>
            <dt>
              {t("dashboardScreen.currentIdentitiesWithReferenceKnowledge")}
            </dt>
            <dd>
              {data ? (
                coverage(data.identities_with_profile, data.current_identities)
              ) : (
                <SkeletonValue />
              )}
            </dd>
          </div>
          <div>
            <dt>{t("dashboardScreen.currentIdentitiesWithAConfirmed")}</dt>
            <dd>
              {data ? (
                coverage(data.identities_with_wfo, data.current_identities)
              ) : (
                <SkeletonValue />
              )}
            </dd>
          </div>
        </dl>
      )}
      <p className="today-footnote">
        {t.rich("dashboardScreen.aZeroCountIsRecorded", {
          a: (chunks) => <a href="#/sowings">{chunks}</a>,
          a2: (chunks) => <a href="#/seeds">{chunks}</a>,
          a3: (chunks) => <a href="#/identities">{chunks}</a>,
        })}
      </p>
    </section>
  );

  // DOM order is the visual order at every width: on phone (MOBILE-UX-001 slice d), work first,
  // then pending field captures, then Record grid, then Recent activity and supporting panels.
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
        <>
          {staleRefresh && (
            <StaleNotice
              onRetry={reload}
              pending={state.status === "ready" && state.refresh === "pending"}
            />
          )}
          <div className="today-lede">
            {value ? (
              summary(value)
            ) : (
              <Skeleton>
                <SkeletonText size="full" />
                <SkeletonText size="long" />
              </Skeleton>
            )}
          </div>
        </>
      )}

      {phone ? (
        <div className="today-main">
          {workPanel}
          <OutboxStatusStrip compact />
          {recordPanel}
          {recentPanel}
          {holdingsPanel}
          {qualityPanel}
        </div>
      ) : (
        <>
          <div className="today-main">
            <OutboxStatusStrip compact />
            {workPanel}
            {recentPanel}
          </div>
          <div className="today-side">
            {recordPanel}
            {holdingsPanel}
            {qualityPanel}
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
          onConfirm={() => {
            void handleConfirmComplete();
          }}
          onClose={() => {
            if (!completing) setConfirmComplete(null);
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
        description={t("dashboardScreen.plannedWorkRecordedActivityAnd")}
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
