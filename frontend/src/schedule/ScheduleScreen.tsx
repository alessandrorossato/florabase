import { Icon } from "../components/Icon";
import { isLeavingPage } from "../shell/shownPage";
import { LoadingRegion, TimelineSkeleton } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionLink } from "../components/Action";
import { FormActions } from "../components/ReferenceUI";
import { PageFrame } from "../components/PageFrame";
import { ActivityChoices } from "../events/ActivityFilters";
import { selectionLabel } from "../events/filterSelection";
import { ActivityTools } from "../events/ActivityTools";
import {
  activityEyebrow,
  activityPageTitles,
} from "../events/activityPageMeta";
import "../events/activity.css";
import { ScheduleNavigation } from "./ScheduleNavigation";
import { ScheduleCalendar } from "./ScheduleCalendar";
import {
  ScheduleActivityRow,
  type ActivityAction,
} from "./ScheduleActivityRow";
import { TaskDialog } from "../components/TaskDialog";
import {
  getActivity,
  getTarget,
  listCalendar,
  listExpected,
  listSchedule,
  postponeActivity,
  postponeLateActivities,
  skipActivity,
  stopRoutine,
  transitionActivity,
  undoCompleteActivity,
  writeActivity,
  type Activity,
  type RoutineSummary,
  type ScheduleCompleteResult,
  type ScheduleEvent,
  type ScheduleExpectedOccurrence,
  type SchedulePage,
} from "./api";
import { monthDays, weekStripDays } from "./calendar";
import { useLookOnly } from "../components/lookOnly";
import { newIdempotencyKey } from "../field-capture/api";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import { useActionSaver } from "../offline-actions/useActions";
import { canQueueEvent, completeActivity } from "./completeActivity";
import { useServerCapability } from "../mobile/capabilities";
import { getApplicationSettings } from "../settings/api";
import {
  DEFAULT_GROWING_SEASON_MONTHS,
  addDaysIso,
  formatShortDay,
} from "./recurrence";
import { ActivityDialog, type ScheduleDialogState } from "./ScheduleFormDialog";
import {
  activityLabels,
  compatibleEventKinds,
  defaultState,
  localDay,
  readScheduleState,
  scheduleHash,
  targetHref,
  targetLabels,
  statusLabels,
  windowLabels,
  type ActivityKind,
  type ScheduleState,
} from "./state";
import "./schedule.css";
import { getT } from "../i18n";
import { scheduleCatalog } from "../i18n/catalogs/schedule";
const t = getT(scheduleCatalog);
const tOffline = getT(offlineActionsCatalog);

export { ActivityDialog } from "./ScheduleFormDialog";

interface CompletionFeedback {
  message: string;
  completed?: Activity;
  workflowLink?: { href: string; label: string };
}

const WORKFLOW_RECORD_KINDS = new Set<ActivityKind>([
  "check_germination",
  "check_rooting",
  "harvest",
]);

function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as { detail?: { message?: string } } | undefined;
    if (body?.detail?.message) return body.detail.message;
    if (error.status === 409)
      return t("scheduleScreen.thisActivityChangedOrIts");
  }
  return t("scheduleScreen.florabaseCouldNotSaveThis");
}

/** An empty filtered page alone cannot prove that its filters removed existing work. */
function EmptyScheduleList({
  state,
  onExpire,
}: {
  state: ScheduleState;
  onExpire: () => void;
}) {
  const auth = useAuth();
  const { capability } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const filterHash = scheduleHash(state);
  const narrowed = Boolean(
    state.window !== "all" ||
    state.activity_kind.length ||
    state.target_kind.length ||
    Boolean(state.target_id) ||
    Boolean(state.routine_id) ||
    Boolean(state.q),
  );
  const [baseline, setBaseline] = useState<{
    hash: string;
    total: number;
  } | null>(null);
  useEffect(() => {
    if (!narrowed || !authorized) return;
    const c = new AbortController();
    const status = readScheduleState(filterHash).status;
    void listSchedule({ ...defaultState, status }, 0, 1, capability, c.signal)
      .then((page) => {
        if (!c.signal.aborted)
          setBaseline({ hash: filterHash, total: page.total });
      })
      .catch((error: unknown) => {
        if (c.signal.aborted || isExpectedAuthCancellation(error)) return;
        if (error instanceof ApiError && error.status === 401) onExpire();
      });
    return () => {
      c.abort();
    };
  }, [filterHash, narrowed, onExpire, authorized, capability]);
  const total = baseline?.hash === filterHash ? baseline.total : null;
  const filtered = narrowed && total !== 0;
  return (
    <div className="schedule-list-empty" role="status">
      <p>
        {filtered
          ? t("scheduleScreen.noActivitiesMatchTheseFilters")
          : state.status.length === 1
            ? state.status[0] === "planned"
              ? t("scheduleScreen.noPlannedActivitiesYet")
              : t("scheduleScreen.noActivities", { value: state.status[0] })
            : t("scheduleScreen.noScheduledActivitiesYet")}
      </p>
    </div>
  );
}

function savedNotice(saved: Activity): string {
  return t("scheduleScreen.activitySavedNotice", {
    status: saved.status,
    linked: saved.linked_event_id ? "yes" : "no",
  });
}

function buildCompletionFeedback(
  done: ScheduleCompleteResult,
  supportsRoutines: boolean,
): CompletionFeedback {
  const workflowLink =
    done.target && WORKFLOW_RECORD_KINDS.has(done.activity_kind)
      ? {
          href: targetHref(done.target),
          label: t("scheduleScreen.recordInWorkflow", {
            item: done.target.label,
          }),
        }
      : undefined;

  if (!supportsRoutines) {
    return { message: savedNotice(done), workflowLink };
  }
  if (done.location_empty) {
    return {
      message: t("scheduleScreen.completedLocationEmptyNotice", {
        title: done.title,
      }),
      completed: done,
      workflowLink,
    };
  }
  if (done.next_activity) {
    return {
      message: t("scheduleScreen.completedNextNotice", {
        title: done.title,
        date: formatShortDay(done.next_activity.due_on),
      }),
      completed: done,
      workflowLink,
    };
  }
  if (done.routine_ended_reason) {
    return {
      message: t("scheduleScreen.completedRoutineEndedNotice", {
        title: done.title,
      }),
      completed: done,
      workflowLink,
    };
  }
  return {
    message: savedNotice(done),
    completed: done,
    workflowLink,
  };
}

export function ScheduleScreen() {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const lookOnly = useLookOnly();
  const saveAction = useActionSaver();
  const supportsRoutines = useServerCapability("schedule-routines");
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState(readScheduleState);
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    page: SchedulePage | null;
    failures: number;
  } | null>(null);
  const [expectedItems, setExpectedItems] = useState<
    ScheduleExpectedOccurrence[]
  >([]);
  const [doneRecordsJournal, setDoneRecordsJournal] = useState(true);
  const [growingSeasonMonths, setGrowingSeasonMonths] = useState<
    readonly number[]
  >(DEFAULT_GROWING_SEASON_MONTHS);
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<ScheduleDialogState | null>(null);
  const [postponeTarget, setPostponeTarget] = useState<Activity | null>(null);
  const [postponeDate, setPostponeDate] = useState("");
  const [postponeAllOpen, setPostponeAllOpen] = useState(false);
  const [postponeAllDate, setPostponeAllDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<CompletionFeedback | null>(null);
  const [day, setDay] = useState(localDay);
  const csrf = activeCsrfToken(auth.state);
  const owner =
    auth.state.status === "authenticated" && auth.state.session.owner;
  const expire = useCallback(() => {
    sessionExpired();
  }, [sessionExpired]);
  const queryHash = scheduleHash({
    ...state,
    date: state.view === "calendar" ? "" : state.date,
  });
  const key = JSON.stringify([queryHash, offset, day]);
  const current = result?.key === key ? result : null;
  const page = current?.page;
  const failures = current?.failures ?? 0;
  const loadError = failures > 0 && !page;
  const projectionDay = page?.today ?? day;

  useEffect(() => {
    const timer = window.setInterval(() => {
      setDay(localDay());
    }, 30000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  // Load Activity settings once when server supports routines
  useEffect(() => {
    if (!authorized || !supportsRoutines) return;
    const c = new AbortController();
    void getApplicationSettings(capability, c.signal)
      .then((settings) => {
        if (c.signal.aborted) return;
        if (typeof settings.schedule_done_records_journal === "boolean") {
          setDoneRecordsJournal(settings.schedule_done_records_journal);
        }
        if (
          Array.isArray(settings.growing_season_months) &&
          settings.growing_season_months.length > 0
        ) {
          setGrowingSeasonMonths(settings.growing_season_months);
        }
      })
      .catch(() => {
        // Keep safe defaults if settings endpoint is unavailable.
      });
    return () => {
      c.abort();
    };
  }, [authorized, supportsRoutines, capability]);

  useEffect(() => {
    if (!authorized) return;
    const c = new AbortController();
    const queryState = readScheduleState(queryHash);
    void (
      queryState.view === "calendar"
        ? listCalendar(queryState, capability, c.signal)
        : listSchedule(
            queryState,
            offset,
            50,
            capability,
            c.signal,
            queryState.date || undefined,
          )
    )
      .then((value) => {
        if (c.signal.aborted) return;
        if (queryState.view === "list" && offset > 0 && !value.items.length)
          setOffset(0);
        else setResult({ key, page: value, failures: 0 });
      })
      .catch((e: unknown) => {
        if (c.signal.aborted || isExpectedAuthCancellation(e)) return;
        if (e instanceof ApiError && e.status === 401) expire();
        else
          setResult((previous) => {
            const same = previous?.key === key ? previous : null;
            return {
              key,
              page: same?.page ?? null,
              failures: (same?.failures ?? 0) + 1,
            };
          });
      });
    return () => {
      c.abort();
    };
  }, [queryHash, offset, key, attempt, expire, authorized, capability]);

  // Fetch expected routine dates for the visible week strip or month grid
  useEffect(() => {
    if (!authorized || !supportsRoutines) return;
    const queryState = readScheduleState(queryHash);
    const includesPlanned =
      queryState.status.length === 0 || queryState.status.includes("planned");
    if (!includesPlanned) return;
    const rangeDays =
      queryState.view === "calendar"
        ? monthDays(queryState.month)
        : weekStripDays(queryState, day);
    const dueFrom = rangeDays[0];
    const dueTo = rangeDays.at(-1);
    if (!dueFrom || !dueTo) return;
    const c = new AbortController();
    void listExpected(queryState, dueFrom, dueTo, capability, c.signal)
      .then((res) => {
        if (!c.signal.aborted) setExpectedItems(res.items);
      })
      .catch(() => {
        if (!c.signal.aborted) setExpectedItems([]);
      });
    return () => {
      c.abort();
    };
  }, [authorized, supportsRoutines, queryHash, day, attempt, capability]);

  const route = useCallback(() => {
    setState((previous) => {
      const next = readScheduleState();
      return scheduleHash(previous) === scheduleHash(next) ? previous : next;
    });
    setOffset(0);
    const [path, query = ""] = window.location.hash.split("?", 2);
    const p = new URLSearchParams(query);
    const id = path.split("/")[2];
    setError("");
    setDialog(null);
    const c = new AbortController();
    if (!authorized) {
      return () => {
        c.abort();
      };
    }
    if (id) {
      void getActivity(id, capability, c.signal)
        .then((item) => {
          if (!c.signal.aborted)
            setDialog({ action: "inspect", item, target: item.target });
        })
        .catch((e: unknown) => {
          if (c.signal.aborted || isExpectedAuthCancellation(e)) return;
          if (e instanceof ApiError && e.status === 401) expire();
          else
            setFeedback({
              message: t("scheduleScreen.couldNotLoadThisScheduled"),
            });
        });
    } else if (p.get("action") === "create") {
      const parsed = readScheduleState();
      if (parsed.target_kind.length === 1 && parsed.target_id)
        void getTarget(
          parsed.target_kind[0],
          parsed.target_id,
          capability,
          c.signal,
        )
          .then((target) => {
            if (!c.signal.aborted)
              setDialog({ action: "create", item: null, target });
          })
          .catch((e: unknown) => {
            if (c.signal.aborted || isExpectedAuthCancellation(e)) return;
            if (e instanceof ApiError && e.status === 401) expire();
            else
              setFeedback({
                message: t("scheduleScreen.theSelectedTargetCouldNot"),
              });
          });
      else setDialog({ action: "create", item: null, target: null });
    }
    return () => {
      c.abort();
    };
  }, [authorized, capability, expire]);

  useEffect(() => {
    let disposed = false;
    let clean: (() => void) | undefined;
    queueMicrotask(() => {
      if (!disposed) clean = route();
    });
    const sync = () => {
      if (isLeavingPage()) return;
      clean?.();
      clean = route();
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      disposed = true;
      clean?.();
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [route]);

  function update(next: ScheduleState, typing = false) {
    if (typing) window.history.replaceState(null, "", scheduleHash(next));
    else window.history.pushState(null, "", scheduleHash(next));
    setState(next);
    setOffset(0);
  }

  function close() {
    setDialog(null);
    setError("");
    window.history.replaceState(null, "", scheduleHash(state));
  }

  async function save(work: () => Promise<CompletionFeedback>) {
    setBusy(true);
    setError("");
    try {
      setFeedback(await work());
      close();
      setOffset(0);
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else
        setError(lookOnly ? tOffline("queue.saveFailed") : apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickDone(item: Activity) {
    const possible = compatibleEventKinds(item, supportsRoutines, lookOnly);
    // Movement needs a destination Location first.
    if (
      item.activity_kind === "move" &&
      possible.includes("movement") &&
      !lookOnly
    ) {
      setError("");
      setDialog({
        action: "complete",
        item,
        target: item.target,
        key: newIdempotencyKey(),
      });
      return;
    }

    const autoEvent: ScheduleEvent | null =
      doneRecordsJournal && possible.length > 0 && possible[0] !== "movement"
        ? {
            kind: possible[0],
            occurred_on: projectionDay,
            notes: null,
            destination_location_id: null,
          }
        : null;

    setBusy(true);
    setError("");
    try {
      if (saveAction && canQueueEvent(autoEvent) && lookOnly) {
        const saved = await completeActivity(
          saveAction,
          newIdempotencyKey(),
          item,
          autoEvent,
          projectionDay,
        );
        setFeedback({
          message:
            saved.status === "waiting" && item.routine
              ? t("scheduleScreen.completedOfflineNextNotice", {
                  title: item.title,
                })
              : saved.status === "waiting"
                ? tOffline("queue.waiting")
                : saved.status === "attention"
                  ? tOffline("queue.attention")
                  : savedNotice({
                      ...item,
                      status: "completed",
                      linked_event_id: saved.result?.event_ids[0] ?? null,
                    }),
        });
      } else {
        const done = await transitionActivity(
          item,
          "complete",
          csrf,
          capability,
          autoEvent,
          projectionDay,
        );
        setFeedback(buildCompletionFeedback(done, supportsRoutines));
      }
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else
        setFeedback({
          message: lookOnly ? tOffline("queue.saveFailed") : apiErrorMessage(e),
        });
    } finally {
      setBusy(false);
    }
  }

  async function handlePostpone(item: Activity, dueOn: string) {
    setBusy(true);
    try {
      await postponeActivity(item, dueOn, csrf, capability);
      setPostponeTarget(null);
      setFeedback({
        message: t("scheduleScreen.postponedNotice", {
          title: item.title,
          date: formatShortDay(dueOn, { weekday: true }),
        }),
      });
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else setFeedback({ message: apiErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function handleSkip(item: Activity) {
    setBusy(true);
    setError("");
    try {
      const res = await skipActivity(item, csrf, capability);
      close();
      setFeedback({
        message: res.next_activity
          ? t("scheduleScreen.skippedNextNotice", {
              title: item.title,
              date: formatShortDay(res.next_activity.due_on),
            })
          : t("scheduleScreen.skippedEndedNotice", { title: item.title }),
      });
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleStopRoutine(routine: RoutineSummary, keepOpen: boolean) {
    setBusy(true);
    setError("");
    try {
      await stopRoutine(routine, keepOpen, csrf, capability);
      close();
      setFeedback({
        message: t("routines.stoppedNotice", {
          title: dialog?.item?.title ?? "",
        }),
      });
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleUndo(completed: Activity) {
    setBusy(true);
    setError("");
    try {
      const reopened = await undoCompleteActivity(completed, csrf, capability);
      close();
      setFeedback({
        message: t("scheduleScreen.undoneNotice", { title: reopened.title }),
      });
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else {
        const reason = apiErrorMessage(e);
        if (dialog) setError(reason);
        else
          setFeedback({
            message: t("scheduleScreen.undoFailed", { reason }),
          });
      }
    } finally {
      setBusy(false);
    }
  }

  function handleRowAction(action: ActivityAction, item: Activity) {
    if (action === "quick_done") {
      void handleQuickDone(item);
      return;
    }
    if (action === "postpone_pick") {
      setPostponeTarget(item);
      setPostponeDate(addDaysIso(projectionDay, 1) ?? projectionDay);
      return;
    }
    if (action === "skip") {
      void handleSkip(item);
      return;
    }
    setError("");
    setDialog({
      action,
      item,
      target: item.target,
      key: newIdempotencyKey(),
    });
  }

  async function reload() {
    if (!dialog?.item) return;
    setBusy(true);
    try {
      const item = await getActivity(dialog.item.id, capability);
      setDialog({
        ...dialog,
        item,
        target: item.target,
        action: item.status === "planned" ? dialog.action : "inspect",
      });
      setError("");
      setAttempt((a) => a + 1);
    } catch (e) {
      if (isExpectedAuthCancellation(e)) return;
      if (e instanceof ApiError && e.status === 401) expire();
      else setError(t("scheduleScreen.couldNotReloadTheCurrent"));
    } finally {
      setBusy(false);
    }
  }

  const lateHeading = supportsRoutines
    ? t("scheduleScreen.late")
    : t("scheduleScreen.overdue");
  const groups = [
    lateHeading,
    t("scheduleScreen.today"),
    t("scheduleScreen.next7Days"),
    t("scheduleScreen.later"),
    t("scheduleScreen.completedPlain"),
    t("scheduleScreen.cancelledPlain"),
  ];

  const nextView = state.view === "list" ? "calendar" : "list";
  const legacyViewSwitcher = (
    <ActionLink
      className="button-link button--secondary schedule-view-switch"
      icon={nextView === "list" ? "list" : "calendar"}
      href={scheduleHash({ ...state, view: nextView })}
      onClick={(event) => {
        if (
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          event.preventDefault();
          update({ ...state, view: nextView });
        }
      }}
    >
      {nextView === "list"
        ? t("scheduleScreen.agenda")
        : t("scheduleScreen.calendar")}
    </ActionLink>
  );

  const segmentedViewSwitcher = (
    <div
      className="schedule-view-segmented"
      role="group"
      aria-label={t("scheduleScreen.scheduleView")}
    >
      <button
        type="button"
        className={`schedule-view-segmented__btn${state.view === "list" ? " schedule-view-segmented__btn--active" : ""}`}
        aria-pressed={state.view === "list"}
        onClick={() => {
          if (state.view !== "list") update({ ...state, view: "list" });
        }}
      >
        {t("scheduleScreen.agenda")}
      </button>
      <button
        type="button"
        className={`schedule-view-segmented__btn${state.view === "calendar" ? " schedule-view-segmented__btn--active" : ""}`}
        aria-pressed={state.view === "calendar"}
        onClick={() => {
          if (state.view !== "calendar") update({ ...state, view: "calendar" });
        }}
      >
        {t("scheduleScreen.month")}
      </button>
    </div>
  );

  function group(item: Activity): string {
    if (item.status !== "planned")
      return item.status === "completed"
        ? t("scheduleScreen.completedPlain")
        : t("scheduleScreen.cancelledPlain");
    if (item.due_on < projectionDay) return lateHeading;
    if (item.due_on === projectionDay) return t("scheduleScreen.today");
    const horizon = new Date(`${projectionDay}T12:00:00`);
    horizon.setDate(horizon.getDate() + 7);
    return item.due_on <= localDay(horizon)
      ? t("scheduleScreen.next7Days")
      : t("scheduleScreen.later");
  }

  const plannedCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of page?.items ?? []) {
      if (item.status === "planned") {
        map.set(item.due_on, (map.get(item.due_on) ?? 0) + 1);
      }
    }
    return map;
  }, [page]);

  const expectedCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const occ of expectedItems) {
      map.set(occ.expected_on, (map.get(occ.expected_on) ?? 0) + 1);
    }
    return map;
  }, [expectedItems]);

  const lateItems = useMemo(
    () =>
      (page?.items ?? []).filter(
        (item) => item.status === "planned" && item.due_on < projectionDay,
      ),
    [page, projectionDay],
  );

  const isDefaultPlannedOnly =
    state.status.length === 1 && state.status[0] === "planned";
  const showStatusFilterChip =
    state.status.length > 0 &&
    state.status.length < 3 &&
    (!supportsRoutines || !isDefaultPlannedOnly);

  const beta19KindLabels = {
    repot: activityLabels.repot,
    water: activityLabels.water,
    fertilize: activityLabels.fertilize,
    move: activityLabels.move,
    check_germination: activityLabels.check_germination,
    check_rooting: activityLabels.check_rooting,
    inspect: activityLabels.inspect,
    harvest: activityLabels.harvest,
    follow_up: activityLabels.follow_up,
  } as const;
  type Beta19Kind = keyof typeof beta19KindLabels;
  const maxKindCount = supportsRoutines
    ? Object.keys(activityLabels).length
    : Object.keys(beta19KindLabels).length;

  return (
    <PageFrame
      className="schedule-workspace activity-page"
      titleId="schedule-title"
      eyebrow={activityEyebrow}
      title={activityPageTitles.Schedule}
      description={
        supportsRoutines
          ? undefined
          : t("scheduleScreen.futureWorkPlannedForYour")
      }
      tools={
        <ActivityTools
          name="Schedule"
          leading={supportsRoutines ? segmentedViewSwitcher : undefined}
          query={state.q}
          onSearch={(q) => {
            update({ ...state, q }, true);
          }}
          resetFilters={() => {
            update({
              ...defaultState,
              status: supportsRoutines ? ["planned"] : [],
              q: state.q,
              view: state.view,
              month: state.month,
              date: state.date,
            });
          }}
          primaryAction={
            owner &&
            !lookOnly && (
              <button
                type="button"
                className="schedule-create button--primary"
                aria-label={
                  supportsRoutines
                    ? t("scheduleScreen.planActivity")
                    : t("scheduleScreen.scheduleActivity")
                }
                onClick={() => {
                  setDialog({
                    action: "create",
                    item: null,
                    target: null,
                    due: state.date || undefined,
                  });
                }}
              >
                {supportsRoutines
                  ? t("scheduleScreen.plan")
                  : t("scheduleScreen.scheduleActivityButton")}
              </button>
            )
          }
          activeFilters={[
            ...(showStatusFilterChip
              ? [
                  {
                    label: t("scheduleScreen.statusPlain"),
                    value: selectionLabel(state.status, statusLabels),
                    onRemove: () => {
                      update({
                        ...state,
                        status: supportsRoutines ? ["planned"] : [],
                      });
                    },
                  },
                ]
              : []),
            ...(state.window !== "all"
              ? [
                  {
                    label: t("scheduleScreen.dateWindow"),
                    value: windowLabels[state.window],
                    onRemove: () => {
                      update({ ...state, window: "all" });
                    },
                  },
                ]
              : []),
            ...(state.activity_kind.length > 0 &&
            state.activity_kind.length < maxKindCount
              ? [
                  {
                    label: t("scheduleScreen.activityKind"),
                    value: selectionLabel(state.activity_kind, activityLabels),
                    onRemove: () => {
                      update({ ...state, activity_kind: [] });
                    },
                  },
                ]
              : []),
            ...(state.target_kind.length
              ? [
                  {
                    label: t("scheduleScreen.targetType"),
                    value: selectionLabel(state.target_kind, targetLabels),
                    onRemove: () => {
                      update({ ...state, target_kind: [], target_id: "" });
                    },
                  },
                ]
              : []),
            ...(state.target_id
              ? [
                  {
                    label: t("scheduleScreen.target"),
                    value: t("scheduleScreen.selectedRecord"),
                    onRemove: () => {
                      update({ ...state, target_id: "" });
                    },
                  },
                ]
              : []),
            ...(state.routine_id
              ? [
                  {
                    label: t("routines.title"),
                    value: t("scheduleScreen.selectedRecord"),
                    onRemove: () => {
                      update({ ...state, routine_id: "" });
                    },
                  },
                ]
              : []),
          ]}
        >
          <ActivityChoices
            title={t("scheduleScreen.statusPlain")}
            labels={statusLabels}
            selected={state.status}
            onChange={(status) => {
              update({ ...state, status: status.length === 3 ? [] : status });
            }}
          />
          <label className="field activity-window-field">
            {t("scheduleScreen.dateWindow")}
            <select
              value={state.window}
              onChange={(event) => {
                update({
                  ...state,
                  window: event.target.value as ScheduleState["window"],
                });
              }}
            >
              {Object.entries(windowLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {supportsRoutines ? (
            <ActivityChoices
              title={t("scheduleScreen.activityKind")}
              labels={activityLabels}
              selected={state.activity_kind}
              onChange={(activity_kind) => {
                update({ ...state, activity_kind });
              }}
            />
          ) : (
            <ActivityChoices
              title={t("scheduleScreen.activityKind")}
              labels={beta19KindLabels}
              selected={state.activity_kind.filter(
                (k): k is Beta19Kind => k !== "prune" && k !== "treat",
              )}
              onChange={(activity_kind) => {
                update({ ...state, activity_kind });
              }}
            />
          )}
          <ActivityChoices
            title={t("scheduleScreen.targetType")}
            labels={targetLabels}
            selected={state.target_kind}
            onChange={(target_kind) => {
              update({ ...state, target_kind, target_id: "" });
            }}
          />
        </ActivityTools>
      }
    >
      <ScheduleNavigation
        state={state}
        today={projectionDay}
        switcher={supportsRoutines ? undefined : legacyViewSwitcher}
        plannedCounts={supportsRoutines ? plannedCounts : undefined}
        expectedCounts={supportsRoutines ? expectedCounts : undefined}
        onChange={update}
      />
      {!supportsRoutines && page && page.overdue_count > 0 && (
        <p className="schedule-attention">
          <a
            href={scheduleHash({
              ...state,
              view: "list",
              date: "",
              status: ["planned"],
              window: "overdue",
            })}
          >
            {t("scheduleScreen.plannedOverdueActivitiesInThe", {
              count: page.overdue_count,
            })}
          </a>
        </p>
      )}
      {state.view === "list" && page && (
        <p role="status" className="sr-only">
          {t("scheduleScreen.matchingActivities", {
            count: page.total,
          })}
          {state.date
            ? ` ${t("scheduleScreen.onDate", { date: state.date })}`
            : ""}{" "}
          {t("scheduleScreen.countsBelowReferToThis")}
        </p>
      )}
      {!supportsRoutines && state.view === "list" && page && (
        <h2>{t("scheduleScreen.activities", { count: page.total })}</h2>
      )}
      {feedback && (
        <div className="schedule-feedback-banner" role="status">
          <span>{feedback.message}</span>
          <div className="schedule-feedback-banner__actions">
            {feedback.completed && supportsRoutines && !lookOnly && owner && (
              <>
                <button
                  type="button"
                  className="button--secondary"
                  disabled={busy}
                  onClick={() => {
                    if (feedback.completed) void handleUndo(feedback.completed);
                  }}
                >
                  {t("scheduleScreen.undo")}
                </button>
                <button
                  type="button"
                  className="button--quiet"
                  disabled={busy}
                  onClick={() => {
                    if (feedback.completed) {
                      setError("");
                      setDialog({
                        action: "inspect",
                        item: feedback.completed,
                        target: feedback.completed.target,
                      });
                    }
                  }}
                >
                  {t("scheduleScreen.changeDetails")}
                </button>
              </>
            )}
            {feedback.workflowLink && (
              <a
                className="button-link button--quiet"
                href={feedback.workflowLink.href}
              >
                {feedback.workflowLink.label}
              </a>
            )}
          </div>
        </div>
      )}
      {failures > 0 && page && (
        <StaleNotice
          failures={failures}
          onRetry={() => {
            setAttempt((a) => a + 1);
          }}
        />
      )}
      {state.view === "calendar" ? (
        <ScheduleCalendar
          key={state.month}
          state={state}
          navigation={<></>}
          page={page ?? null}
          expected={supportsRoutines ? expectedItems : []}
          error={loadError}
          today={projectionDay}
          owner={owner}
          onChange={update}
          onRetry={() => {
            setAttempt((a) => a + 1);
          }}
          onAction={handleRowAction}
          onPostponeDate={
            supportsRoutines
              ? (item, dueOn) => {
                  void handlePostpone(item, dueOn);
                }
              : undefined
          }
          onCreate={(due) => {
            setError("");
            setDialog({ action: "create", item: null, target: null, due });
          }}
        />
      ) : loadError ? (
        <div role="alert">
          <p>{t("scheduleScreen.florabaseCouldNotLoadSchedule")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((a) => a + 1);
            }}
          >
            {t("scheduleScreen.retrySchedule")}
          </button>
        </div>
      ) : !page ? (
        <LoadingRegion label={t("scheduleScreen.loadingScheduledActivities")}>
          <TimelineSkeleton />
        </LoadingRegion>
      ) : (
        <>
          {!page.items.length && (
            <EmptyScheduleList state={state} onExpire={expire} />
          )}
          {groups.map((heading) => {
            const items = page.items.filter((item) => group(item) === heading);
            const isLate = heading === lateHeading;
            return items.length ? (
              <section
                className={`schedule-group schedule-group--${isLate ? "overdue" : heading.toLowerCase().replace(/\s+/g, "-")}`}
                key={heading}
                aria-label={heading}
              >
                <div className="schedule-group__header">
                  {!supportsRoutines && isLate && <Icon name="clock" />}
                  {!supportsRoutines &&
                    heading === t("scheduleScreen.today") && (
                      <Icon name="sun" />
                    )}
                  <h2>{heading}</h2>
                  <span className="schedule-group__count">
                    {supportsRoutines
                      ? String(items.length)
                      : t("scheduleScreen.countActivitiesCount", {
                          count: items.length,
                        })}
                  </span>
                  {supportsRoutines && isLate && owner && !lookOnly && (
                    <button
                      type="button"
                      className="button--quiet schedule-group__action"
                      onClick={() => {
                        setPostponeAllDate(
                          addDaysIso(projectionDay, 1) ?? projectionDay,
                        );
                        setPostponeAllOpen(true);
                      }}
                    >
                      {t("scheduleScreen.postponeAll")}
                    </button>
                  )}
                  {!supportsRoutines && heading === "Overdue" && (
                    <span className="schedule-group__note">
                      {t("scheduleScreen.plannedNotRecordedAsDone")}
                    </span>
                  )}
                </div>
                <ol className="schedule-list">
                  {items.map((item) => (
                    <li key={item.id}>
                      <ScheduleActivityRow
                        item={item}
                        owner={owner}
                        onAction={handleRowAction}
                        onPostponeDate={
                          supportsRoutines
                            ? (targetItem, dueOn) => {
                                void handlePostpone(targetItem, dueOn);
                              }
                            : undefined
                        }
                        today={projectionDay}
                      />
                    </li>
                  ))}
                </ol>
              </section>
            ) : null;
          })}
          {page.items.length > 0 && page.total > 50 && (
            <nav
              className="button-row"
              aria-label={t("scheduleScreen.schedulePages")}
            >
              <button
                type="button"
                disabled={!offset}
                onClick={() => {
                  setOffset((o) => Math.max(0, o - 50));
                }}
              >
                {t("scheduleScreen.previous")}
              </button>
              <span>
                {t("scheduleScreen.page", {
                  value: String(Math.floor(offset / 50) + 1),
                })}
              </span>
              <button
                type="button"
                disabled={offset + 50 >= page.total}
                onClick={() => {
                  setOffset((o) => o + 50);
                }}
              >
                {t("scheduleScreen.next")}
              </button>
            </nav>
          )}
        </>
      )}
      {dialog && (
        <ActivityDialog
          key={`${dialog.action}:${dialog.item?.id ?? "new"}:${String(dialog.item?.version ?? 0)}`}
          dialog={dialog}
          busy={busy}
          error={error}
          owner={owner}
          defaultRecordJournal={doneRecordsJournal}
          growingSeasonMonths={growingSeasonMonths}
          onClose={close}
          onReload={() => void reload()}
          onSkip={(item) => {
            void handleSkip(item);
          }}
          onStopRoutine={(routine, keepOpen) => {
            void handleStopRoutine(routine, keepOpen);
          }}
          onUndo={(item) => {
            void handleUndo(item);
          }}
          onSave={(payload) =>
            void save(async () => ({
              message: savedNotice(
                await writeActivity(
                  dialog.item?.id ?? null,
                  payload,
                  csrf,
                  capability,
                ),
              ),
            }))
          }
          onTransition={(event, completedOn) => {
            if (dialog.item && dialog.action !== "inspect") {
              const targetItem = dialog.item;
              const action = dialog.action === "cancel" ? "cancel" : "complete";
              const keyForSave = dialog.key ?? newIdempotencyKey();
              void save(async () => {
                if (
                  action === "complete" &&
                  saveAction &&
                  canQueueEvent(event) &&
                  lookOnly
                ) {
                  const saved = await completeActivity(
                    saveAction,
                    keyForSave,
                    targetItem,
                    event,
                    completedOn,
                  );
                  return {
                    message:
                      saved.status === "waiting" && targetItem.routine
                        ? t("scheduleScreen.completedOfflineNextNotice", {
                            title: targetItem.title,
                          })
                        : saved.status === "waiting"
                          ? tOffline("queue.waiting")
                          : saved.status === "attention"
                            ? tOffline("queue.attention")
                            : savedNotice({
                                ...targetItem,
                                status: "completed",
                                linked_event_id:
                                  saved.result?.event_ids[0] ?? null,
                              }),
                  };
                }
                const res = completedOn
                  ? await transitionActivity(
                      targetItem,
                      action,
                      csrf,
                      capability,
                      event,
                      completedOn,
                    )
                  : await transitionActivity(
                      targetItem,
                      action,
                      csrf,
                      capability,
                      event,
                    );
                return action === "complete"
                  ? buildCompletionFeedback(res, supportsRoutines)
                  : { message: savedNotice(res) };
              });
            }
          }}
        />
      )}
      {postponeTarget && (
        <TaskDialog
          title={t("scheduleScreen.postponeDialogTitle", {
            title: postponeTarget.title,
          })}
          className="schedule-postpone-dialog"
          dismissOnBackdrop
          onClose={() => {
            if (!busy) setPostponeTarget(null);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && postponeDate) {
                void handlePostpone(postponeTarget, postponeDate);
              }
            }}
          >
            <h3>
              {t("scheduleScreen.postponeDialogTitle", {
                title: postponeTarget.title,
              })}
            </h3>
            <label className="field">
              {t("scheduleScreen.newDate")}
              <input
                type="date"
                required
                value={postponeDate}
                onChange={(e) => {
                  setPostponeDate(e.target.value);
                }}
              />
            </label>
            <FormActions>
              <button
                type="button"
                className="button--secondary"
                disabled={busy}
                onClick={() => {
                  setPostponeTarget(null);
                }}
              >
                {t("scheduleScreen.cancel")}
              </button>
              <button type="submit" disabled={busy || !postponeDate}>
                {t("scheduleActivityRow.postpone")}
              </button>
            </FormActions>
          </form>
        </TaskDialog>
      )}
      {postponeAllOpen && (
        <TaskDialog
          title={t("scheduleScreen.postponeAllTitle")}
          className="schedule-postpone-dialog"
          dismissOnBackdrop
          onClose={() => {
            if (!busy) setPostponeAllOpen(false);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && postponeAllDate && lateItems.length > 0) {
                setBusy(true);
                void postponeLateActivities(
                  lateItems,
                  postponeAllDate,
                  csrf,
                  capability,
                )
                  .then((res) => {
                    setPostponeAllOpen(false);
                    setFeedback({
                      message: t("scheduleScreen.postponedAllNotice", {
                        count: res.items.length,
                        date: formatShortDay(postponeAllDate, {
                          weekday: true,
                        }),
                      }),
                    });
                    setAttempt((a) => a + 1);
                  })
                  .catch((err: unknown) => {
                    if (isExpectedAuthCancellation(err)) return;
                    if (err instanceof ApiError && err.status === 401) expire();
                    else setFeedback({ message: apiErrorMessage(err) });
                  })
                  .finally(() => {
                    setBusy(false);
                  });
              }
            }}
          >
            <h3>{t("scheduleScreen.postponeAllTitle")}</h3>
            <p>
              {t("scheduleScreen.postponeAllHelp", {
                count: lateItems.length,
              })}
            </p>
            <label className="field">
              {t("scheduleScreen.newDate")}
              <input
                type="date"
                required
                value={postponeAllDate}
                onChange={(e) => {
                  setPostponeAllDate(e.target.value);
                }}
              />
            </label>
            <FormActions>
              <button
                type="button"
                className="button--secondary"
                disabled={busy}
                onClick={() => {
                  setPostponeAllOpen(false);
                }}
              >
                {t("scheduleScreen.cancel")}
              </button>
              <button
                type="submit"
                disabled={busy || !postponeAllDate || lateItems.length === 0}
              >
                {t("scheduleScreen.postponeAllButton")}
              </button>
            </FormActions>
          </form>
        </TaskDialog>
      )}
    </PageFrame>
  );
}
