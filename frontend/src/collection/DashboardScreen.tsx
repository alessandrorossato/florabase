import { useEffect, useState } from "react";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { PageHeader } from "../components/ReferenceUI";
import { usePhoneWidth } from "../components/usePhoneWidth";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  Metric,
  Page,
  StatusBadge,
} from "../components/WorkspaceUI";
import { OutboxStatusStrip } from "../field-capture/outbox/OutboxStatusStrip";
import { historyHref } from "../history/api";
import { historyDateLabel, historyOrigin } from "../history/presentation";
import { lightHaptic } from "../mobile/haptics";
import { RecordChoiceGrid } from "../record/RecordChoiceGrid";
import { recordChoiceUsage, recordScopeKey } from "../record/storage";
import { SavedViews } from "../saved-views/SavedViews";
import { transitionActivity, type Activity } from "../schedule/api";
import { ScheduleTargetLabel } from "../schedule/ScheduleTargetLabel";
import {
  activityAge,
  localDay,
  targetHref,
  targetLabels,
} from "../schedule/state";
import {
  cachedDashboard,
  getDashboard,
  isDashboardResponse,
  rememberDashboard,
  type DashboardResponse,
} from "./api";
import { useDashboardSearch } from "./DashboardSearch";
import "./dashboard.css";
import "./today.css";
import { getT } from "../i18n";
import { collectionCatalog } from "../i18n/catalogs/collection";
import { dateTimeFormat } from "../i18n/format";
const t = getT(collectionCatalog);

type State =
  | { status: "loading" }
  | { status: "ready"; day: string; value: DashboardResponse }
  | { status: "error" };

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

export function DashboardOverview() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const csrfToken = activeCsrfToken(auth.state);
  const phone = usePhoneWidth();
  const userId =
    auth.state.status === "authenticated" ? auth.state.session.user_id : "anon";
  const storageScope = recordScopeKey(userId);
  const [confirmComplete, setConfirmComplete] = useState<Activity | null>(null);
  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [day, setDay] = useState(localDay);
  const [seenDay, setSeenDay] = useState(day);
  const [state, setState] = useState<State>(() => {
    const cached = cachedDashboard(capability, day);
    return cached
      ? { status: "ready", day, value: cached }
      : { status: "loading" };
  });
  if (seenDay !== day) {
    setSeenDay(day);
    const cached = cachedDashboard(capability, day);
    setState(
      cached ? { status: "ready", day, value: cached } : { status: "loading" },
    );
  }
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // Check the calendar locally; no network polling while the day is unchanged.
    const timer = window.setInterval(() => {
      setDay(localDay());
    }, 30000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getDashboard(capability, controller.signal, day)
      .then((value: unknown) => {
        if (!isDashboardResponse(value))
          throw new Error(t("dashboardScreen.invalidDashboardResponse"));
        if (!controller.signal.aborted)
          setState((current) => {
            // Photos are a random pick: keep the shown ones so a same-day re-read does not reshuffle them.
            const next = {
              ...value,
              photos:
                current.status === "ready" && current.day === day
                  ? current.value.photos
                  : value.photos,
            };
            rememberDashboard(capability, day, next);
            return { status: "ready", day, value: next };
          });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        // A failed quiet re-read keeps the summary already on screen only when it belongs to today.
        // After midnight, yesterday's day-scoped lists must not stay shown.
        else
          setState((current) =>
            current.status === "ready" && current.day === day
              ? current
              : { status: "error" },
          );
      });
    return () => {
      controller.abort();
    };
  }, [attempt, authorized, capability, day, sessionExpired]);
  if (state.status === "loading")
    return (
      <LoadingState>
        {t("dashboardScreen.loadingCollectionOverview")}
      </LoadingState>
    );
  if (state.status === "error")
    return (
      <ErrorState
        onRetry={() => {
          setState({ status: "loading" });
          setAttempt((n) => n + 1);
        }}
      >
        {t("dashboardScreen.florabaseCouldNotLoadToday")}
      </ErrorState>
    );
  const { counts, overview: data } = state.value;
  const windows = [
    {
      key: "overdue",
      label: t("dashboardScreen.overdue"),
      total: data.overdue,
      items: data.overdue_items,
    },
    {
      key: "today",
      label: t("dashboardScreen.dueTodayPlain"),
      total: data.due_today,
      items: data.due_today_items,
    },
    {
      key: "next_seven_days",
      label: t("dashboardScreen.next7Days"),
      total: data.next_seven_days,
      items: data.next_seven_days_items,
    },
  ];
  async function handleConfirmComplete() {
    if (!confirmComplete || !csrfToken || completing) return;
    setCompleting(true);
    setCompleteError(null);
    try {
      await transitionActivity(
        confirmComplete,
        "complete",
        csrfToken,
        capability,
      );
      lightHaptic();
      setConfirmComplete(null);
      setAttempt((n) => n + 1);
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) {
        sessionExpired();
        return;
      }
      setConfirmComplete(null);
      setCompleteError(t("dashboardScreen.completeFailed"));
    } finally {
      setCompleting(false);
    }
  }

  const coverage = (value: number) =>
    `${String(value)} of ${String(data.current_identities)}`;

  const workPanel = (
    <section
      className="today-panel today-work"
      aria-labelledby="attention-title"
    >
      <header className="today-panel__header">
        <h3 id="attention-title">{t("dashboardScreen.nextWork")}</h3>
        <a href="#/schedule">{t("dashboardScreen.openSchedule")}</a>
      </header>
      <p className="today-provenance">
        {t("dashboardScreen.plannedInSchedule")}
      </p>
      {completeError && (
        <p className="notice notice--error" role="alert">
          {completeError}
        </p>
      )}
      <div className="today-windows">
        {windows.map(({ key, label, total }) => (
          <a
            key={key}
            aria-label={`${label}: ${String(total)}`}
            href={`#/schedule?window=${key}`}
            className={
              key === "overdue" && total > 0 ? "has-attention" : undefined
            }
          >
            <strong>{total}</strong>
            <span>{label}</span>
          </a>
        ))}
      </div>
      {windows.some(({ items }) => items.length) ? (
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
                  <h4 id={`today-work-${key}`}>
                    {label}{" "}
                    <span>
                      {items.length < total
                        ? t("dashboardScreen.earliestOf", {
                            length: String(items.length),
                            total: String(total),
                          })
                        : total}
                    </span>
                  </h4>
                  {items.length < total && (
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
                        </p>
                      </div>
                      <div className="today-work-row__end">
                        {item.status === "planned" && (
                          <StatusBadge attention={item.overdue}>
                            {relativeAge(item, data.today)}
                          </StatusBadge>
                        )}
                        {phone &&
                          !demoReadOnly &&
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
                                setCompleteError(null);
                                setConfirmComplete(item);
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
        <h3 id="recent-activity-title">
          {t("dashboardScreen.recentActivity")}
        </h3>
        <span className="today-links">
          <a href="#/events">{t("dashboardScreen.openJournal")}</a>
          <a href="#/history">{t("dashboardScreen.openHistory")}</a>
        </span>
      </header>
      <p className="today-provenance">
        {t("dashboardScreen.recordedInTheJournalAnd")}
      </p>
      {data.recent_activity.length ? (
        <ol className="today-activity">
          {data.recent_activity.map((entry) => (
            <li key={entry.key}>
              <article>
                <time>{historyDateLabel(entry)}</time>
                <div>
                  <span className="today-activity__origin">
                    <StatusBadge>{historyOrigin(entry).surface}</StatusBadge>
                    {entry.status === "reversed" && (
                      <StatusBadge>{t("dashboardScreen.reversed")}</StatusBadge>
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
      )}
    </section>
  );

  const recordPanel = (
    <section
      className="today-panel today-record"
      aria-labelledby="record-title"
    >
      <header className="today-panel__header">
        <h3 id="record-title">{t("dashboardScreen.record")}</h3>
        <a href="#/record">{t("dashboardScreen.openAllChoices")}</a>
      </header>
      <p className="today-provenance">
        {t("dashboardScreen.existingWorkflows")}
      </p>
      <RecordChoiceGrid
        compact
        disabled={demoReadOnly}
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
        <h3 id="collection-snapshot-title">
          {t("dashboardScreen.collectionSnapshot")}
        </h3>
      </header>
      <p className="today-provenance">{t("dashboardScreen.activeRecords")}</p>
      <div className="today-metrics">
        <Metric
          label={t("dashboardScreen.individualPlants")}
          value={counts.active_plants}
          context={t("dashboardScreen.activeIndividualRecords")}
          href="#/plants?type=plant"
        />
        <Metric
          label={t("dashboardScreen.plantGroups")}
          value={counts.active_plant_groups}
          context={t("dashboardScreen.activeGroupsNotPlantTotals")}
          href="#/plants?type=group"
        />
        <Metric
          label={t("dashboardScreen.seedLots")}
          value={counts.active_seed_lots}
          context={t("dashboardScreen.activeQuantityMayBeUnknown")}
          href="#/seeds"
        />
        <Metric
          label={t("dashboardScreen.sowings")}
          value={counts.active_sowings}
          context={t("dashboardScreen.activePropagationRecords")}
          href="#/sowings"
        />
        <Metric
          label={t("dashboardScreen.botanicalIdentities")}
          value={data.current_identities}
          context={t("dashboardScreen.inCurrentMaterialIncludingStored")}
          href="#/species-distribution?scope=current"
        />
      </div>
    </section>
  );

  const qualityPanel = (
    <section
      className="today-panel today-quality"
      aria-labelledby="data-quality-title"
    >
      <header className="today-panel__header">
        <h3 id="data-quality-title">{t("dashboardScreen.toReview")}</h3>
      </header>
      <p className="today-provenance">
        {t("dashboardScreen.derivedCountsOfCurrentRecords")}
      </p>
      <dl className="today-ledger">
        <div>
          <dt>{t("dashboardScreen.activeSowingsWithoutAGermination")}</dt>
          <dd>{data.sowings_unknown_germination}</dd>
        </div>
        <div>
          <dt>{t("dashboardScreen.activeSowingsWithZeroGerminated")}</dt>
          <dd>{data.sowings_zero_germination}</dd>
        </div>
        <div>
          <dt>{t("dashboardScreen.activeSowingsWithGerminationRecorded")}</dt>
          <dd>{data.sowings_with_germination}</dd>
        </div>
        <div>
          <dt>{t("dashboardScreen.purchasedSeedLotsWithoutAn")}</dt>
          <dd>{data.purchase_packets_without_order}</dd>
        </div>
        <div>
          <dt>
            {t("dashboardScreen.currentIdentitiesWithReferenceKnowledge")}
          </dt>
          <dd>{coverage(data.identities_with_profile)}</dd>
        </div>
        <div>
          <dt>{t("dashboardScreen.currentIdentitiesWithAConfirmed")}</dt>
          <dd>{coverage(data.identities_with_wfo)}</dd>
        </div>
      </dl>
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
      <p className="today-lede">{summary(state.value)}</p>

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
    <Page titleId="dashboard-title" className="workspace--dashboard">
      <PageHeader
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
            <SavedViews
              surface="global_search"
              state={search.savedState}
              allSurfaces
              presentation="dialog"
            />
          </div>
        }
      />
      {search.content}
      {!search.active && <DashboardOverview />}
    </Page>
  );
}
